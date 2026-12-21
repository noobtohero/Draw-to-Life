// Filesystem-backed experience store and deterministic per-experience paths.
// Single-instance prototype: records are JSON files under storage/experiences,
// written atomically so a crash never leaves a half-written record.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import {
  ANIMATIONS_DIR,
  CHARACTERS_DIR,
  DRAWINGS_DIR,
  EXPERIENCE_ID_BYTES,
  EXPERIENCE_ID_PATTERN,
  EXPERIENCES_DIR,
  EXPERIENCE_STATUS,
  MARKERS_DIR,
  TARGETS_DIR,
} from './config.js';

const validStatuses = new Set(Object.values(EXPERIENCE_STATUS));

export function isValidExperienceId(id) {
  return typeof id === 'string' && EXPERIENCE_ID_PATTERN.test(id);
}

export function generateExperienceId() {
  return randomBytes(EXPERIENCE_ID_BYTES).toString('hex');
}

export function experiencePaths(id) {
  if (!isValidExperienceId(id)) {
    throw new Error('Invalid experience id');
  }
  return {
    record: path.join(EXPERIENCES_DIR, `${id}.json`),
    drawing: path.join(DRAWINGS_DIR, `${id}.png`),
    character: path.join(CHARACTERS_DIR, `${id}.png`),
    marker: path.join(MARKERS_DIR, `${id}.png`),
    target: path.join(TARGETS_DIR, `${id}.mind`),
  };
}

export function animationPaths(id) {
  if (!isValidExperienceId(id)) {
    throw new Error('Invalid experience id');
  }
  const dir = path.join(ANIMATIONS_DIR, id);
  return {
    dir,
    manifest: path.join(dir, 'manifest.json'),
    frame: (index) => path.join(dir, `frame-${index}.png`),
  };
}

export async function saveExperience(record) {
  if (!record || !isValidExperienceId(record.id)) {
    throw new Error('Invalid experience record');
  }
  if (!validStatuses.has(record.status)) {
    throw new Error(`Invalid experience status: ${record.status}`);
  }
  const { record: recordPath } = experiencePaths(record.id);
  await mkdir(path.dirname(recordPath), { recursive: true });
  const tempPath = `${recordPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  await rename(tempPath, recordPath);
  return record;
}

export async function getExperience(id) {
  if (!isValidExperienceId(id)) return null;
  const { record: recordPath } = experiencePaths(id);
  try {
    const raw = await readFile(recordPath, 'utf8');
    const record = JSON.parse(raw);
    if (!record || record.id !== id || !validStatuses.has(record.status)) return null;
    return record;
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

export async function updateExperience(id, patch) {
  const current = await getExperience(id);
  if (!current) throw new Error('Experience not found');
  const next = {
    ...current,
    ...patch,
    id: current.id,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString(),
  };
  return saveExperience(next);
}

export async function listExperiences() {
  await mkdir(EXPERIENCES_DIR, { recursive: true });
  const entries = await readdir(EXPERIENCES_DIR, { withFileTypes: true });
  const records = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const id = entry.name.slice(0, -'.json'.length);
    if (!isValidExperienceId(id)) continue;
    try {
      const record = await getExperience(id);
      if (record) records.push(record);
    } catch {
      // Skip unreadable records; they cannot be resumed safely.
    }
  }
  return records;
}
