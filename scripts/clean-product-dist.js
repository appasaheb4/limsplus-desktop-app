/**
 * Removes only the active product's installer output.
 * LIMSPLUS_PRODUCT selects dist/<id> under apps/limsplus-lite.
 */
const fs = require('fs');
const path = require('path');

const product = process.env.LIMSPLUS_PRODUCT || 'limsplus-lite';
const distDir = path.join(
  __dirname,
  '..',
  'apps',
  'limsplus-lite',
  'dist',
  product,
);

fs.rmSync(distDir, { recursive: true, force: true });
console.info(`[clean] ${distDir}`);
