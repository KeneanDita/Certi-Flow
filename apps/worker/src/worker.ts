import type { AppDb } from '@certiflow/db';
import { JOB_TYPES, type JobType } from '@certiflow/domain';
import {
  createConsumer,
  createQueues,
  type EmailTransport,
  type Logger,
} from '@certiflow/platform';
import {
  createCertificateProcessor,
  type CertificateDeps,
} from './processors/certificate.processor.js';
import { createReissueProcessor } from './processors/reissue.processor.js';
import { createNotifyProcessor } from './processors/notify.processor.js';
import { runJob, type JobHandler } from './run-job.js';
import { reconcileCertificates } from './schedules/certificate-outbox.js';
import { every, forEachTenant, type Sweep } from './schedules/every.js';
import { expireAndRemind } from './schedules/expiry.js';
import { issueHeld } from './schedules/held-issuance.js';
import { startOutbox } from './schedules/outbox.js';

export interface WorkerDeps extends CertificateDeps {
  db: AppDb;
  redisUrl: string;
  email: EmailTransport;
  log: Logger;
  outboxIntervalMs?: number;
}

/** Starts every consumer and schedule. The returned function drains them. */
export function startWorker(deps: WorkerDeps): () => Promise<void> {
  const queues = createQueues(deps.redisUrl);
  const processors: Record<JobType, JobHandler> = {
    notify: createNotifyProcessor(deps.email),
    certificate: createCertificateProcessor(deps),
    reissue: createReissueProcessor(),
  };
  const consumers = JOB_TYPES.map((type) =>
    createConsumer(
      deps.redisUrl,
      type,
      queues,
      (ref) => runJob({ db: deps.db }, ref, processors[type]),
      {
        onDead: async (ref, error) =>
          deps.log.error(
            { err: error, jobId: ref.jobId, tenantId: ref.tenantId, type },
            'dead job',
          ),
      },
    ),
  );
  const minute = 60_000;
  const schedules: [string, number, Sweep][] = [
    ['held-issuance', 5 * minute, issueHeld],
    ['certificate-outbox', 5 * minute, reconcileCertificates],
    ['expiry', 24 * 60 * minute, expireAndRemind],
  ];
  const stopSchedules = schedules.map(([name, interval, sweep]) =>
    every(interval, deps.log, name, () =>
      forEachTenant(deps.db, deps.log, name, (tenantId) => sweep(deps, tenantId)),
    ),
  );
  const stopOutbox = startOutbox({ db: deps.db, queues }, deps.log, deps.outboxIntervalMs);
  return async () => {
    await Promise.all([stopOutbox(), ...stopSchedules.map((stop) => stop())]);
    await Promise.all(consumers.map((c) => c.close())); // waits for running jobs
    await queues.close();
  };
}
