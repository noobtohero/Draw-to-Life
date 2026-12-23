import 'dotenv/config';
import { loadConfig } from './src/config.js';
import { createApp } from './src/app.js';

const config = loadConfig();
const { app, close } = createApp(config);

const server = app.listen(config.port, config.host, () => {
  console.log(`[draw-to-life] listening on http://${config.host}:${config.port} (${config.nodeEnv})`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[draw-to-life] ${signal} received, shutting down`);
  server.close(() => {
    close();
    process.exit(0);
  });
  // Passenger may keep idle connections open; force exit after a short grace period.
  setTimeout(() => {
    close();
    process.exit(0);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
