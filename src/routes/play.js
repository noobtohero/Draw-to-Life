import express from 'express';
import {
  AR_MARKER_DICTIONARY,
  AR_MARKER_SIZE_MM,
  AR_MAX_ACTIVE_CHARACTERS,
  AR_DETECT_FRAME_WIDTH,
  AR_DETECT_MAX_FPS,
} from '../config.js';
import { findPublishedCardsByMarkerIds } from '../domain/cards.js';

export const MAX_LOOKUP_MARKER_IDS = 16;

/**
 * Routes used by the AR player.
 *
 * Everything here is public and only exposes characters that were published
 * explicitly; the marker id is a public identifier and not a secret.
 */
export function createPlayRouter({ db }) {
  const router = express.Router();

  router.get('/api/play/config', (req, res) => {
    res.json({
      markerDictionary: AR_MARKER_DICTIONARY,
      markerSizeMm: AR_MARKER_SIZE_MM,
      maxActiveCharacters: AR_MAX_ACTIVE_CHARACTERS,
      detectFrameWidth: AR_DETECT_FRAME_WIDTH,
      detectMaxFps: AR_DETECT_MAX_FPS,
    });
  });

  router.post('/api/cards/lookup', (req, res, next) => {
    try {
      const body = req.body ?? {};
      const markerIds = Array.isArray(body.markerIds) ? body.markerIds : [];
      if (markerIds.length === 0) {
        res.json({ cards: [] });
        return;
      }
      if (markerIds.length > MAX_LOOKUP_MARKER_IDS) {
        res.status(400).json({
          error: {
            code: 'too_many_marker_ids',
            message: `At most ${MAX_LOOKUP_MARKER_IDS} marker ids can be looked up at once.`,
          },
        });
        return;
      }

      const ids = markerIds
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value >= 0);

      const cards = findPublishedCardsByMarkerIds(db, {
        dictionary: AR_MARKER_DICTIONARY,
        markerIds: ids,
      }).map((card) => ({
        cardId: card.id,
        characterId: card.character_id,
        displayName: card.display_name,
        markerId: card.marker_id,
        markerDictionary: card.marker_dictionary,
        markerSizeMm: card.marker_size_mm,
        imageUrl: `/api/characters/${card.character_id}/image/cutout`,
      }));

      res.json({ cards });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
