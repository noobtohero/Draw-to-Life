import compression from 'compression';
import express from 'express';
import { getAsset } from './domain/assets.js';
import { CHARACTER_STATUS, getCharacter, updateCharacter } from './domain/characters.js';
import { JOB_TYPE } from './domain/jobs.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { createRateLimiter } from './middleware/rate-limit.js';
import { createApiRouter } from './routes/api.js';
import { createCreatorRouter } from './routes/creator.js';
import { createPagesRouter } from './routes/pages.js';
import { prepareCharacterCutout } from './services/character-preparation.js';
import { createJobQueue } from './services/job-queue.js';
import { createJobRunner } from './services/job-runner.js';
import { UPLOAD_RATE_LIMIT_MAX, UPLOAD_RATE_LIMIT_WINDOW_MS } from './config.js';

// Image processing runs one job at a time: the deployment target is a single
// small instance and parallel segmentation would starve the web server.
export const JOB_CONCURRENCY = 1;

export function createServices({ db }) {
  const queue = createJobQueue({ concurrency: JOB_CONCURRENCY });
  const jobRunner = createJobRunner({ db, queue });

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

  const uploadRateLimiter = createRateLimiter({
    windowMs: UPLOAD_RATE_LIMIT_WINDOW_MS,
    max: UPLOAD_RATE_LIMIT_MAX,
  });

  return { queue, jobRunner, uploadRateLimiter };
}

export function createApp({ db, buildDir, jobRunner, uploadRateLimiter } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(compression());
  app.use(express.json({ limit: '1mb' }));
  app.use(createApiRouter({ db }));
  app.use(createCreatorRouter({ db, jobRunner, uploadRateLimiter }));
  app.use(createPagesRouter(buildDir ? { buildDir } : {}));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
