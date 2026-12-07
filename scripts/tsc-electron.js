/**
 * Compiles the Electron main process for the selected product.
 * LIMSPLUS_PRODUCT=limsplus-lite | integration-platform
 * Both write apps/limsplus-lite/build/electron/main.js, which electron-builder launches.
 * Pass --watch to keep the compiler running.
 */
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const product = process.env.LIMSPLUS_PRODUCT || 'limsplus-lite';
const project =
  product === 'integration-platform'
    ? path.join(root, 'apps', 'integration-platform', 'electron')
    : path.join(root, 'apps', 'limsplus-lite', 'electron');
const tsc = path.join(
  root,
  'apps',
  'limsplus-lite',
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tsc.cmd' : 'tsc',
);
const args = ['-p', project];
if (process.argv.includes('--watch')) {
  args.push('--watch', '--preserveWatchOutput');
}

const child = spawn(tsc, args, { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code == null ? 1 : code));
