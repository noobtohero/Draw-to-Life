import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express from 'express';
import { APP_NAME, DATABASE_PATH, HOST, PORT } from './src/config.js';
import { applyMigrations } from './src/db/migrate.js';
import { openDatabase } from './src/db/sqlite.js';
import { errorHandler, notFoundHandler } from './src/middleware/error.js';
import { createApiRouter } from './src/routes/api.js';
import { createPagesRouter } from './src/routes/pages.js';

export function createApp({ db, buildDir } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(compression());
  app.use(express.json({ limit: '1mb' }));
  app.use(createApiRouter({ db }));
  app.use(createPagesRouter(buildDir ? { buildDir } : {}));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export function startServer({ port = PORT, host = HOST } = {}) {
  const db = openDatabase(DATABASE_PATH);
  applyMigrations(db);
  const app = createApp({ db });
  const server = app.listen(port, host, () => {
    console.log(`${APP_NAME} listening on http://${host}:${port}`);
  });
  return { app, server, db };
}

// Only start a listener when this module is the process entry point, so tests
// can import `createApp` without binding a port.
const entryPoint = process.argv[1] ? path.resolve(process.argv[1]) : null;
const isEntryPoint = entryPoint === path.resolve(fileURLToPath(import.meta.url));
if (isEntryPoint) {
  startServer();
}
