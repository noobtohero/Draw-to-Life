// Passenger (Plesk) startup file. Loads the ESM application from server.js.
const path = require('node:path');
const { pathToFileURL } = require('node:url');

import(pathToFileURL(path.join(__dirname, 'server.js')).href).catch((error) => {
  console.error('[draw-to-life] failed to start', error);
  process.exit(1);
});
