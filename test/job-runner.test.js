import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrations } from '../src/db/migrate.js';
import { JOB_STATUS, createJob, getJob } from '../src/domain/jobs.js';
import { IN_MEMORY_DATABASE, openDatabase } from '../src/db/sqlite.js';
import { createJobQueue } from '../src/services/job-queue.js';
import { createJobRunner } from '../src/services/job-runner.js';

function createHarness() {
  const db = openDatabase(IN_MEMORY_DATABASE);
  applyMigrations(db);
  const queue = createJobQueue({ concurrency: 1 });
  const runner = createJobRunner({ db, queue });
  return { db, queue, runner };
}

test('a job runs its handler and stores the produced asset id', async () => {
  const { db, runner } = createHarness();
  db.prepare(
    `INSERT INTO assets (id, purpose, mime, byte_size, storage_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('asset-42', 'cutout', 'image/png', 10, 'assets/cutout/asset-42.png', 'now');
  runner.register('demo', async () => 'asset-42');

  const job = createJob(db, { id: 'job-1', type: 'demo', characterId: null, inputAssetId: null, now: 'now' });
  await runner.run(job.id);

  const finished = getJob(db, job.id);
  assert.equal(finished.status, JOB_STATUS.done);
  assert.equal(finished.output_asset_id, 'asset-42');
  assert.equal(finished.attempts, 1);

  db.close();
});

test('a failing job records a readable error', async () => {
  const { db, runner } = createHarness();
  runner.register('demo', async () => {
    const error = new Error('Something went wrong');
    error.code = 'demo_failed';
    throw error;
  });

  const job = createJob(db, { id: 'job-2', type: 'demo', characterId: null, inputAssetId: null, now: 'now' });
  await runner.run(job.id);

  const failed = getJob(db, job.id);
  assert.equal(failed.status, JOB_STATUS.failed);
  assert.equal(failed.error_code, 'demo_failed');
  assert.equal(failed.error_message, 'Something went wrong');

  db.close();
});

test('jobs without a handler fail instead of hanging', async () => {
  const { db, runner } = createHarness();
  const job = createJob(db, { id: 'job-3', type: 'unknown', characterId: null, inputAssetId: null, now: 'now' });
  await runner.run(job.id);

  const failed = getJob(db, job.id);
  assert.equal(failed.status, JOB_STATUS.failed);
  assert.equal(failed.error_code, 'unknown_job_type');

  db.close();
});

test('jobs interrupted by a restart are queued again', async () => {
  const { db, runner } = createHarness();
  let executed = 0;
  runner.register('demo', async () => {
    executed += 1;
    return null;
  });

  const job = createJob(db, { id: 'job-4', type: 'demo', characterId: null, inputAssetId: null, now: 'now' });
  db.prepare("UPDATE jobs SET status = 'running' WHERE id = ?").run(job.id);

  const recovered = runner.recoverInterruptedJobs();
  assert.equal(recovered, 1);

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(executed, 1);
  assert.equal(getJob(db, job.id).status, JOB_STATUS.done);

  db.close();
});
