import { JOB_STATUS, getJob, listJobsByStatus, updateJob } from '../domain/jobs.js';

/**
 * Runs queued jobs against the durable `jobs` table.
 *
 * The handler for a job type receives the job row and may return the ID of the
 * asset it produced. Failures are recorded on the job so the client can show a
 * readable message instead of a generic failure.
 */
export function createJobRunner({ db, queue }) {
  const handlers = new Map();

  function register(type, handler) {
    handlers.set(type, handler);
  }

  async function run(jobId) {
    const job = getJob(db, jobId);
    if (!job) return null;

    const handler = handlers.get(job.type);
    const now = new Date().toISOString();
    if (!handler) {
      updateJob(db, jobId, {
        status: JOB_STATUS.failed,
        error_code: 'unknown_job_type',
        error_message: `No handler is registered for job type "${job.type}"`,
        updated_at: now,
      });
      return null;
    }

    updateJob(db, jobId, { status: JOB_STATUS.running, attempts: job.attempts + 1, updated_at: now });
    try {
      const outputAssetId = await handler(job);
      updateJob(db, jobId, {
        status: JOB_STATUS.done,
        output_asset_id: outputAssetId ?? null,
        error_code: null,
        error_message: null,
        updated_at: new Date().toISOString(),
      });
      return outputAssetId ?? null;
    } catch (error) {
      updateJob(db, jobId, {
        status: JOB_STATUS.failed,
        error_code: error.code ?? 'job_failed',
        error_message: error.message,
        updated_at: new Date().toISOString(),
      });
      return null;
    }
  }

  function enqueue(jobId) {
    queue.enqueue(() => run(jobId));
  }

  /**
   * Re-queues jobs that were interrupted by a restart.
   *
   * A job that was "running" when the process stopped cannot be resumed, so it
   * is marked as queued again and executed from the start.
   */
  function recoverInterruptedJobs() {
    const interrupted = listJobsByStatus(db, JOB_STATUS.running);
    for (const job of interrupted) {
      updateJob(db, job.id, { status: JOB_STATUS.queued, updated_at: new Date().toISOString() });
      enqueue(job.id);
    }
    return interrupted.length;
  }

  return { register, enqueue, run, recoverInterruptedJobs };
}
