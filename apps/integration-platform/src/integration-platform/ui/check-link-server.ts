import type { PlatformSettings } from './integration-platform.types';

type NetSocket = {
  destroy: () => void;
  once: (event: string, listener: () => void) => void;
  connect: (options: TcpConnectOptions) => void;
};

export type TcpConnectOptions = {
  host: string;
  port: number;
  family: 4 | 6;
};

/**
 * Windows tries IPv6 first for names like localhost and can sit on that
 * attempt until the 20 second connect window is over. Lab instruments listen
 * on IPv4, so loopback and IPv4 addresses connect as IPv4 immediately.
 */
export function tcpConnectOptions(host: string, port: number): TcpConnectOptions {
  const raw = host.trim();
  if (raw === '::1' || (raw.includes(':') && !raw.includes('.'))) {
    return { host: raw, port, family: 6 };
  }
  return {
    host: /^localhost$/i.test(raw) ? '127.0.0.1' : raw,
    port,
    family: 4,
  };
}

export function tcpAddressError(settings: PlatformSettings): string | null {
  const ip = settings.tcp.ip.trim();
  const portText = settings.tcp.port.trim();
  const port = Number(portText);
  if (!ip || !portText) {
    return 'Enter the TCP/IP address and port before connecting.';
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return `TCP/IP port ${portText} is not valid.`;
  }
  return null;
}

function probeTcp(options: TcpConnectOptions, timeoutMs = 2000): Promise<boolean> {
  const net = window.require('net') as {
    Socket: new () => NetSocket;
  };
  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    const socket = new net.Socket();
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      socket.destroy();
      resolve(open);
    };
    timer = window.setTimeout(() => finish(false), timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.connect(options);
  });
}

function httpGet(url: string, timeoutMs = 4000): Promise<void> {
  const http = window.require(url.startsWith('https:') ? 'https' : 'http') as {
    get: (
      url: string,
      options: { timeout: number },
      callback: (res: { resume: () => void }) => void,
    ) => {
      on: (event: string, listener: () => void) => void;
      destroy: () => void;
    };
  };
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve();
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('timeout'));
    });
    req.on('error', reject);
  });
}

function serialPortExists(port: string): boolean {
  const fs = window.require('fs') as {
    existsSync: (target: string) => boolean;
    readdirSync: (target: string) => string[];
  };
  if (fs.existsSync(port)) return true;
  const names = [port, `cu.${port}`, `tty.${port}`];
  for (const dir of ['/dev', '/dev/cu', '/dev/tty']) {
    try {
      const entries = fs.readdirSync(dir);
      if (entries.some((entry) => names.includes(entry) || entry.endsWith(port))) {
        return true;
      }
    } catch {
      /* directory is not present on this system */
    }
  }
  return false;
}

export const SERVER_WAIT_MS = 20000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Keeps checking for 20 seconds. A missing address fails at once.
 * A server that is down does not report an error until the full wait ends.
 * If the server appears during the wait, connecting continues immediately.
 */
export async function checkLinkServer(
  settings: PlatformSettings,
): Promise<string | null> {
  const deadline = Date.now() + SERVER_WAIT_MS;
  let failure = '';
  while (Date.now() < deadline) {
    const result = await probeLinkServer(settings);
    if (!result) return null;
    if (!result.retry) return result.message;
    failure = result.message;
    const remain = deadline - Date.now();
    if (remain <= 0) break;
    await delay(Math.min(400, remain));
  }
  const remain = deadline - Date.now();
  if (remain > 0) await delay(remain);
  return failure;
}

export async function probeLinkServer(
  settings: PlatformSettings,
): Promise<{ message: string; retry: boolean } | null> {
  if (settings.linkType === 'tcpip') {
    const problem = tcpAddressError(settings);
    if (problem) return { message: problem, retry: false };
    const options = tcpConnectOptions(settings.tcp.ip, Number(settings.tcp.port.trim()));
    const open = await probeTcp(options, 1500);
    if (!open) {
      return {
        message: `TCP/IP server is not running on ${options.host}:${options.port}.`,
        retry: true,
      };
    }
    return null;
  }

  if (settings.linkType === 'rs232') {
    const port = settings.serial.port.trim();
    if (!port) {
      return { message: 'Select an RS-232 port before connecting.', retry: false };
    }
    if (!serialPortExists(port)) {
      return { message: `RS-232 server is not running on ${port}.`, retry: true };
    }
    return null;
  }

  if (settings.linkType === 'api') {
    const endpoint = settings.apiEndpoint.trim();
    if (!endpoint) {
      return { message: 'Enter the API address before connecting.', retry: false };
    }
    try {
      await httpGet(endpoint, 1500);
      return null;
    } catch {
      return { message: `API server is not running at ${endpoint}.`, retry: true };
    }
  }

  const filePath = settings.filePath.trim();
  if (!filePath) {
    return { message: 'Choose a file path before connecting.', retry: false };
  }
  try {
    const fs = window.require('fs') as {
      existsSync: (target: string) => boolean;
    };
    if (!fs.existsSync(filePath)) {
      return { message: `File path is not available: ${filePath}.`, retry: true };
    }
    return null;
  } catch {
    return { message: `File path is not available: ${filePath}.`, retry: true };
  }
}
