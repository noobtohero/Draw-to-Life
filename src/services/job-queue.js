/**
 * In-process job queue with a fixed concurrency limit.
 *
 * The queue lives in the server process because the deployment target is a
 * single Plesk Node instance; the durable state stays in the `jobs` table so
 * interrupted work can be recovered after a restart.
 */
export function createJobQueue({ concurrency = 1 } = {}) {
  const pending = [];
  let active = 0;

  async function drain() {
    while (active < concurrency && pending.length > 0) {
      const task = pending.shift();
      active += 1;
      try {
        await task();
      } catch (error) {
        console.error('Queued job failed', error);
      } finally {
        active -= 1;
        void drain();
      }
    }
  }

  return {
    enqueue(task) {
      pending.push(task);
      void drain();
    },
    get size() {
      return pending.length + active;
    },
  };
}
