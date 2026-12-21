import { randomUUID } from 'node:crypto';
import express from 'express';
import {
  ADMIN_TOKEN,
  HOME_RECENT_CHARACTERS_LIMIT,
  HOME_RECENT_CHARACTERS_MAX_LIMIT,
  REPORT_REASONS,
} from '../config.js';
import { listRecentPublishedCharacters } from '../domain/characters.js';
import { createReport, listReports, updateReportStatus } from '../domain/reports.js';
import { HttpError } from '../middleware/error.js';

/**
 * Public routes of the Home feed and the moderation workflow.
 *
 * This router is mounted before the creator routes, because the feed path
 * would otherwise be matched by the owner-only character route.
 */
export function createFeedRouter({ db, feedRateLimiter, reportRateLimiter }) {
  const router = express.Router();

  router.get('/api/characters/recent', feedRateLimiter, (req, res) => {
    const requested = Number.parseInt(String(req.query.limit ?? ''), 10);
    const limit = Number.isInteger(requested) && requested > 0
      ? Math.min(requested, HOME_RECENT_CHARACTERS_MAX_LIMIT)
      : HOME_RECENT_CHARACTERS_LIMIT;

    const characters = listRecentPublishedCharacters(db, limit).map((character) => ({
      id: character.id,
      displayName: character.display_name,
      publishedAt: character.published_at,
      imageUrl: character.preview_asset_id
        ? `/api/characters/${character.id}/image/preview`
        : null,
    }));

    res.json({ characters, limit });
  });

  router.post('/api/characters/:id/report', reportRateLimiter, (req, res, next) => {
    try {
      const reason = String(req.body?.reason ?? '');
      if (!REPORT_REASONS.includes(reason)) {
        throw new HttpError(422, 'invalid_reason', `The reason must be one of ${REPORT_REASONS.join(', ')}.`);
      }

      const character = db.prepare('SELECT id FROM characters WHERE id = ?').get(req.params.id);
      if (!character) {
        throw new HttpError(404, 'character_not_found', 'The character does not exist.');
      }

      const details = String(req.body?.details ?? '').slice(0, 500);
      const now = new Date().toISOString();
      const report = createReport(db, {
        id: randomUUID().replace(/-/g, ''),
        characterId: character.id,
        reason,
        details,
        now,
      });

      res.status(201).json({ id: report.id, status: report.status });
    } catch (error) {
      next(error);
    }
  });

  // The moderation endpoints are only reachable with the admin token.
  router.get('/api/admin/reports', (req, res, next) => {
    try {
      assertAdmin(req);
      const status = req.query.status ? String(req.query.status) : undefined;
      const reports = listReports(db, status).map((report) => ({
        id: report.id,
        characterId: report.character_id,
        reason: report.reason,
        details: report.details,
        status: report.status,
        createdAt: report.created_at,
      }));
      res.json({ reports });
    } catch (error) {
      next(error);
    }
  });

  router.post('/api/admin/reports/:id/resolve', (req, res, next) => {
    try {
      assertAdmin(req);
      const status = String(req.body?.status ?? '');
      if (!['resolved', 'dismissed'].includes(status)) {
        throw new HttpError(422, 'invalid_status', 'The status must be resolved or dismissed.');
      }
      const report = updateReportStatus(db, req.params.id, status, new Date().toISOString());
      if (!report) {
        throw new HttpError(404, 'report_not_found', 'The report does not exist.');
      }
      res.json({ id: report.id, status: report.status });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

function assertAdmin(req) {
  if (!ADMIN_TOKEN) {
    throw new HttpError(503, 'moderation_disabled', 'The moderation API is not configured.');
  }
  const token = req.get('x-admin-token');
  if (!token || token !== ADMIN_TOKEN) {
    throw new HttpError(401, 'admin_token_required', 'A valid admin token is required.');
  }
}
