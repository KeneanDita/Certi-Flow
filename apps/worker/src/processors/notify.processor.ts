import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { notifications, users } from '@certiflow/db';
import type { EmailTransport } from '@certiflow/platform';
import type { JobHandler } from '../run-job.js';

/** Every FR-037 event. */
export const NOTIFICATION_TYPES = [
  'invitation',
  'enrollment',
  'assessment_result',
  'credential_issued',
  'credential_expiring',
  'credential_revoked',
  'batch_completed',
  'report_ready',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** An invitee has no account yet, so invitations may name an address and are then email-only. */
export const notifyPayloadSchema = z.object({
  event: z.enum(NOTIFICATION_TYPES),
  recipient: z.union([z.object({ userId: z.uuid() }), z.object({ email: z.email() })]),
  data: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
});
export type NotifyPayload = z.input<typeof notifyPayloadSchema>;

type Data = Record<string, string | number>;
const templates: Record<NotificationType, (d: Data) => { subject: string; text: string }> = {
  invitation: (d) => ({
    subject: `You are invited to ${d.tenantName ?? 'CertiFlow'}`,
    text: `Accept your invitation within 7 days: ${d.link ?? ''}`,
  }),
  enrollment: (d) => ({
    subject: `You are enrolled in ${d.programTitle ?? 'a program'}`,
    text: 'Sign in to start.',
  }),
  assessment_result: (d) => ({
    subject: `Your result for ${d.programTitle ?? 'your assessment'}`,
    text: 'Your result is ready. Sign in to see it.',
  }),
  credential_issued: (d) => ({
    subject: `Your credential for ${d.programTitle ?? 'your program'}`,
    text: 'Your credential was issued. Sign in to download it.',
  }),
  credential_expiring: (d) => ({
    subject: `Your credential expires in ${d.days ?? 'a few'} days`,
    text: `Your credential for ${d.programTitle ?? 'your program'} expires soon. Sign in to renew it.`,
  }),
  // The reason is private to the tenant (FR-023) and is never included.
  credential_revoked: (d) => ({
    subject: `Your credential for ${d.programTitle ?? 'your program'} was revoked`,
    text: 'Contact your organization with any questions.',
  }),
  batch_completed: () => ({
    subject: 'Your batch is finished',
    text: 'Sign in to see the results.',
  }),
  report_ready: () => ({ subject: 'Your report is ready', text: 'Sign in to download it.' }),
};

/**
 * One in-app notification and one email per job. The notification takes the job's ID, so a retry
 * cannot add a second; the email keeps one Message-ID across retries.
 */
export function createNotifyProcessor(email: EmailTransport): JobHandler {
  return async (job) => {
    const payload = notifyPayloadSchema.parse(job.payload);
    const { recipient, event, data } = payload;
    const message = templates[event](data);

    let address: string;
    if ('userId' in recipient) {
      const found = await job.withTenant(async (tx) => {
        const [user] = await tx
          .select({ email: users.email, status: users.status })
          .from(users)
          .where(eq(users.id, recipient.userId));
        if (!user || (user.status !== 'active' && user.status !== 'invited')) return null;
        await tx
          .insert(notifications)
          .values({
            id: job.jobId,
            tenantId: job.tenantId,
            userId: recipient.userId,
            type: event,
            payloadJson: data,
          })
          .onConflictDoNothing();
        return user.email;
      });
      if (!found) return; // deactivated or erased since the event
      address = found;
    } else {
      address = recipient.email;
    }
    await email.send({ id: job.jobId, to: address, ...message });
  };
}
