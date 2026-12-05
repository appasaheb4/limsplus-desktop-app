/**
 * Builds one or both desktop products for mac or win.
 * Usage: node scripts/build-products.js <mac|win> [--production] [--only limsplus-lite|integration-platform]
 */
const { spawnSync } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const platform = process.argv[2];
const production = process.argv.includes('--production');
const onlyIndex = process.argv.indexOf('--only');
const only = onlyIndex >= 0 ? process.argv[onlyIndex + 1] : '';
const products = only ? [only] : ['limsplus-lite', 'integration-platform'];

if (platform !== 'mac' && platform !== 'win') {
  console.error('Usage: node scripts/build-products.js <mac|win> [--production] [--only product]');
  process.exit(1);
}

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

products.forEach((product, index) => {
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
  run('yarn', ['--cwd', 'apps/limsplus-lite', 'run', `electron:build-${platform}`], env);
  if (index === products.length - 1 && products.length > 1) {
    run('node', ['scripts/sync-lite-product-name.js'], {
      LIMSPLUS_PRODUCT: 'limsplus-lite',
    });
  }
});
