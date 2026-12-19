// Serial background queue for the optional AI idle animation worker. Spawns
// a short-lived child process per experience so OpenRouter requests and GIF
// decoding never block HTTP requests. Interrupted jobs are failed on startup
// rather than retried automatically to avoid duplicate paid generations.
import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  ANIMATION_JOB_TIMEOUT_MS,
  ANIMATION_STATUS,
  MAX_QUEUED_ANIMATIONS,
  ROOT_DIR,
} from './config.js';
import {
  getExperience,
  isValidExperienceId,
  listExperiences,
  updateExperience,
} from './experience-store.js';

const ANIMATE_SCRIPT = path.join(ROOT_DIR, 'scripts', 'animate-experience.mjs');
const OUTPUT_TAIL_LIMIT = 4000;
const GENERIC_ERROR = 'Could not create AI animation. Please try again.';
const TIMEOUT_ERROR = 'AI animation took too long. Please try again.';
const INTERRUPTED_ERROR = 'AI animation was interrupted. Please try again.';

const queue = [];
const queuedIds = new Set();
let running = false;

export class AnimationQueueFullError extends Error {
  constructor() {
    super('The AI animation queue is full. Please try again in a few minutes.');
    this.name = 'AnimationQueueFullError';
    this.statusCode = 503;
  }
}

function appendTail(current, chunk) {
  const combined = current + chunk.toString('utf8');
  return combined.length > OUTPUT_TAIL_LIMIT ? combined.slice(-OUTPUT_TAIL_LIMIT) : combined;
}

function runAnimationProcess(id) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ANIMATE_SCRIPT, id], {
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
    }, ANIMATION_JOB_TIMEOUT_MS);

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
        const error = new Error('Animation build timed out');
        error.code = 'ANIMATION_TIMEOUT';
        finish(error);
      } else if (code === 0) {
        finish();
      } else {
        const error = new Error(`Animation process exited with code ${code}`);
        error.exitCode = code;
        finish(error);
      }
    });
  });
}

async function markAnimationFailure(id, error) {
  const timedOut = error?.code === 'ANIMATION_TIMEOUT';
  const record = await getExperience(id).catch(() => null);
  if (!record) return;
  const status = record.animationStatus ?? ANIMATION_STATUS.idle;
  // The worker records specific failures itself; don't overwrite them.
  if (status !== ANIMATION_STATUS.queued && status !== ANIMATION_STATUS.generating) return;
  await updateExperience(id, {
    animationStatus: ANIMATION_STATUS.failed,
    animationError: timedOut ? TIMEOUT_ERROR : GENERIC_ERROR,
  }).catch(() => {});
}

async function runOne(id) {
  try {
    await runAnimationProcess(id);
    const record = await getExperience(id);
    if (record && (record.animationStatus === ANIMATION_STATUS.queued
      || record.animationStatus === ANIMATION_STATUS.generating)) {
      await markAnimationFailure(id, new Error('Animation exited without ready status'));
    }
  } catch (error) {
    const detail = (error?.stderrTail || error?.stdoutTail || '').trim();
    console.error(`AI animation failed for ${id}: ${error?.message ?? error}`);
    if (detail) console.error(detail);
    await markAnimationFailure(id, error);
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

export function enqueueExperienceAnimation(id) {
  if (!isValidExperienceId(id)) throw new Error('Invalid experience id');
  if (queuedIds.has(id)) return;
  if (queue.length >= MAX_QUEUED_ANIMATIONS) throw new AnimationQueueFullError();
  queue.push(id);
  queuedIds.add(id);
  setImmediate(() => { void processQueue(); });
}

export function animationQueueLength() {
  return queue.length + (running ? 1 : 0);
}

export async function failInterruptedAnimations() {
  const records = await listExperiences();
  for (const record of records) {
    if (record.animationStatus === ANIMATION_STATUS.queued
      || record.animationStatus === ANIMATION_STATUS.generating) {
      await updateExperience(record.id, {
        animationStatus: ANIMATION_STATUS.failed,
        animationError: INTERRUPTED_ERROR,
      }).catch(() => {});
    }
  }
}
