// Phusion Passenger (Plesk Node.js hosting) loads the startup file with
// require(), which cannot load this ESM package directly on every Node version.
// This CommonJS wrapper dynamically imports the real ES module server and
// starts it explicitly, because the imported module is not the process entry
// point here.
// In Plesk, set the Application Startup File to "server.cjs".
import('./server.js')
  .then(({ startServer }) => {
    startServer();
  })
  .catch((error) => {
    console.error('Failed to start application', error);
    process.exit(1);
  });
