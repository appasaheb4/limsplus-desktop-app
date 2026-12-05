const path = require('path');

const integrationSrc = path.resolve(__dirname, '../integration-platform/src');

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
    if (!current.some((item) => String(item) === integrationSrc)) {
      rule.include = [...current, integrationSrc];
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
