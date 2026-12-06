#!/usr/bin/env node
/**
 * Windows installers are built on macOS, so the copied Nest backend only
 * contains the Mac sharp binary. Download the win32-x64 package sharp
 * actually requires and place it in the backend that electron-builder packs.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const backendModules = path.join(
  root,
  'apps',
  'limsplus-lite',
  'app',
  'backend',
  'node_modules',
);

function die(message) {
  console.error(`ensure-sharp-win32: ${message}`);
  process.exit(1);
}

function sharpPackages() {
  const manifestPath = path.join(backendModules, 'sharp', 'package.json');
  if (!fs.existsSync(manifestPath)) {
    die(
      `missing ${manifestPath}. Run yarn copy-backend before the Windows build.`,
    );
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const optional = manifest.optionalDependencies || {};
  const names = Object.keys(optional).filter((name) =>
    name.includes('win32-x64'),
  );
  if (!names.length) {
    die(`sharp ${manifest.version} does not list a win32-x64 package.`);
  }
  return names.map((name) => ({
    name,
    version: optional[name],
    folder: name.split('/')[1],
  }));
}

function hasSharpBinary(dir) {
  const manifestPath = path.join(dir, 'package.json');
  if (!fs.existsSync(manifestPath)) return false;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const entry = manifest.exports && manifest.exports['./sharp.node'];
  if (typeof entry !== 'string' || !fs.existsSync(path.join(dir, entry))) return false;
  const lib = path.join(dir, 'lib');
  if (!fs.existsSync(lib)) return entry.endsWith('.node');
  return fs.readdirSync(lib).some((name) => name.endsWith('.node'));
}

function alreadyInstalled(pkg) {
  const dest = path.join(backendModules, '@img', pkg.folder);
  const manifestPath = path.join(dest, 'package.json');
  if (!hasSharpBinary(dest)) return false;
  const installed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  return installed.version === pkg.version;
}

function install(pkg) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sharp-win32-'));
  execFileSync(
    'npm',
    ['pack', `${pkg.name}@${pkg.version}`, '--pack-destination', tmp],
    { stdio: 'inherit' },
  );
  const tarball = fs.readdirSync(tmp).find((name) => name.endsWith('.tgz'));
  if (!tarball) die(`npm pack did not write a tarball for ${pkg.name}.`);
  const extracted = path.join(tmp, 'extract');
  fs.mkdirSync(extracted);
  execFileSync('tar', ['-xzf', path.join(tmp, tarball), '-C', extracted], {
    stdio: 'inherit',
  });
  const packed = path.join(extracted, 'package');
  if (!hasSharpBinary(packed)) {
    die(`${pkg.name}@${pkg.version} does not contain the Windows sharp binary.`);
  }
  const dest = path.join(backendModules, '@img', pkg.folder);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(packed, dest, { recursive: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`ensure-sharp-win32: installed ${pkg.name}@${pkg.version}`);
}

for (const pkg of sharpPackages()) {
  if (alreadyInstalled(pkg)) {
    console.log(`ensure-sharp-win32: ${pkg.name}@${pkg.version} already present`);
    continue;
  }
  install(pkg);
}
