import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CARD_SPEC, CARD_STATS, MARKER_SPEC, THEME_IDS } from '../config.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { markerMatrix } from './marker.js';
import { normalizeArt, renderCardPng, renderCharacter, renderPrintSheet, renderThumb } from './render/index.js';

const CARD_ID_PATTERN = /^[a-f0-9]{12}$/;
const CARD_ID_ATTEMPTS = 20;
const MARKER_ATTEMPTS = 80;

export function isCardId(value) {
  return typeof value === 'string' && CARD_ID_PATTERN.test(value);
}

const ASSET_KINDS = Object.freeze({
  image: { column: 'card_path', mime: 'image/png' },
  art: { column: 'art_path', mime: 'image/png' },
  thumb: { column: 'thumb_path', mime: 'image/webp' },
  character: { column: 'char_path', mime: 'image/webp' },
  print: { column: 'print_path', mime: 'image/png' },
});

export function createCardService({ db, config, uploadService, jobService }) {
  const insertCard = db.prepare(`
    INSERT INTO cards (id, upload_id, job_id, name, flavor, theme, hp, atk, marker_id, source, art_path, card_path, thumb_path, char_path, print_path, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const selectCard = db.prepare('SELECT * FROM cards WHERE id = ?');
  const selectByJob = db.prepare('SELECT * FROM cards WHERE job_id = ?');
  const selectByMarker = db.prepare('SELECT * FROM cards WHERE marker_id = ?');
  const selectMarkerIds = db.prepare('SELECT marker_id FROM cards');
  const selectRecent = db.prepare('SELECT * FROM cards ORDER BY created_at DESC, rowid DESC LIMIT ?');
  const selectPage = db.prepare('SELECT * FROM cards ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?');
  const countCards = db.prepare('SELECT COUNT(*) AS total FROM cards');

  function serializeCard(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      flavor: row.flavor,
      theme: row.theme,
      hp: row.hp,
      atk: row.atk,
      markerId: row.marker_id,
      source: row.source,
      createdAt: row.created_at,
      urls: {
        card: `/api/cards/${row.id}/image`,
        art: `/api/cards/${row.id}/art`,
        thumb: `/api/cards/${row.id}/thumb`,
        character: `/api/cards/${row.id}/character`,
        print: `/api/cards/${row.id}/print`,
        marker: `/api/markers/${row.marker_id}/image`,
        page: `/cards/${row.id}`,
        printPage: `/cards/${row.id}/print`,
      },
    };
  }

  function getCardRow(id) {
    if (!isCardId(id)) return null;
    return selectCard.get(id) ?? null;
  }

  function getCard(id) {
    return serializeCard(getCardRow(id));
  }

  function getCardByMarker(markerId) {
    return serializeCard(selectByMarker.get(markerId) ?? null);
  }

  function listRecent(limit) {
    return selectRecent.all(limit).map(serializeCard);
  }

  function listCards({ limit, offset }) {
    return {
      items: selectPage.all(limit, offset).map(serializeCard),
      total: countCards.get().total,
      limit,
      offset,
    };
  }

  function allocateMarkerId() {
    const used = new Set(selectMarkerIds.all().map((row) => row.marker_id));
    if (used.size >= MARKER_SPEC.count) {
      throw new HttpError(503, 'MARKER_POOL_EXHAUSTED', 'All marker ids are in use');
    }
    for (let attempt = 0; attempt < MARKER_ATTEMPTS; attempt++) {
      const candidate = crypto.randomInt(MARKER_SPEC.minId, MARKER_SPEC.maxId + 1);
      if (!used.has(candidate)) return candidate;
    }
    const start = crypto.randomInt(0, MARKER_SPEC.count);
    for (let offset = 0; offset < MARKER_SPEC.count; offset++) {
      const candidate = (start + offset) % MARKER_SPEC.count;
      if (!used.has(candidate)) return candidate;
    }
    throw new HttpError(503, 'MARKER_POOL_EXHAUSTED', 'All marker ids are in use');
  }

  function generateCardId() {
    for (let attempt = 0; attempt < CARD_ID_ATTEMPTS; attempt++) {
      const id = crypto.randomBytes(6).toString('hex');
      if (!selectCard.get(id)) return id;
    }
    throw new Error('Could not allocate a unique card id');
  }

  function rollStats(id) {
    const hp = CARD_STATS.hpBase + (Number.parseInt(id.slice(0, 2), 16) % CARD_STATS.hpVariants) * CARD_STATS.hpStep;
    const atk = CARD_STATS.atkBase + (Number.parseInt(id.slice(2, 4), 16) % CARD_STATS.atkVariants);
    return { hp, atk };
  }

  async function createCard({ uploadId, jobId, name, flavor = '', theme }) {
    if (!THEME_IDS.includes(theme)) throw badRequest('INVALID_THEME', 'Unknown theme');
    const upload = uploadService.getUpload(uploadId);
    if (!upload) throw new HttpError(404, 'UPLOAD_NOT_FOUND', 'Upload not found');

    const job = jobService.getJobRow(jobId);
    if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', 'Job not found');
    if (job.upload_id !== uploadId) throw badRequest('INVALID_JOB', 'Job does not belong to this upload');
    if (job.type !== 'cutout' && job.type !== 'redraw') throw badRequest('INVALID_JOB', 'Unsupported job type');
    if (job.status !== 'done' || !job.result_path) {
      throw new HttpError(409, 'JOB_NOT_READY', 'Artwork is not ready yet');
    }
    const existing = selectByJob.get(jobId);
    if (existing) {
      throw new HttpError(409, 'CARD_ALREADY_CREATED', 'A card has already been created from this artwork', {
        cardId: existing.id,
      });
    }

    const artSourcePath = path.join(config.storageDir, job.result_path);
    let sourceArt;
    try {
      sourceArt = await fs.readFile(artSourcePath);
    } catch {
      throw new HttpError(409, 'ARTWORK_MISSING', 'Artwork file is missing; please regenerate');
    }

    let art;
    try {
      art = await normalizeArt(sourceArt);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, 'ARTWORK_INVALID', 'Artwork is empty or could not be processed');
    }

    const id = generateCardId();
    const { hp, atk } = rollStats(id);
    const markerId = allocateMarkerId();
    const dir = path.join(config.cardsDir, id);
    const relative = {
      art: path.posix.join('cards', id, 'art.png'),
      card: path.posix.join('cards', id, 'card.png'),
      thumb: path.posix.join('cards', id, 'thumb.webp'),
      character: path.posix.join('cards', id, 'character.webp'),
      print: path.posix.join('cards', id, 'print.png'),
    };

    try {
      await fs.mkdir(dir, { recursive: true });
      const cardPng = await renderCardPng({
        id,
        name,
        flavor,
        theme,
        hp,
        atk,
        markerId,
        markerMatrix: markerMatrix(markerId),
        artDataUri: art.dataUri,
        artWidth: art.width,
        artHeight: art.height,
      });
      const thumb = await renderThumb(cardPng);
      const character = await renderCharacter(art.buffer);
      const print = await renderPrintSheet(cardPng, { name });

      await Promise.all([
        fs.writeFile(path.join(config.storageDir, relative.art), art.buffer),
        fs.writeFile(path.join(config.storageDir, relative.card), cardPng),
        fs.writeFile(path.join(config.storageDir, relative.thumb), thumb),
        fs.writeFile(path.join(config.storageDir, relative.character), character),
        fs.writeFile(path.join(config.storageDir, relative.print), print),
      ]);

      const createdAt = new Date().toISOString();
      insertCard.run(
        id,
        uploadId,
        jobId,
        name,
        flavor,
        theme,
        hp,
        atk,
        markerId,
        job.type,
        relative.art,
        relative.card,
        relative.thumb,
        relative.character,
        relative.print,
        createdAt,
      );
      return getCard(id);
    } catch (error) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      if (error instanceof HttpError) throw error;
      const message = String(error?.message ?? '');
      if (message.includes('UNIQUE constraint failed: cards.job_id')) {
        // A concurrent request created the card from the same artwork while we were rendering.
        const existing = selectByJob.get(jobId);
        throw new HttpError(409, 'CARD_ALREADY_CREATED', 'A card has already been created from this artwork', {
          cardId: existing?.id ?? null,
        });
      }
      if (message.includes('UNIQUE constraint failed: cards.marker_id')) {
        throw new HttpError(409, 'MARKER_CONFLICT', 'Marker id conflict, please try again');
      }
      throw error;
    }
  }

  function getAsset(cardId, kind) {
    const asset = ASSET_KINDS[kind];
    if (!asset) return null;
    const row = getCardRow(cardId);
    if (!row) return null;
    return {
      absolutePath: path.join(config.storageDir, row[asset.column]),
      mime: asset.mime,
      fileName: `${cardId}-${kind === 'image' ? 'card' : kind}.${asset.mime === 'image/webp' ? 'webp' : 'png'}`,
    };
  }

  return {
    createCard,
    getCard,
    getCardRow,
    getCardByMarker,
    listRecent,
    listCards,
    getAsset,
    serializeCard,
  };
}

export { CARD_SPEC };
