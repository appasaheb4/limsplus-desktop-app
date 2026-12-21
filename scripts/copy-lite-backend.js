#!/usr/bin/env node
/**
 * Copies limsplus-service `dist/` and `node_modules/` into client/app/backend
 * so Nest Lite can resolve @nestjs/core and other deps at runtime.
 *
 * Override source root: LIMSPLUS_SERVICE_PATH=/absolute/or/relative/path
 */
const fs = require('fs');
const path = require('path');
const { rewriteSymlinksInside } = require('./rewrite-bundle-symlinks');

const root = path.join(__dirname, '..');
const serviceRoot = path.resolve(
  process.env.LIMSPLUS_SERVICE_PATH ||
    path.join(root, '..', 'limsplus-service'),
);
const distSrc = path.join(serviceRoot, 'dist');
const nmSrc = path.join(serviceRoot, 'node_modules');
const dest = path.join(root, 'apps', 'limsplus-lite', 'app', 'backend');

function die(msg) {
  console.error(`copy-backend: ${msg}`);
  process.exit(1);
}

/**
 * The service listens on every interface and ignores PORT/HOST.
 * Lite health-checks 127.0.0.1, and on Windows an IPv6-only bind never answers that.
 */
function patchLiteBackendListen(mainJs) {
  if (!fs.existsSync(mainJs)) {
    die(`missing ${mainJs} after copy`);
  }
  let source = fs.readFileSync(mainJs, 'utf8');
  if (source.includes('api server listening on http://${HOST}:${PORT}')) {
    return;
  }
  const portLine = 'const PORT = 8080;';
  const listenCall = 'await app.listen(PORT, () => {';
  if (!source.includes(portLine) || !source.includes(listenCall)) {
    die(
      `${mainJs} does not contain the expected Nest listen call. Update patchLiteBackendListen.`,
    );
  }
  source = source.replace(
    portLine,
    "const PORT = Number.parseInt(process.env.PORT || '8080', 10) || 8080;\nconst HOST = (process.env.HOST && String(process.env.HOST).trim()) || '127.0.0.1';",
  );
  source = source.replace(
    listenCall,
    'await app.listen(PORT, HOST, () => {',
  );
  source = source.replace(
    'console.log(`api server listening on port : ${PORT}`);',
    'console.log(`api server listening on http://${HOST}:${PORT}`);',
  );
  fs.writeFileSync(mainJs, source);
  console.log('copy-backend: Nest listens on HOST:PORT (127.0.0.1 by default)');
}

if (!fs.existsSync(distSrc)) {
  die(
    `missing ${distSrc} — build the service first (e.g. cd limsplus-service && yarn build).`,
  );
}
if (!fs.existsSync(nmSrc)) {
  die(`missing ${nmSrc} — run yarn install in ${serviceRoot} first.`);
}

fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.mkdirSync(dest, { recursive: true });
fs.cpSync(distSrc, dest, { recursive: true });
fs.cpSync(nmSrc, path.join(dest, 'node_modules'), { recursive: true });
patchLiteBackendListen(path.join(dest, 'main.js'));

const links = rewriteSymlinksInside(dest);
console.log(
  `copy-backend: symlinks rewritten=${links.rewritten} removed=${links.removed} unmapped=${links.unmapped.length}`,
);
if (links.unmapped.length) {
  die(
    `symlinks still point outside ${dest}:\n${links.unmapped.slice(0, 20).join('\n')}`,
  );
}

console.log(
  `copy-backend: copied ${distSrc} + ${nmSrc}\n → ${dest}`,
);
