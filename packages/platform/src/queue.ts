import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';

export const MAX_ATTEMPTS = 3;
export const DEAD_LETTER_QUEUE = 'dead-letter';

/** Only references travel through Redis; the payload stays in the RLS-protected jobs row. */
export interface JobRef {
  jobId: string;
  tenantId: string;
}

const connect = (url: string) => new Redis(url, { maxRetriesPerRequest: null });

export function createQueues(redisUrl: string) {
  const connection = connect(redisUrl);
  connection.on('error', () => {}); // ioredis reconnects; callers see failed commands
  const queues = new Map<string, Queue<JobRef>>();
  const get = (name: string): Queue<JobRef> => {
    let queue = queues.get(name);
    if (!queue) {
      queue = new Queue<JobRef>(name, {
        connection,
        defaultJobOptions: {
          attempts: MAX_ATTEMPTS,
          backoff: { type: 'exponential', delay: 1_000, jitter: 0.5 },
          // Retained so that the idempotency key keeps rejecting late duplicates.
          removeOnComplete: { age: 3_600, count: 10_000 },
          removeOnFail: { age: 7 * 86_400 },
        },
      });
      queues.set(name, queue);
    }
    return queue;
  };
  return {
    get,
    /**
     * Adding a ref again is a no-op while BullMQ knows its ID. The exception is a job BullMQ gave
     * up on by itself, such as a stalled one: its row is unfinished, so it must run again.
     */
    async add(name: string, ref: JobRef): Promise<void> {
      const known = await get(name).getJob(ref.jobId);
      if (known && (await known.isFailed())) await known.remove();
      await get(name).add(name, ref, { jobId: ref.jobId });
    },
    async close(): Promise<void> {
      await Promise.all([...queues.values()].map((q) => q.close()));
      connection.disconnect();
    },
  };
}
export type Queues = ReturnType<typeof createQueues>;

export interface ConsumerOptions {
  concurrency?: number;
  backoffMs?: number;
  onDead?: (ref: JobRef, error: Error) => Promise<void>;
}

/** Runs `handler` for each job. After the last attempt the job is copied to the dead-letter queue. */
export function createConsumer(
  redisUrl: string,
  name: string,
  queues: Queues,
  handler: (ref: JobRef, attempt: number) => Promise<void>,
  options: ConsumerOptions = {},
): Worker<JobRef> {
  const connection = connect(redisUrl);
  connection.on('error', () => {});
  const worker = new Worker<JobRef>(
    name,
    async (job: Job<JobRef>) => handler(job.data, job.attemptsMade + 1),
    { connection, concurrency: options.concurrency ?? 4, maxStalledCount: MAX_ATTEMPTS },
  );
  worker.on('failed', (job, error) => {
    if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    void (async () => {
      await queues
        .get(DEAD_LETTER_QUEUE)
        .add(name, job.data, { jobId: job.data.jobId, attempts: 1 });
      await options.onDead?.(job.data, error);
    })().catch(() => {}); // the jobs row already records the failure
  });
  worker.on('error', () => {});
  worker.on('closed', () => connection.disconnect());
  return worker;
}
