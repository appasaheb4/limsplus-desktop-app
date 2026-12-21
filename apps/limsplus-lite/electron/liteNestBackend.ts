import { app } from 'electron';
import { spawn, ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import { resolveExclusiveLoopbackTcpPort } from './exclusiveLoopbackTcpPort';

/** Nest / GraphQL API for LimsPlus Lite — loopback only. */
export const LIMS_LITE_API_HOST = '127.0.0.1';

/**
 * Default Nest HTTP port (**8080**) when {@link process.env.LIMS_LITE_API_PORT} is unset.
 * Conflicts: other listeners on that port are stopped unless **`LIMSPLUS_LITE_DO_NOT_KILL_OCCUPIED_API_PORT=1`**.
 * **`LIMS_LITE_API_PORT=auto`** or **`0`** → OS ephemeral port.
 */
export const LIMS_LITE_API_DEFAULT_PREFERRED_PORT = 8080;

let nestLiteChild: ChildProcess | null = null;

const NEST_LITE_LOG_TAIL_MAX = 24;

function appendNestLiteLogTail(
  tail: string[],
  stream: 'stdout' | 'stderr',
  chunk: Buffer,
): void {
  const lines = chunk
    .toString()
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
  for (const line of lines) {
    tail.push(`[${stream}] ${line}`);
  }
  while (tail.length > NEST_LITE_LOG_TAIL_MAX) {
    tail.shift();
  }
}

function formatNestLiteStartupFailure(
  code: number | null,
  signal: NodeJS.Signals | null,
  logTail: string[],
): string {
  const detail =
    logTail.length > 0
      ? `\n\nRecent Nest Lite API output:\n${logTail.join('\n')}`
      : '';
  return `Nest Lite API exited during startup (code ${code}${
    signal ? ` signal ${signal}` : ''
  }). Check logs tagged [LimsPlus Lite API].${detail}`;
}

export function getLiteBackendRoot(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'lite-backend');
  }
  return path.resolve(__dirname, '../../app/backend');
}

export function getLiteBackendEntryPath(): string {
  const root = getLiteBackendRoot();
  const nested = path.join(root, 'dist', 'main.js');
  if (fs.existsSync(nested)) {
    return nested;
  }
  /** e.g. copy `service/dist/*` into app/backend so `main.js` lives at backend root */
  return path.join(root, 'main.js');
}

/**
 * Nest GraphQL writes `src/graphql-schema.gql` under `process.cwd()`.
 * Packaged lite-backend lives in Program Files (read-only on Windows) — use userData instead.
 */
function resolveLiteNestChildCwd(backendRoot: string): string {
  if (!app.isPackaged) {
    fs.mkdirSync(path.join(backendRoot, 'src'), { recursive: true });
    return backendRoot;
  }

  const writableCwd = path.join(app.getPath('userData'), 'lite-nest-writable');
  fs.mkdirSync(path.join(writableCwd, 'src'), { recursive: true });
  return writableCwd;
}

export function stopLiteNestBackend(): void {
  if (!nestLiteChild || nestLiteChild.killed) {
    nestLiteChild = null;
    return;
  }
  try {
    nestLiteChild.kill();
  } catch {
    /* ignore */
  }
  nestLiteChild = null;
}

function loopbackHosts(host: string): string[] {
  if (host === '127.0.0.1') return ['127.0.0.1', '::1'];
  return [host];
}

function tcpAccepts(port: number, host: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function httpResponds(url: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function waitForHttpAnyResponse(
  port: number,
  host: string,
  timeoutMs: number,
): Promise<void> {
  const raw = process.env.LIMS_LITE_BACKEND_HEALTH_PATH ?? '/';
  const pathPart = raw.startsWith('/') ? raw : `/${raw}`;
  const hosts = loopbackHosts(host);
  const deadline = Date.now() + timeoutMs;

  return new Promise((resolve, reject) => {
    const attempt = async (): Promise<void> => {
      if (Date.now() > deadline) {
        const tried = hosts
          .map((item) => `http://${item.includes(':') ? `[${item}]` : item}:${port}${pathPart}`)
          .join(', ');
        reject(
          new Error(
            `Lite Nest API did not become ready within ${timeoutMs}ms (${tried}). Check backend logs and LIMS_LITE_BACKEND_HEALTH_PATH.`,
          ),
        );
        return;
      }
      for (const item of hosts) {
        const urlHost = item.includes(':') ? `[${item}]` : item;
        const url = `http://${urlHost}:${port}${pathPart}`;
        if (await httpResponds(url, 2000)) {
          resolve();
          return;
        }
        /** Listening is enough. Windows can accept TCP while GET / is still slow. */
        if (await tcpAccepts(port, item, 800)) {
          resolve();
          return;
        }
      }
      setTimeout(() => {
        void attempt();
      }, 500);
    };
    void attempt();
  });
}

/**
 * `mongodb://127.0.0.1:27017//limsplus-prod` (double slash) makes some drivers /
 * Mongoose treat the DB name oddly; normalize to exactly one slash before the DB segment.
 */
function sanitizeMongoDupSlashesAfterAuthority(uri: string): string {
  const t = uri.trim();
  if (!/^mongodb(?:\+srv)?:\/\//i.test(t)) return uri;
  return t.replace(
    /(mongodb(?:\+srv)?:\/\/[^/?#]+)(\/{2,})(?=\?|$|[^\s?#])/gi,
    '$1/',
  );
}

/**
 * limsplus-service resolves Mongo via `getMongodbUrl(process.env.ENV)` → e.g.
 * `MONGODB_URL_LOCAL` when `ENV` is `Local`. Also ensure the default DB name is in the URI for Mongoose.
 */
export function mongoConnectionStringWithDatabase(
  mongoUri: string,
  databaseName: string,
): string {
  const uri = sanitizeMongoDupSlashesAfterAuthority(mongoUri.trim());
  const db = (databaseName || 'limsplus-prod').trim();
  if (!uri || !db) return uri;

  const m =
    /^((mongodb(?:\+srv)?):\/\/[^/?]+)(\/[^?]*)?(\?.*)?$/i.exec(uri);
  if (!m) {
    return sanitizeMongoDupSlashesAfterAuthority(
      uri.replace(/\/+$/, '') + `/${encodeURIComponent(db)}`,
    );
  }
  const base = m[1];
  const existingPath = m[3] ?? '';
  const query = m[4] ?? '';
  const pathAfterSlash = existingPath.length > 1 ? existingPath.slice(1) : '';
  const pathHasDb =
    pathAfterSlash.length > 0 && !pathAfterSlash.includes('/');
  if (pathHasDb) {
    return sanitizeMongoDupSlashesAfterAuthority(uri);
  }
  return sanitizeMongoDupSlashesAfterAuthority(
    `${base}/${encodeURIComponent(db)}${query}`,
  );
}

/**
 * Runs `dist/main.js` with ELECTRON_RUN_AS_NODE (packaged) so a separate Node
 * install is not required. Dev: same, or set LIMS_LITE_USE_SYSTEM_NODE=1 to use `node` from PATH.
 */
export async function startLiteNestBackend(options: {
  mongoUri: string;
  databaseName: string;
}): Promise<{ apiBaseUrl: string; port: number }> {
  stopLiteNestBackend();

  const backendRoot = getLiteBackendRoot();
  const entry = getLiteBackendEntryPath();

  if (!fs.existsSync(entry)) {
    throw new Error(
      `Nest Lite API not built. Missing:\n${entry}\n\nFrom repo: cd client/app/backend && npm install && npm run build`,
    );
  }

  const mongoForNest = mongoConnectionStringWithDatabase(
    options.mongoUri,
    options.databaseName,
  );

  const skipKillApiPort =
    process.env.LIMSPLUS_LITE_DO_NOT_KILL_OCCUPIED_API_PORT === '1' ||
    process.env.LIMSPLUS_LITE_DO_NOT_KILL_OCCUPIED_API_PORT === 'true';

  const port = await resolveExclusiveLoopbackTcpPort({
    rawPortEnv: process.env.LIMS_LITE_API_PORT,
    defaultPort: LIMS_LITE_API_DEFAULT_PREFERRED_PORT,
    skipKillOccupiers: skipKillApiPort,
    roleLabel: 'Nest API',
    portEnvVarName: 'LIMS_LITE_API_PORT',
    skipKillEnvVarName: 'LIMSPLUS_LITE_DO_NOT_KILL_OCCUPIED_API_PORT',
  });
  const useSystemNode =
    process.env.LIMS_LITE_USE_SYSTEM_NODE === '1' ||
    process.env.LIMS_LITE_USE_SYSTEM_NODE === 'true';

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV ?? 'production',
    /** Service `core-utils/database.util` maps `ENV` → `MONGODB_URL_*` — not raw MONGODB_URI. */
    ENV: 'Local',
    PORT: String(port),
    HOST: LIMS_LITE_API_HOST,
    /** So Lite wins over stale `backend/.env` when `ENV=Local` → `MONGODB_URL_LOCAL`. */
    LIMSPLUS_LITE_EMBEDDED_MONGO_URI: mongoForNest,
    MONGODB_URL_LOCAL: mongoForNest,
    MONGODB_URL_DEV: mongoForNest,
    MONGODB_URL_PROD: mongoForNest,
    MONGODB_URL_DOCKER: mongoForNest,
    MONGODB_URI: mongoForNest,
    /** `config/config` reads bare `MONGODB_URL`; keep aligned with embedded mongod URI. */
    MONGODB_URL: mongoForNest,
    DATABASE_URL: mongoForNest,
    MONGO_DATABASE: options.databaseName,
    LIMS_LITE_MONGO_DATABASE: options.databaseName,
  };

  if (!useSystemNode) {
    childEnv.ELECTRON_RUN_AS_NODE = '1';
  }

  const command = useSystemNode ? 'node' : process.execPath;
  const childCwd = resolveLiteNestChildCwd(backendRoot);

  const logTail: string[] = [];

  const child = spawn(command, [entry], {
    cwd: childCwd,
    env: childEnv,
    /** In packaged mode inherit can flood; pipe and forward below. */
    stdio:
      app.isPackaged || process.env.LIMS_LITE_BACKEND_SILENT_IO === '1'
        ? ['ignore', 'pipe', 'pipe']
        : 'inherit',
    windowsHide: true,
  });

  nestLiteChild = child;

  child.on('exit', (code, signal) => {
    if (nestLiteChild === child) {
      nestLiteChild = null;
    }
    console.warn('[LimsPlus Lite API] exited', {
      code,
      signal,
    });
  });

  if (child.stdout) {
    child.stdout.on('data', (chunk: Buffer) => {
      appendNestLiteLogTail(logTail, 'stdout', chunk);
      console.info('[LimsPlus Lite API]', chunk.toString().trimEnd());
    });
  }
  if (child.stderr) {
    child.stderr.on('data', (chunk: Buffer) => {
      appendNestLiteLogTail(logTail, 'stderr', chunk);
      console.error('[LimsPlus Lite API]', chunk.toString().trimEnd());
    });
  }

  const timeoutMs = Number.parseInt(
    process.env.LIMS_LITE_BACKEND_START_TIMEOUT_MS ?? '180000',
    10,
  );
  const waitMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 180000;

  const httpReady = waitForHttpAnyResponse(
    port,
    LIMS_LITE_API_HOST,
    waitMs,
  );

  const failure = new Promise<never>((_, reject) => {
    child.once('error', (err) => {
      reject(
        err instanceof Error
          ? err
          : new Error(`Nest Lite API spawn error: ${String(err)}`),
      );
    });
    child.once('exit', (code, signal) => {
      reject(new Error(formatNestLiteStartupFailure(code, signal, logTail)));
    });
  });

  try {
    await Promise.race([httpReady, failure]);
  } catch (err) {
    const base = err instanceof Error ? err.message : String(err);
    if (logTail.length > 0 && !base.includes('Recent Nest Lite API output')) {
      throw new Error(
        `${base}\n\nRecent Nest Lite API output:\n${logTail.join('\n')}`,
      );
    }
    throw err;
  }

  return {
    apiBaseUrl: `http://${LIMS_LITE_API_HOST}:${port}`,
    port,
  };
}
