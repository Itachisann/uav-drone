const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

const defaultResolveRequest = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  // satellite.js v7 dynamically imports Emscripten WASM runtimes that reference
  // Node built-ins (node:module). The app only uses pure-JS SGP4 propagation.
  if (
    (moduleName === '#wasm-single-thread' || moduleName === '#wasm-multi-thread') &&
    context.originModulePath.includes('satellite.js')
  ) {
    return { type: 'empty' };
  }

  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
