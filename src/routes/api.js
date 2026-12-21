import express from 'express';
import {
  AI_CHARACTER_ANIMATION_ENABLED,
  APP_NAME,
  AR_MARKER_DICTIONARY,
  AR_MARKER_SIZE_MM,
  AR_MAX_ACTIVE_CHARACTERS,
  BACKGROUND_REMOVAL_MODE,
  HOME_RECENT_CHARACTERS_LIMIT,
  HOME_RECENT_CHARACTERS_MAX_LIMIT,
  OPENROUTER_API_KEY,
} from '../config.js';

export function createApiRouter({ db }) {
  const router = express.Router();

  router.get('/api/health', (req, res) => {
    let database = 'ok';
    if (!db) {
      database = 'error';
    } else {
      try {
        db.prepare('SELECT 1').get();
      } catch (error) {
        console.error('Health check could not reach the database', error);
        database = 'error';
      }
    }
    res.status(database === 'ok' ? 200 : 503).json({
      status: database === 'ok' ? 'ok' : 'degraded',
      app: APP_NAME,
      database,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  // Only values that are safe for the browser are exposed here.
  router.get('/api/config', (req, res) => {
    res.json({
      homeRecentCharactersLimit: HOME_RECENT_CHARACTERS_LIMIT,
      homeRecentCharactersMaxLimit: HOME_RECENT_CHARACTERS_MAX_LIMIT,
      markerDictionary: AR_MARKER_DICTIONARY,
      markerSizeMm: AR_MARKER_SIZE_MM,
      maxActiveCharacters: AR_MAX_ACTIVE_CHARACTERS,
      backgroundRemovalMode: BACKGROUND_REMOVAL_MODE,
      aiAnimationEnabled: AI_CHARACTER_ANIMATION_ENABLED && Boolean(OPENROUTER_API_KEY),
    });
  });

  return router;
}
