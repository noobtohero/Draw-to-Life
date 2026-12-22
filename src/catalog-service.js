// Shared card scanner catalog: merges every compiled card target into one
// MindAR .mind bundle so a single /scan page can recognize any printed card.
// Compiled .mind files are msgpack lists of per-target data; merging them is
// linear and avoids re-running feature extraction on every upload. The merged
// bundle is served from memory (versioned URLs) to avoid runtime file races.
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { decode, encode } from '@msgpack/msgpack';
import {
  ANIMATION_STATUS,
  CATALOG_TARGET_URL,
  EXPERIENCE_STATUS,
  MARKER_CHARACTER,
  MARKER_ID,
  MARKER_TARGET,
} from './config.js';
import { experiencePaths, listExperiences } from './experience-store.js';
import { toPublicAnimation } from './animation-service.js';

const MIND_TARGET_VERSION = 2;
const CATALOG_BUFFER_HISTORY = 4;

let cachedCatalog = null;
let inFlightBuild = null;
const catalogBuffers = new Map();

function isFinitePositive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

async function statIfPresent(file) {
  try {
    return await stat(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function compareRecords(a, b) {
  const byCreated = String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
  if (byCreated !== 0) return byCreated;
  return a.id.localeCompare(b.id);
}

function decodeCompiledTarget(buffer, label) {
  let decoded;
  try {
    decoded = decode(buffer);
  } catch {
    throw new Error(`Compiled target ${label} is unreadable.`);
  }
  if (
    !decoded ||
    decoded.v !== MIND_TARGET_VERSION ||
    !Array.isArray(decoded.dataList) ||
    decoded.dataList.length !== 1
  ) {
    throw new Error(`Compiled target ${label} has an unsupported format.`);
  }
  const item = decoded.dataList[0];
  const dimensions = item?.targetImage;
  if (!dimensions || !isFinitePositive(dimensions.width) || !isFinitePositive(dimensions.height)) {
    throw new Error(`Compiled target ${label} is missing dimensions.`);
  }
  return item;
}

export function mergeCompiledTargets(targetBuffers) {
  if (!Array.isArray(targetBuffers) || targetBuffers.length === 0) {
    throw new Error('No compiled targets to merge.');
  }
  const dataList = targetBuffers.map((buffer, index) => {
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    return decodeCompiledTarget(bytes, `#${index}`);
  });
  return {
    buffer: Buffer.from(encode({ v: MIND_TARGET_VERSION, dataList })),
    targetCount: dataList.length,
  };
}

async function loadCatalogSource() {
  const [markerTargetStat, markerCharacterStat, records] = await Promise.all([
    statIfPresent(MARKER_TARGET),
    statIfPresent(MARKER_CHARACTER),
    listExperiences(),
  ]);

  const items = [];
  if (markerTargetStat && markerCharacterStat) {
    items.push({
      id: MARKER_ID,
      kind: 'sample',
      targetFile: MARKER_TARGET,
      targetStat: markerTargetStat,
    });
  }

  const readyRecords = records
    .filter((record) => record.status === EXPERIENCE_STATUS.ready)
    .sort(compareRecords);
  for (const record of readyRecords) {
    const paths = experiencePaths(record.id);
    const [targetStat, characterStat] = await Promise.all([
      statIfPresent(paths.target),
      statIfPresent(paths.character),
    ]);
    if (!targetStat || !characterStat) continue;
    items.push({
      id: record.id,
      kind: 'experience',
      targetFile: paths.target,
      targetStat,
      record,
    });
  }

  const signature = items.map((item) => [
    item.kind,
    item.id,
    item.targetStat.size,
    item.targetStat.mtimeMs,
    item.record?.updatedAt ?? '',
    item.record?.animationStatus ?? '',
    item.record?.animation?.version ?? '',
  ].join(':')).join('|');

  return { items, signature };
}

function publicEntryFor(item, targetIndex, dataItem) {
  const fallbackAspect = dataItem.targetImage.width / dataItem.targetImage.height;
  if (item.kind === 'sample') {
    return {
      targetIndex,
      id: MARKER_ID,
      characterSrc: `/media/characters/${path.basename(MARKER_CHARACTER)}`,
      cardUrl: `/api/cards/${MARKER_ID}`,
      targetAspect: fallbackAspect,
    };
  }
  const { record } = item;
  const entry = {
    targetIndex,
    id: record.id,
    characterSrc: `/media/characters/${record.id}.png`,
    cardUrl: `/api/experiences/${record.id}/card`,
    targetAspect: record.targetAspect ?? fallbackAspect,
  };
  if (record.animationStatus === ANIMATION_STATUS.ready && record.animation) {
    const animation = toPublicAnimation(record);
    entry.animation = {
      version: animation.version,
      fps: animation.fps,
      frameDurationMs: animation.frameDurationMs,
      frameCount: animation.frameCount,
      width: animation.width,
      height: animation.height,
      frames: animation.frames,
    };
  }
  return entry;
}

function rememberCatalogBuffer(version, buffer) {
  catalogBuffers.set(String(version), buffer);
  while (catalogBuffers.size > CATALOG_BUFFER_HISTORY) {
    const oldest = catalogBuffers.keys().next().value;
    catalogBuffers.delete(oldest);
  }
}

async function buildCatalog(snapshot) {
  const dataList = [];
  const entries = [];
  for (const item of snapshot.items) {
    let buffer;
    try {
      buffer = await readFile(item.targetFile);
    } catch {
      continue;
    }
    let dataItem;
    try {
      dataItem = decodeCompiledTarget(buffer, item.id);
    } catch (error) {
      console.warn(`[catalog] skipping ${item.id}: ${error.message}`);
      continue;
    }
    const targetIndex = dataList.length;
    dataList.push(dataItem);
    entries.push(publicEntryFor(item, targetIndex, dataItem));
  }
  if (entries.length === 0) {
    throw new Error('No compiled card targets are available yet.');
  }
  const buffer = Buffer.from(encode({ v: MIND_TARGET_VERSION, dataList }));
  const version = Date.now();
  rememberCatalogBuffer(version, buffer);
  return {
    catalog: {
      version,
      targetSrc: `${CATALOG_TARGET_URL}?v=${version}`,
      entries,
    },
    buffer,
  };
}

async function ensureCatalog() {
  const snapshot = await loadCatalogSource();
  if (cachedCatalog && cachedCatalog.signature === snapshot.signature) {
    return cachedCatalog;
  }
  if (inFlightBuild) {
    await inFlightBuild.catch(() => {});
    return ensureCatalog();
  }
  const promise = buildCatalog(snapshot).then((result) => {
    cachedCatalog = { signature: snapshot.signature, ...result };
    return cachedCatalog;
  });
  inFlightBuild = promise;
  try {
    return await promise;
  } finally {
    if (inFlightBuild === promise) inFlightBuild = null;
  }
}

export async function getArCatalog() {
  const current = await ensureCatalog();
  return current.catalog;
}

export async function getArCatalogTarget(version) {
  const current = await ensureCatalog();
  if (!version) return current.buffer;
  return catalogBuffers.get(String(version)) ?? null;
}

export function resetCatalogCache() {
  cachedCatalog = null;
  inFlightBuild = null;
  catalogBuffers.clear();
}