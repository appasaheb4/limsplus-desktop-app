import type { PlatformSettings } from './integration-platform.types';

type NetSocket = {
  setTimeout: (ms: number) => void;
  destroy: () => void;
  once: (event: string, listener: () => void) => void;
};

function probeTcp(host: string, port: number, timeoutMs = 2000): Promise<boolean> {
  const net = window.require('net') as {
    connect: (options: { host: string; port: number }) => NetSocket;
  };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    const socket = net.connect({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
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

/** Returns an error message when the selected connection server is not running. */
export async function checkLinkServer(
  settings: PlatformSettings,
): Promise<string | null> {
  if (settings.linkType === 'tcpip') {
    const ip = settings.tcp.ip.trim();
    const portText = settings.tcp.port.trim();
    const port = Number(portText);
    if (!ip || !portText) {
      return 'Enter the TCP/IP address and port before connecting.';
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return `TCP/IP port ${portText} is not valid.`;
    }
    const open = await probeTcp(ip, port);
    if (!open) return `TCP/IP server is not running on ${ip}:${port}.`;
    return null;
  }

  if (settings.linkType === 'rs232') {
    const port = settings.serial.port.trim();
    if (!port) return 'Select an RS-232 port before connecting.';
    if (!serialPortExists(port)) {
      return `RS-232 server is not running on ${port}.`;
    }
    return null;
  }

  if (settings.linkType === 'api') {
    const endpoint = settings.apiEndpoint.trim();
    if (!endpoint) return 'Enter the API address before connecting.';
    try {
      await httpGet(endpoint);
      return null;
    } catch {
      return `API server is not running at ${endpoint}.`;
    }
  }

  const filePath = settings.filePath.trim();
  if (!filePath) return 'Choose a file path before connecting.';
  try {
    const fs = window.require('fs') as {
      existsSync: (target: string) => boolean;
    };
    if (!fs.existsSync(filePath)) {
      return `File path is not available: ${filePath}.`;
    }
    return null;
  } catch {
    return `File path is not available: ${filePath}.`;
  }
}
