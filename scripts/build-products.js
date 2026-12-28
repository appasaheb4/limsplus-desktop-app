/**
 * Builds both desktop products and writes their installer files.
 * Usage: node scripts/build-products.js [mac|win] [--production] [--only limsplus-lite|integration-platform]
 * With no platform, builds mac and win so dist gets both .dmg and .exe.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const production = args.includes('--production');
const onlyIndex = args.indexOf('--only');
const only = onlyIndex >= 0 ? args[onlyIndex + 1] : '';
const products = only ? [only] : ['limsplus-lite', 'integration-platform'];
const platformArg = args.find((arg) => arg === 'mac' || arg === 'win');
const platforms = platformArg ? [platformArg] : ['mac', 'win'];

function run(command, args, env) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}

if (
  production &&
  process.env.SKIP_VERSION_BUMP !== '1' &&
  process.env.SKIP_VERSION_BUMP !== 'true'
) {
  run('yarn', ['run', 'bump-version-patch']);
}

if (production) {
  run('yarn', ['run', 'build-react']);
}

for (const platform of platforms) {
  products.forEach((product) => {
    const env = {
      LIMSPLUS_PRODUCT: product,
      REACT_APP_PRODUCT: product,
      SKIP_VERSION_BUMP: '1',
    };
    run('node', ['scripts/sync-lite-product-name.js'], env);
    if (product === 'limsplus-lite') {
      run('yarn', ['run', 'bundle-lite-resources'], env);
      run('yarn', ['run', 'dump-database'], env);
    }
    if (product === 'integration-platform') {
      run('yarn', ['run', 'dump-instrument-masters'], env);
    }
    run('yarn', ['--cwd', 'apps/limsplus-lite', 'run', `electron:build-${platform}`], env);
    copyInstallers(product);
  });
}

if (products.length > 1) {
  run('node', ['scripts/sync-lite-product-name.js'], {
    LIMSPLUS_PRODUCT: 'limsplus-lite',
  });
}

function copyInstallers(product) {
  const fromDir = path.join(root, 'build', product);
  const toDir = path.join(root, 'dist', product);
  if (!fs.existsSync(fromDir)) return;
  fs.mkdirSync(toDir, { recursive: true });
  for (const name of fs.readdirSync(fromDir)) {
    if (!/\.(dmg|exe)$/i.test(name)) continue;
    fs.copyFileSync(path.join(fromDir, name), path.join(toDir, name));
  }
}

const distRoot = path.join(root, 'dist');
const created = [];
for (const product of products) {
  const dir = path.join(distRoot, product);
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir)) {
    if (/\.(dmg|exe)$/i.test(name)) created.push(path.join(dir, name));
  }
}
const hasDmg = created.some((file) => file.toLowerCase().endsWith('.dmg'));
const hasExe = created.some((file) => file.toLowerCase().endsWith('.exe'));
if (platforms.includes('mac') && !hasDmg) {
  console.error('Build finished but no .dmg was written.');
  process.exit(1);
}
if (platforms.includes('win') && !hasExe) {
  console.error('Build finished but no .exe was written.');
  process.exit(1);
}
console.info('Installer files:');
for (const file of created) console.info(`  ${file}`);
