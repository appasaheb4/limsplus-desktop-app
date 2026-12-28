import {
  app,
  BrowserWindow,
  ipcMain,
  Notification,
  screen,
} from 'electron';
import * as crypto from 'crypto';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { existsSync, readFileSync, statfsSync } from 'fs';
import { spawn, ChildProcess } from 'child_process';

const Store = require('./store.js');
const WebSocket = require('ws');

type Socket = {
  readyState: number;
  OPEN: number;
  send: (message: string) => void;
  close: () => void;
  on: (event: string, listener: (...args: never[]) => void) => void;
};

let mainWindow: BrowserWindow | null = null;
let instrumentWindow: BrowserWindow | null = null;
let serverProcess: ChildProcess | null = null;
let gatewaySocket: Socket | null = null;

const isDev = !app.isPackaged;
process.env.NODE_ENV = 'production';

const store = new Store({
  configName: 'user-preferences',
  defaults: {
    integrationPlatformAccessToken: '',
    integrationPlatformRefreshToken: '',
    user: {},
    localLoginCompany: '',
    activationProfile: null as Record<string, unknown> | null,
  },
});

function shouldAutoOpenElectronDevTools(): boolean {
  const value = (process.env.LIMSPLUS_OPEN_DEVTOOLS ?? '').toLowerCase();
  if (value === '0' || value === 'false') return false;
  return value === '1' || value === 'true';
}

function getConnectorDevUrl(): string {
  const raw = process.env.LIMSPLUS_CONNECT_DEV_URL?.trim();
  if (raw) return raw.replace(/\/$/, '');
  return 'http://127.0.0.1:3000';
}

function displayName(): string {
  return app.getName()?.trim() || `LIMSPLUS Integration Platform ${app.getVersion()}`;
}

function machineBindingDigest(): string {
  const parts = [
    app.getName(),
    app.getPath('userData'),
    os.hostname(),
    os.userInfo().username,
    process.platform,
    process.arch,
  ].join('|');
  return crypto.createHash('sha256').update(parts).digest('hex');
}

function bytesToGb(bytes: number): number {
  return Math.round((bytes / 1024 ** 3) * 100) / 100;
}

function getDesktopActivationSystemInfo() {
  const cpus = os.cpus();
  const userDataPath = app.getPath('userData');
  let storage: { path: string; totalGb: number; freeGb: number } | null = null;
  try {
    const stats = statfsSync(userDataPath);
    storage = {
      path: userDataPath,
      totalGb: bytesToGb(stats.bsize * stats.blocks),
      freeGb: bytesToGb(stats.bsize * stats.bfree),
    };
  } catch {
    storage = null;
  }
  const macs = new Set<string>();
  for (const entries of Object.values(os.networkInterfaces())) {
    if (!entries) continue;
    for (const net of entries) {
      const mac = net.mac?.trim().toLowerCase();
      if (!mac || mac === '00:00:00:00:00:00') continue;
      macs.add(mac);
    }
  }
  return {
    machineId: machineBindingDigest(),
    hostname: os.hostname(),
    platform: process.platform,
    osVersion: `${os.type()} ${os.release()}`,
    arch: process.arch,
    macAddresses: [...macs].sort(),
    totalMemoryGb: bytesToGb(os.totalmem()),
    freeMemoryGb: bytesToGb(os.freemem()),
    cpuCores: cpus.length,
    cpuModel: cpus[0]?.model?.trim() || 'unknown',
    storage,
    appVersion: app.getVersion(),
    product: 'limsplus-connect' as const,
    collectedAt: new Date().toISOString(),
  };
}

function instrumentMastersPath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'data', 'instrumentmasters.json');
  }
  return path.join(
    __dirname,
    '../../../integration-platform/data/instrumentmasters.json',
  );
}

function loadInstrumentMasters(): {
  records: unknown[];
  collection: string;
} {
  const filePath = instrumentMastersPath();
  if (!existsSync(filePath)) {
    return { records: [], collection: 'instrumentmasters' };
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as
      | unknown[]
      | { records?: unknown[]; collection?: string };
    if (Array.isArray(parsed)) {
      return { records: parsed, collection: 'instrumentmasters' };
    }
    return {
      records: Array.isArray(parsed.records) ? parsed.records : [],
      collection: parsed.collection || 'instrumentmasters',
    };
  } catch (error) {
    console.warn(
      '[Integration Platform] could not read instrumentmasters.json:',
      error instanceof Error ? error.message : error,
    );
    return { records: [], collection: 'instrumentmasters' };
  }
}

function localLoginCompany(): string {
  const direct = store.get('localLoginCompany');
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const profile = store.get('activationProfile') as
    | Record<string, unknown>
    | null
    | undefined;
  if (profile && typeof profile === 'object') {
    const code = profile.code ?? profile.companyCode;
    if (typeof code === 'string' && code.trim()) return code.trim();
    if (typeof code === 'number' && Number.isFinite(code)) return String(code);
  }
  return '';
}

function windowOptions(title: string): Electron.BrowserWindowConstructorOptions {
  return {
    width: isDev ? 1424 : 1024,
    height: 768,
    title,
    icon: path.join(__dirname, '../assets/icon.ico'),
    skipTaskbar: process.platform !== 'win32',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: true,
      contextIsolation: false,
      webSecurity: false,
    },
  };
}

function loadApp(win: BrowserWindow, hash?: string): void {
  if (isDev) {
    if (shouldAutoOpenElectronDevTools()) {
      win.webContents.openDevTools();
    }
    const url = hash ? `${getConnectorDevUrl()}#${hash}` : getConnectorDevUrl();
    win.loadURL(url);
    return;
  }
  win.loadFile(path.join(__dirname, '../index.html'), hash ? { hash } : undefined);
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    ...windowOptions(
      isDev
        ? `LIMSPLUS Integration Platform ${app.getVersion()}`
        : displayName(),
    ),
    resizable: false,
  });
  mainWindow.setMenu(null);
  mainWindow.setMenuBarVisibility(false);
  const user = store.get('user');
  if (user?.userId) {
    mainWindow.webContents.on('did-finish-load', () => {
      mainWindow?.webContents.send('send-user', user);
    });
  }
  loadApp(mainWindow);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function instrumentBounds(): Electron.Rectangle {
  const anchor = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : null;
  const display = anchor
    ? screen.getDisplayNearestPoint({
        x: anchor.x + Math.floor(anchor.width / 2),
        y: anchor.y + Math.floor(anchor.height / 2),
      })
    : screen.getPrimaryDisplay();
  const area = display.workArea;
  const width = Math.min(1024, Math.max(960, area.width - 48));
  const height = Math.min(768, Math.max(640, area.height - 48));
  return {
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    width,
    height,
  };
}

function startPythonServer(): void {
  if (serverProcess) return;
  if (isDev) {
    const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
    const serverScript = path.resolve(
      __dirname,
      '..',
      '..',
      '..',
      'integration-platform',
      'server',
      'main.py',
    );
    serverProcess = spawn(pythonCmd, [serverScript], { stdio: 'inherit' });
  } else {
    const serverPath = path.join(
      process.resourcesPath,
      'server',
      process.platform === 'win32' ? 'server.exe' : 'server',
    );
    serverProcess = spawn(serverPath, [], { stdio: 'inherit' });
  }
  serverProcess.on('error', (err) => {
    console.error('Failed to start Python server:', err);
  });
  serverProcess.on('exit', (code) => {
    console.log(`Python server exited with code ${code}`);
    serverProcess = null;
  });
}

function stopPythonServer(): void {
  if (!serverProcess) return;
  serverProcess.kill();
  serverProcess = null;
}

function openInstrumentWindow(route: string): void {
  if (instrumentWindow && !instrumentWindow.isDestroyed()) {
    instrumentWindow.show();
    instrumentWindow.focus();
    return;
  }
  instrumentWindow = new BrowserWindow({
    ...windowOptions(`INTEGRATION PLATFORM — ${displayName()}`),
    ...instrumentBounds(),
    minWidth: 960,
    minHeight: 640,
    resizable: true,
    maximizable: true,
    minimizable: true,
    show: false,
  });
  instrumentWindow.setMenu(null);
  instrumentWindow.setMenuBarVisibility(false);
  const user = store.get('user');
  if (user?.userId) {
    instrumentWindow.webContents.on('did-finish-load', () => {
      instrumentWindow?.webContents.send('send-user', user);
    });
  }
  loadApp(instrumentWindow, route);
  instrumentWindow.once('ready-to-show', () => {
    instrumentWindow?.maximize();
    instrumentWindow?.show();
    instrumentWindow?.focus();
  });
  startPythonServer();
  instrumentWindow.on('closed', () => {
    stopPythonServer();
    instrumentWindow = null;
  });
}

function httpGet(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      })
      .on('error', reject);
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('window-all-closed', () => {
    stopPythonServer();
    if (process.platform !== 'darwin') app.quit();
  });
});

ipcMain.on('navigate-to-integration-platform', (_event, route) => {
  openInstrumentWindow(
    typeof route === 'string' && route.trim() ? route : '/integration-platform',
  );
});

ipcMain.on('set-title', (event, title: string) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && title) win.setTitle(title);
});

ipcMain.on('open-devtools', (event) => {
  if (!isDev) return;
  event.sender.openDevTools({ mode: 'detach' });
});

ipcMain.handle('integration-platform-access-token', async (_sender, payload) => {
  store.set('integrationPlatformAccessToken', payload || '');
});

ipcMain.handle('read-integration-platform-access-token', () => {
  return store.get('integrationPlatformAccessToken') || '';
});

ipcMain.handle('integration-platform-refresh-token', async (_sender, payload) => {
  store.set('integrationPlatformRefreshToken', payload || '');
});

ipcMain.handle('read-integration-platform-refresh-token', () => {
  return store.get('integrationPlatformRefreshToken') || '';
});

ipcMain.handle('read-user', (event) => {
  const user = store.get('user');
  if (user) event.sender.send('send-user', user);
  return user;
});

ipcMain.handle('get-local-login-company', () => localLoginCompany());

ipcMain.handle('load-instrument-masters', () => loadInstrumentMasters());

ipcMain.handle('get-desktop-activation-system-info', () => {
  return getDesktopActivationSystemInfo();
});

ipcMain.handle('start-server', async (event, ip: string, tcpPort: string) => {
  try {
    const body = await httpGet(
      `http://127.0.0.1:9000/start-tcp?ip=${encodeURIComponent(ip)}&tcpPort=${encodeURIComponent(tcpPort)}`,
    );
    if (!event.sender.isDestroyed()) event.sender.send('server-message', body);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!event.sender.isDestroyed()) {
      event.sender.send('server-message', `Error starting server: ${message}`);
    }
  }
});

ipcMain.handle('connect-ws', (event) => {
  const socket: Socket = new WebSocket('ws://127.0.0.1:6000/ws');
  gatewaySocket = socket;
  socket.on('open', () => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('ws-connected', 'WebSocket connection established');
    }
  });
  socket.on('message', ((data: { toString: () => string }) => {
    if (!event.sender.isDestroyed()) event.sender.send('ws-data', data.toString());
  }) as (...args: never[]) => void);
  socket.on('close', () => {
    if (gatewaySocket === socket) gatewaySocket = null;
    if (!event.sender.isDestroyed()) {
      event.sender.send('ws-disconnected', 'WebSocket connection closed');
    }
  });
  socket.on('error', ((error: { message?: string }) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('ws-error', error?.message || 'WebSocket error');
    }
  }) as (...args: never[]) => void);
});

ipcMain.handle('disconnect-ws', async (event, ip: string, tcpPort: string) => {
  if (gatewaySocket) {
    gatewaySocket.close();
    gatewaySocket = null;
  } else if (!event.sender.isDestroyed()) {
    event.sender.send('ws-error', 'No active WebSocket connection to disconnect');
  }
  try {
    const body = await httpGet(
      `http://127.0.0.1:9000/stop?ip=${encodeURIComponent(ip || '')}&tcpPort=${encodeURIComponent(tcpPort || '')}`,
    );
    if (!event.sender.isDestroyed()) event.sender.send('server-message', body);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!event.sender.isDestroyed()) {
      event.sender.send('server-message', `Error stopping server: ${message}`);
    }
  }
});

ipcMain.handle('send-ws', (event, message: string) => {
  if (gatewaySocket && gatewaySocket.readyState === WebSocket.OPEN) {
    gatewaySocket.send(message);
    return;
  }
  if (!event.sender.isDestroyed()) {
    event.sender.send('ws-error', 'WebSocket is not connected');
  }
});

ipcMain.handle('show-toast', (_event, message: string) => {
  new Notification({ title: 'Info', body: message }).show();
});
