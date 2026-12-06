const fs = require('fs');
const path = require('path');

// Both products start from this app, so CRA would only see apps/limsplus-lite/.env.
// Load the repo-root .env first. CRA does not override variables that are already set.
const rootEnvPath = path.resolve(__dirname, '../../.env');
if (fs.existsSync(rootEnvPath)) {
  require('dotenv').config({ path: rootEnvPath });
}

const extraSourceRoots = [
  path.resolve(__dirname, 'core-service'),
  path.resolve(__dirname, 'core-store'),
  path.resolve(__dirname, 'core-utils'),
  path.resolve(__dirname, 'core-components'),
  path.resolve(__dirname, '../integration-platform/src'),
  path.resolve(__dirname, '../integration-platform/core-service'),
  path.resolve(__dirname, '../integration-platform/core-store'),
  path.resolve(__dirname, '../integration-platform/core-utils'),
];

function includeIntegrationSources(rule) {
  if (!rule || typeof rule !== 'object') return;
  const loader = rule.loader ? String(rule.loader) : '';
  const usesBabel =
    loader.includes('babel-loader') ||
    (Array.isArray(rule.use) &&
      rule.use.some(
        (entry) =>
          entry &&
          (String(entry.loader || entry).includes('babel-loader') ||
            (entry.loader && String(entry.loader).includes('babel-loader'))),
      ));
  if (usesBabel && rule.include) {
    const current = Array.isArray(rule.include) ? rule.include : [rule.include];
    const missing = extraSourceRoots.filter(
      (root) => !current.some((item) => String(item) === root),
    );
    if (missing.length) {
      rule.include = [...current, ...missing];
    }
  }
  if (Array.isArray(rule.oneOf)) rule.oneOf.forEach(includeIntegrationSources);
  if (Array.isArray(rule.rules)) rule.rules.forEach(includeIntegrationSources);
}

module.exports = {
  webpack: {
    configure: (webpackConfig) => {
      // CRA's ModuleScopePlugin rejects Babel's absolute @babel/runtime
      // helper imports (for example objectSpread2.js) even when they live
      // in this project's node_modules.
      webpackConfig.resolve = webpackConfig.resolve || {};
      webpackConfig.resolve.plugins = (
        webpackConfig.resolve.plugins || []
      ).filter(
        (plugin) =>
          !(
            plugin &&
            plugin.constructor &&
            plugin.constructor.name === 'ModuleScopePlugin'
          ),
      );
      (webpackConfig.module.rules || []).forEach(includeIntegrationSources);
      return webpackConfig;
    },
  },
};
