// Serial background build queue: spawns one short-lived Node process per
// experience so mind-ar's compile never blocks HTTP requests. Pending work is
// recovered from the store when the server starts.
import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  BUILD_TIMEOUT_MS,
  EXPERIENCE_STATUS,
  MAX_QUEUED_BUILDS,
  ROOT_DIR,
} from './config.js';
import {
  getExperience,
  isValidExperienceId,
  listExperiences,
  updateExperience,
} from './experience-store.js';

const BUILD_SCRIPT = path.join(ROOT_DIR, 'scripts', 'build-experience.mjs');
const OUTPUT_TAIL_LIMIT = 4000;
const GENERIC_PREPARE_ERROR = 'We could not prepare this drawing. Please try uploading it again.';
const TIMEOUT_ERROR = 'Preparing took too long. Please upload the drawing again.';

const queue = [];
const queuedIds = new Set();
let running = false;

export class BuildQueueFullError extends Error {
  constructor() {
    super('The preparation queue is full. Please try again in a few minutes.');
    this.name = 'BuildQueueFullError';
    this.statusCode = 503;
  }
}

function enqueueInternal(id, { front = false, enforceLimit = true } = {}) {
  if (!isValidExperienceId(id)) throw new Error('Invalid experience id');
  if (queuedIds.has(id)) return;
  if (enforceLimit && queue.length >= MAX_QUEUED_BUILDS) throw new BuildQueueFullError();
  if (front) queue.unshift(id);
  else queue.push(id);
  queuedIds.add(id);
  setImmediate(() => { void processQueue(); });
}

export function enqueueExperienceBuild(id) {
  enqueueInternal(id);
}

export function queueLength() {
  return queue.length + (running ? 1 : 0);
}

function appendTail(current, chunk) {
  const combined = current + chunk.toString('utf8');
  return combined.length > OUTPUT_TAIL_LIMIT ? combined.slice(-OUTPUT_TAIL_LIMIT) : combined;
}

function runBuildProcess(id) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BUILD_SCRIPT, id], {
      cwd: ROOT_DIR,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdoutTail = '';
    let stderrTail = '';
    let settled = false;
    let timedOut = false;

    child.stdout.on('data', (chunk) => { stdoutTail = appendTail(stdoutTail, chunk); });
    child.stderr.on('data', (chunk) => { stderrTail = appendTail(stderrTail, chunk); });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, BUILD_TIMEOUT_MS);

    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!error) {
        resolve();
        return;
      }
      error.stdoutTail = stdoutTail;
      error.stderrTail = stderrTail;
      reject(error);
    };

    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (timedOut) {
        const error = new Error('Build timed out');
        error.code = 'BUILD_TIMEOUT';
        finish(error);
      } else if (code === 0) {
        finish();
      } else {
        const error = new Error(`Build process exited with code ${code}`);
        error.exitCode = code;
        finish(error);
      }
    });
  });
}

async function markBuildFailure(id, error) {
  const timedOut = error?.code === 'BUILD_TIMEOUT';
  const record = await getExperience(id).catch(() => null);
  if (!record || record.status === EXPERIENCE_STATUS.ready || record.status === EXPERIENCE_STATUS.failed) {
    return;
  }
  await updateExperience(id, {
    status: EXPERIENCE_STATUS.failed,
    error: timedOut ? TIMEOUT_ERROR : GENERIC_PREPARE_ERROR,
    targetAspect: null,
  }).catch(() => {});
}

async function runOne(id) {
  try {
    await runBuildProcess(id);
    const record = await getExperience(id);
    if (!record || record.status !== EXPERIENCE_STATUS.ready) {
      await markBuildFailure(id, new Error('Build exited without ready status'));
    }
  } catch (error) {
    const detail = (error?.stderrTail || error?.stdoutTail || '').trim();
    console.error(`Experience build failed for ${id}: ${error?.message ?? error}`);
    if (detail) console.error(detail);
    await markBuildFailure(id, error);
  }
}

async function processQueue() {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const id = queue.shift();
      try {
        await runOne(id);
      } finally {
        queuedIds.delete(id);
      }
    }
  } finally {
    running = false;
    if (queue.length > 0) setImmediate(() => { void processQueue(); });
  }
}

// Re-queues experiences interrupted by a server restart. Called on startup
// only, never from tests or helper processes.
export async function recoverPendingExperiences() {
  const records = await listExperiences();
  const pending = records.filter((record) => (
    record.status === EXPERIENCE_STATUS.uploaded || record.status === EXPERIENCE_STATUS.preparing
  ));
  pending.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  // Preserve upload order (oldest first) and put recovery ahead of new work.
  // Recovery itself is not capped: new uploads stay blocked while it drains.
  for (const record of [...pending].reverse()) {
    enqueueInternal(record.id, { front: true, enforceLimit: false });
  }
}
