// Phusion Passenger (Plesk Node.js hosting) loads the startup file with
// require(), which cannot load this ESM package directly on every Node version.
// This CommonJS wrapper imports the real ES module server, which starts the
// HTTP listener itself.
// In Plesk, set the Application Startup File to "server.cjs".
import('./server.js').catch((error) => {
  console.error('Failed to start application', error);
  process.exit(1);
});
