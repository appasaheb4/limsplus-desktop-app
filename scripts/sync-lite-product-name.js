/**
 * Points the Electron build at one product.
 * LIMSPLUS_PRODUCT=limsplus-lite | integration-platform
 * Version stays on apps/limsplus-lite/package.json. Name and app id come from that product's package.json.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const electronPkgPath = path.join(root, 'apps', 'limsplus-lite', 'package.json');

function productPackagePath(id) {
  if (id === 'integration-platform') {
    return path.join(root, 'apps', 'integration-platform', 'package.json');
  }
  return electronPkgPath;
}

function main() {
  const productId = process.env.LIMSPLUS_PRODUCT || 'limsplus-lite';
  const productPkg = JSON.parse(
    fs.readFileSync(productPackagePath(productId), 'utf8'),
  );
  const identity = productPkg.limsplusProduct;
  if (!identity || !identity.appId || !identity.productName) {
    throw new Error(`Missing limsplusProduct in ${productPackagePath(productId)}`);
  }

  const electronPkg = JSON.parse(fs.readFileSync(electronPkgPath, 'utf8'));
  const version = String(electronPkg.version || productPkg.version || '0.0.0').trim();
  const productName = `${identity.productName} ${version}`;

  electronPkg.build = electronPkg.build || {};
  electronPkg.build.appId = identity.appId;
  electronPkg.build.productName = productName;
  electronPkg.build.directories = electronPkg.build.directories || {};
  electronPkg.build.directories.output = `../../build/${productId}`;
  electronPkg.build.extraResources = extraResourcesFor(productId);
  electronPkg.build.asarUnpack =
    productId === 'integration-platform'
      ? []
      : [
          '**/node_modules/mongodb-memory-server/**/*',
          '**/node_modules/mongodb-memory-server-core/**/*',
        ];

  if (electronPkg.build.nsis) {
    electronPkg.build.nsis.shortcutName = productName;
    electronPkg.build.nsis.uninstallDisplayName = '${productName}';
  }
  if (electronPkg.build.dmg) {
    electronPkg.build.dmg.title = productName;
  }
  if (electronPkg.build.win) {
    electronPkg.build.win.artifactName = '${productName} Setup.${ext}';
  }
  if (electronPkg.build.dmg) {
    electronPkg.build.dmg.artifactName = '${productName}.${ext}';
  }

  fs.writeFileSync(electronPkgPath, `${JSON.stringify(electronPkg, null, 2)}\n`);
  const packed = electronPkg.build.extraResources.map((item) => item.to).join(', ');
  console.info(`[product] ${productId} → ${productName} (${identity.appId})`);
  console.info(`[product] resources: ${packed}`);
}

function extraResourcesFor(productId) {
  const installIdentity = {
    from: 'assets/install-identity.json',
    to: 'install-identity.json',
  };
  if (productId === 'integration-platform') {
    return [
      {
        from: '../integration-platform/resources/server/',
        to: 'server/',
        filter: ['**/*'],
      },
      {
        from: '../integration-platform/data',
        to: 'data',
        filter: ['**/*'],
      },
      installIdentity,
    ];
  }
  return [
    {
      from: 'app/frontend',
      to: 'portal-build',
      filter: ['**/*'],
    },
    {
      from: 'app/backend',
      to: 'lite-backend',
      filter: ['**/*'],
    },
    {
      from: 'database',
      to: 'database',
      filter: ['**/*'],
    },
    installIdentity,
  ];
}

main();
