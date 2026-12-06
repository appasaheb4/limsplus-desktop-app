/**
 * Clears saved desktop access and refresh tokens so the next launch
 * registers the workstation again.
 *
 * Quit the app first. A running Electron process writes these tokens back on exit.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const PREFS_FILE = 'user-preferences.json';
const TOKEN_KEYS = [
  'accessToken',
  'refreshToken',
  'integrationPlatformAccessToken',
  'integrationPlatformRefreshToken',
];

function appSupportRoot() {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support');
  }
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  }
  return path.join(os.homedir(), '.config');
}

function folderNames() {
  const known = [
    'limsplus-lite',
    'limsplus-connect',
    'LimsPlus Connect',
    'LIMSPLUS Connect',
    'LIMSPLUS Lite',
    'LIMSPLUS Integration Platform',
  ];
  const root = appSupportRoot();
  const found = new Set(known);
  if (fs.existsSync(root)) {
    for (const name of fs.readdirSync(root)) {
      if (/^limsplus/i.test(name)) found.add(name);
    }
  }
  return [...found];
}

let cleared = 0;

for (const folder of folderNames()) {
  const prefsPath = path.join(appSupportRoot(), folder, PREFS_FILE);
  if (!fs.existsSync(prefsPath)) continue;
  try {
    const data = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
    let changed = false;
    for (const key of TOKEN_KEYS) {
      if (typeof data[key] === 'string' && data[key].trim()) {
        data[key] = '';
        changed = true;
      }
    }
    if (!changed) {
      console.log(`No saved tokens in ${prefsPath}`);
      continue;
    }
    fs.writeFileSync(prefsPath, `${JSON.stringify(data, null, 2)}\n`);
    console.log(`Revoked saved tokens in ${prefsPath}`);
    cleared += 1;
  } catch (err) {
    console.error(`Failed ${prefsPath}:`, err.message);
    process.exitCode = 1;
  }
}

if (cleared === 0) {
  console.log('No saved access or refresh tokens were found.');
} else {
  console.log('Done. Restart the app. The next online launch asks for a new token.');
}
