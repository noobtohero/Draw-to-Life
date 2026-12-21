import compression from 'compression';
import express from 'express';
import { getAsset } from './domain/assets.js';
import { CHARACTER_STATUS, getCharacter, updateCharacter } from './domain/characters.js';
import { JOB_TYPE } from './domain/jobs.js';
import { HttpError, errorHandler, notFoundHandler } from './middleware/error.js';
import { createRateLimiter } from './middleware/rate-limit.js';
import { createApiRouter } from './routes/api.js';
import { createCreatorRouter } from './routes/creator.js';
import { createFeedRouter } from './routes/feed.js';
import { createPagesRouter } from './routes/pages.js';
import { createPlayRouter } from './routes/play.js';
import { prepareCharacterCutout } from './services/character-preparation.js';
import { createJobQueue } from './services/job-queue.js';
import { createJobRunner } from './services/job-runner.js';
import { securityHeaders } from './middleware/security-headers.js';
import {
  LOOKUP_RATE_LIMIT_MAX,
  LOOKUP_RATE_LIMIT_WINDOW_MS,
  REPORT_RATE_LIMIT_MAX,
  REPORT_RATE_LIMIT_WINDOW_MS,
  UPLOAD_RATE_LIMIT_MAX,
  UPLOAD_RATE_LIMIT_WINDOW_MS,
} from './config.js';

// Image processing runs one job at a time: the deployment target is a single
// small instance and parallel segmentation would starve the web server.
export const JOB_CONCURRENCY = 1;

function createUnavailableJobRunner() {
  // Without a database no job can be persisted, so the runner reports every
  // request as unavailable instead of failing with a driver error.
  return {
    register() {},
    enqueue() {},
    run: async () => null,
    recoverInterruptedJobs: () => 0,
  };
}

export function createServices({ db }) {
  const queue = createJobQueue({ concurrency: JOB_CONCURRENCY });
  const jobRunner = db ? createJobRunner({ db, queue }) : createUnavailableJobRunner();

  if (db) {
    jobRunner.register(JOB_TYPE.backgroundRemoval, async (job) => {
      const character = getCharacter(db, job.character_id);
      if (!character) {
        const error = new Error('The character does not exist.');
        error.code = 'character_not_found';
        throw error;
      }

      const sourceAsset = getAsset(db, character.original_asset_id);
      if (!sourceAsset) {
        const error = new Error('The original image is missing.');
        error.code = 'original_asset_missing';
        throw error;
      }

      updateCharacter(db, character.id, {
        status: CHARACTER_STATUS.processing,
        updated_at: new Date().toISOString(),
      });
      return prepareCharacterCutout({ db, character, sourceAsset });
    });
  }

  const uploadRateLimiter = createRateLimiter({
    windowMs: UPLOAD_RATE_LIMIT_WINDOW_MS,
    max: UPLOAD_RATE_LIMIT_MAX,
  });

  const feedRateLimiter = createRateLimiter({
    windowMs: LOOKUP_RATE_LIMIT_WINDOW_MS,
    max: LOOKUP_RATE_LIMIT_MAX,
  });
  const reportRateLimiter = createRateLimiter({
    windowMs: REPORT_RATE_LIMIT_WINDOW_MS,
    max: REPORT_RATE_LIMIT_MAX,
  });

  return { queue, jobRunner, uploadRateLimiter, feedRateLimiter, reportRateLimiter };
}

export function createApp({
  db,
  buildDir,
  jobRunner,
  uploadRateLimiter,
  feedRateLimiter,
  reportRateLimiter,
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(compression());
  app.use(securityHeaders);
  app.use(express.json({ limit: '1mb' }));
  app.use(createApiRouter({ db }));

  // The limiters can be injected for tests; by default they follow the
  // configured limits.
  const uploadLimiter =
    uploadRateLimiter ??
    createRateLimiter({ windowMs: UPLOAD_RATE_LIMIT_WINDOW_MS, max: UPLOAD_RATE_LIMIT_MAX });
  const feedLimiter =
    feedRateLimiter ??
    createRateLimiter({ windowMs: LOOKUP_RATE_LIMIT_WINDOW_MS, max: LOOKUP_RATE_LIMIT_MAX });
  const reportLimiter =
    reportRateLimiter ??
    createRateLimiter({ windowMs: REPORT_RATE_LIMIT_WINDOW_MS, max: REPORT_RATE_LIMIT_MAX });

  if (db) {
    app.use(createPlayRouter({ db, feedRateLimiter: feedLimiter }));
    // The feed router comes first so `/api/characters/recent` is not matched
    // by the owner-only character route.
    app.use(createFeedRouter({ db, feedRateLimiter: feedLimiter, reportRateLimiter: reportLimiter }));
    app.use(createCreatorRouter({ db, jobRunner, uploadRateLimiter: uploadLimiter }));
  } else {
    // The pages stay reachable, but every data route explains that the
    // database is unavailable.
    app.use('/api', (req, res, next) => {
      next(new HttpError(503, 'database_unavailable', 'The database is not available right now.'));
    });
  }

  app.use(createPagesRouter(buildDir ? { buildDir } : {}));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
