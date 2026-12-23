import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JOB_STATUS } from '../config.js';
import { HttpError, notFound } from '../lib/errors.js';

const ID_PATTERN = /^[a-f0-9]{24}$/;

export function isJobId(value) {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

export function createJobService({ db, config, uploadService, cutoutService, redrawClient, logger = console }) {
  const insertJob = db.prepare(
    'INSERT INTO jobs (id, upload_id, type, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const selectJob = db.prepare('SELECT * FROM jobs WHERE id = ?');
  const selectJobByUploadAndType = db.prepare(
    'SELECT * FROM jobs WHERE upload_id = ? AND type = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
  );
  const updateStatus = db.prepare('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?');
  const updateRunning = db.prepare("UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ?");
  const updateDone = db.prepare("UPDATE jobs SET status = 'done', result_path = ?, error = NULL, updated_at = ? WHERE id = ?");
  const updateFailed = db.prepare("UPDATE jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?");
  const selectPending = db.prepare("SELECT id FROM jobs WHERE status IN ('queued', 'running') ORDER BY created_at ASC, rowid ASC");

  // Cutout and redraw use independent queues so a slow remote redraw never blocks local cutouts.
  const chains = {
    cutout: Promise.resolve(),
    redraw: Promise.resolve(),
  };
  let stopped = false;

  function toJob(row) {
    if (!row) return null;
    return {
      id: row.id,
      uploadId: row.upload_id,
      type: row.type,
      status: row.status,
      resultUrl: row.status === JOB_STATUS.done ? `/api/jobs/${row.id}/result` : null,
      error: row.error ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function getJobRow(id) {
    if (!isJobId(id)) return null;
    return selectJob.get(id) ?? null;
  }

  function getJob(id) {
    return toJob(getJobRow(id));
  }

  function getResultPath(id) {
    const row = getJobRow(id);
    if (!row || row.status !== JOB_STATUS.done || !row.result_path) return null;
    return path.join(config.storageDir, row.result_path);
  }

  function findReusableJob(uploadId, type) {
    const row = selectJobByUploadAndType.get(uploadId, type);
    if (!row) return null;
    return row.status === JOB_STATUS.done || row.status === JOB_STATUS.queued || row.status === JOB_STATUS.running ? row : null;
  }

  /**
   * Creates (or reuses an in-flight/finished) job for an upload and schedules it.
   * @returns {{ job: object, reused: boolean }}
   */
  function requestJob(uploadId, type) {
    if (type !== 'cutout' && type !== 'redraw') throw new HttpError(400, 'INVALID_JOB_TYPE', 'Unsupported job type');
    const upload = uploadService.getUpload(uploadId);
    if (!upload) throw notFound('Upload not found');

    const reusable = findReusableJob(uploadId, type);
    if (reusable) {
      if (reusable.status === JOB_STATUS.queued && config.jobs.autoStart) enqueue(reusable.id);
      return { job: toJob(reusable), reused: true };
    }

    const id = crypto.randomBytes(12).toString('hex');
    const now = new Date().toISOString();
    insertJob.run(id, uploadId, type, JOB_STATUS.queued, now, now);
    if (config.jobs.autoStart) enqueue(id);
    return { job: toJob(selectJob.get(id)), reused: false };
  }

  function enqueue(jobId) {
    if (stopped) return;
    const row = getJobRow(jobId);
    if (!row) return;
    const queueKey = row.type === 'redraw' ? 'redraw' : 'cutout';
    chains[queueKey] = chains[queueKey]
      .then(() => processJob(jobId))
      .catch((error) => {
        logger.error?.(`[jobs] unexpected failure for ${jobId}:`, error);
      });
  }

  async function writeFileAtomic(targetPath, data) {
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    const tempPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tempPath, data);
    await fs.rename(tempPath, targetPath);
  }

  async function processJob(jobId) {
    if (stopped) return;
    const row = getJobRow(jobId);
    if (!row || row.status !== JOB_STATUS.queued) return;

    updateRunning.run(new Date().toISOString(), jobId);
    try {
      const upload = uploadService.getUpload(row.upload_id);
      if (!upload) throw new Error('Upload not found');
      const inputPath = path.join(config.storageDir, upload.originalPath);
      const input = await fs.readFile(inputPath);

      let resultRelative;
      if (row.type === 'cutout') {
        const cutout = await cutoutService.removeBackground(input);
        resultRelative = path.posix.join('uploads', upload.id, 'cutout.png');
        await writeFileAtomic(path.join(config.storageDir, resultRelative), cutout);
      } else {
        const generated = await redrawClient.redraw({ imageBuffer: input, mime: upload.mime });
        const cutout = await cutoutService.removeBackground(generated.imageBuffer);
        resultRelative = path.posix.join('uploads', upload.id, 'redraw.png');
        await writeFileAtomic(path.join(config.storageDir, resultRelative), cutout);
      }

      updateDone.run(resultRelative, new Date().toISOString(), jobId);
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : 'Job failed';
      updateFailed.run(message.slice(0, 500), new Date().toISOString(), jobId);
      logger.warn?.(`[jobs] ${row.type} job ${jobId} failed: ${message}`);
    }
  }

  /** Re-queues jobs that were interrupted by a restart. */
  function resumePending() {
    for (const row of selectPending.all()) {
      updateStatus.run(JOB_STATUS.queued, new Date().toISOString(), row.id);
      enqueue(row.id);
    }
  }

  /** Resolves when all currently queued work has finished (used by tests). */
  async function waitForIdle() {
    let snapshot;
    do {
      snapshot = [chains.cutout, chains.redraw];
      await Promise.all(snapshot);
    } while (snapshot[0] !== chains.cutout || snapshot[1] !== chains.redraw);
  }

  function stop() {
    stopped = true;
  }

  return { getJob, getJobRow, getResultPath, requestJob, resumePending, waitForIdle, stop, enqueue };
}
