/**
 * Removes only the active product's installer output.
 * LIMSPLUS_PRODUCT selects build/<id> at the repository root.
 */
const fs = require('fs');
const path = require('path');

const product = process.env.LIMSPLUS_PRODUCT || 'limsplus-lite';
const buildDir = path.join(__dirname, '..', 'build', product);

fs.rmSync(buildDir, { recursive: true, force: true });
console.info(`[clean] ${buildDir}`);
