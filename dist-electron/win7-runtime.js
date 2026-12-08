'use strict';

// Electron 22 bundles Node.js 16, which does not provide the Fetch API globals
// used by the recovered application. Pin Undici 5.x in package.json so these
// globals are available consistently in the desktop main process and LAN API.
const undici = require('undici');

for (const name of ['fetch', 'Headers', 'Request', 'Response', 'FormData']) {
  if (typeof undici[name] !== 'undefined') {
    globalThis[name] = undici[name];
  }
}

module.exports = undici;
