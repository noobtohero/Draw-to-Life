import { APP_NAME, DATABASE_PATH, HOST, PORT } from './src/config.js';
import { applyMigrations } from './src/db/migrate.js';
import { openDatabase } from './src/db/sqlite.js';
import { createApp, createServices } from './src/app.js';

export { createApp, createServices };

/**
 * Opens the database and applies the migrations.
 *
 * A database failure must not take the whole site down: the pages stay
 * reachable and the API answers with a clear "database unavailable" error, so
 * the deployment shows what is wrong instead of a blank 500.
 */
export function openDatabaseWithMigrations(databasePath = DATABASE_PATH) {
  try {
    const db = openDatabase(databasePath);
    applyMigrations(db);
    return { db, error: null };
  } catch (error) {
    console.error('The database could not be opened:', error);
    return { db: null, error };
  }
}

export function startServer({ port = PORT, host = HOST } = {}) {
  const { db, error } = openDatabaseWithMigrations();

  const services = createServices({ db });
  const recovered = services.jobRunner.recoverInterruptedJobs();
  if (recovered > 0) {
    console.log(`Re-queued ${recovered} interrupted job(s)`);
  }

  const app = createApp({
    db,
    jobRunner: services.jobRunner,
    uploadRateLimiter: services.uploadRateLimiter,
    feedRateLimiter: services.feedRateLimiter,
    reportRateLimiter: services.reportRateLimiter,
  });

  const server = app.listen(port, host, () => {
    console.log(`${APP_NAME} listening on http://${host}:${port}`);
    if (error) {
      console.error('The application is running without a database; API routes will fail.');
    }
  });

  return { app, server, db, services };
}

// The server starts as soon as this module is loaded. Hosting platforms either
// load `server.cjs` (which imports this module) or `server.js` directly, and in
// both cases the process entry point is not this file. Tests that only need the
// Express app import `src/app.js` instead.
const autoStartDisabled = process.env.DTS_DISABLE_AUTOSTART === '1';
if (!autoStartDisabled) {
  startServer();
}
