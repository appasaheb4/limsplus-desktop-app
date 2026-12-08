import { tcpConnectOptions } from './check-link-server';
import type { PlatformSettings } from './integration-platform.types';
import {
  ackSentPiece,
  createReceiver,
  nakSentPiece,
  type LivePiece,
} from './format-live-message';

const GATEWAY_WS = 'ws://127.0.0.1:6000/ws';

type NetSocket = {
  write: (chunk: Buffer) => void;
  destroy: () => void;
  setTimeout: (ms: number) => void;
  on: (event: string, listener: (value?: Buffer | Error) => void) => void;
};

/** Opens the selected link and reports each message the server sends. */
export function openLiveLink(
  settings: PlatformSettings,
  onPiece: (piece: LivePiece) => void,
  onDown: (message: string) => void,
): { stop: () => void; ready: Promise<void> } {
  let closed = false;
  let idle: number | null = null;
  const sockets: NetSocket[] = [];
  const closers: Array<() => void> = [];
  const socketReceiver = createReceiver();
  const gatewayReceiver = createReceiver();

  const stop = () => {
    if (closed) return;
    closed = true;
    if (idle) window.clearTimeout(idle);
    sockets.forEach((socket) => socket.destroy());
    closers.forEach((close) => close());
  };

  const emit = (pieces: LivePiece[], socket?: NetSocket) => {
    pieces.forEach((piece) => {
      onPiece(piece);
      if (!socket) return;
      if (piece.nak) {
        socket.write(Buffer.from([0x15]));
        onPiece(nakSentPiece());
        return;
      }
      if (piece.needsAck) {
        socket.write(Buffer.from([0x06]));
        onPiece(ackSentPiece());
      }
    });
  };

  const tasks: Array<Promise<void>> = [];
  if (settings.linkType === 'tcpip' || settings.linkType === 'rs232') {
    void openGateway(closers, (text) => {
      if (!closed) emit(gatewayReceiver.pushText(text));
    });
  }
  if (settings.linkType === 'tcpip') {
    tasks.push(
      openTcp(
        settings,
        sockets,
        () => closed,
        (socket, bytes) => {
          if (closed) return;
          emit(socketReceiver.push(bytes), socket);
          if (idle) window.clearTimeout(idle);
          idle = window.setTimeout(() => {
            if (!closed) emit(socketReceiver.flush(), socket);
          }, 120);
        },
        (message) => {
          if (!closed) onDown(message);
          stop();
        },
      ),
    );
  } else if (settings.linkType === 'rs232') {
    tasks.push(openSerial(settings));
  } else if (settings.linkType === 'api') {
    tasks.push(readApi(settings).then((body) => emit(gatewayReceiver.pushText(body))));
  } else {
    tasks.push(
      watchFile(settings, closers, (text) => {
        if (!closed) emit(gatewayReceiver.pushText(text));
      }),
    );
  }

  return { stop, ready: Promise.all(tasks).then(() => undefined) };
}

function openGateway(
  closers: Array<() => void>,
  onText: (text: string) => void,
): Promise<void> {
  return new Promise((resolve) => {
    let opened = false;
    const ws = new WebSocket(GATEWAY_WS);
    const finish = () => {
      if (opened) return;
      opened = true;
      resolve();
    };
    ws.addEventListener('open', finish);
    ws.addEventListener('message', (event) => onText(String(event.data ?? '')));
    ws.addEventListener('error', finish);
    closers.push(() => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
    });
    window.setTimeout(finish, 1500);
  });
}

function openTcp(
  settings: PlatformSettings,
  sockets: NetSocket[],
  isClosed: () => boolean,
  onData: (socket: NetSocket, bytes: number[]) => void,
  onLost: (message: string) => void,
): Promise<void> {
  const options = tcpConnectOptions(
    settings.tcp.ip,
    Number(settings.tcp.port.trim()),
  );
  const where = `${options.host}:${options.port}`;
  const net = window.require('net') as {
    Socket: new () => NetSocket & {
      connect: (target: { host: string; port: number; family: 4 | 6 }) => void;
    };
  };
  return new Promise((resolve, reject) => {
    let opened = false;
    let settled = false;
    let timer = 0;
    const socket = new net.Socket();
    sockets.push(socket);
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      socket.destroy();
      reject(error);
    };
    socket.on('connect', () => {
      if (settled) return;
      settled = true;
      opened = true;
      window.clearTimeout(timer);
      resolve();
    });
    socket.on('data', (chunk) => {
      if (!Buffer.isBuffer(chunk) || isClosed()) return;
      onData(socket, Array.from(chunk));
    });
    socket.on('error', () => {
      if (!opened) fail(new Error(`TCP/IP server is not running on ${where}.`));
    });
    socket.on('close', () => {
      if (!opened || isClosed()) return;
      onLost(`TCP/IP server closed the connection on ${where}.`);
    });
    timer = window.setTimeout(() => {
      if (opened) return;
      fail(new Error(`TCP/IP server is not running on ${where}.`));
    }, 2500);
    socket.connect(options);
  });
}

function openSerial(settings: PlatformSettings): Promise<void> {
  const port = settings.serial.port.trim();
  const baud = settings.serial.baud.trim();
  if (!baud) return Promise.reject(new Error('Select an RS-232 baud rate before connecting.'));
  const url = `http://127.0.0.1:9000/start-serial?port=${encodeURIComponent(port)}&baudRate=${encodeURIComponent(baud)}`;
  return request(url).then((body) => {
    if (/error|not running|cannot|fail/i.test(body)) {
      throw new Error(`RS-232 server is not running on ${port}.`);
    }
  });
}

function readApi(settings: PlatformSettings): Promise<string> {
  return request(settings.apiEndpoint.trim());
}

function watchFile(
  settings: PlatformSettings,
  closers: Array<() => void>,
  onText: (text: string) => void,
): Promise<void> {
  const filePath = settings.filePath.trim();
  const fs = window.require('fs') as {
    readFileSync: (target: string, encoding: 'utf8') => string;
    watch: (target: string, listener: () => void) => { close: () => void };
  };
  try {
    onText(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return Promise.reject(new Error(`File path is not available: ${filePath}.`));
  }
  try {
    const watcher = fs.watch(filePath, () => {
      try {
        onText(fs.readFileSync(filePath, 'utf8'));
      } catch {
        /* the next change shows the updated file */
      }
    });
    closers.push(() => watcher.close());
  } catch {
    /* the current contents are already shown */
  }
  return Promise.resolve();
}

function request(url: string): Promise<string> {
  const http = window.require(url.startsWith('https:') ? 'https' : 'http') as {
    get: (
      url: string,
      options: { timeout: number },
      callback: (res: {
        statusCode?: number;
        on: (event: string, listener: (chunk?: Buffer) => void) => void;
      }) => void,
    ) => { on: (event: string, listener: () => void) => void; destroy: () => void };
  };
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 4000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => {
        if (chunk) chunks.push(chunk);
      });
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if ((res.statusCode || 0) >= 400) {
          reject(new Error(body || `Request failed (${res.statusCode}).`));
          return;
        }
        resolve(body);
      });
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('The server did not answer.'));
    });
    req.on('error', () => reject(new Error('The server is not running.')));
  });
}
