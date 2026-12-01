import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// Mirrors migrations/0003_credentials.sql, which is authoritative for constraints and indexes.
const id = () => uuid('id').primaryKey().defaultRandom();
const tenantId = () => uuid('tenant_id').notNull();
const time = (name: string) => timestamp(name, { withTimezone: true });

export const programs = pgTable('programs', {
  id: id(),
  tenantId: tenantId(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  passScore: integer('pass_score').notNull(),
  validityMonths: integer('validity_months'),
  timeLimitMin: integer('time_limit_min'),
  maxAttempts: integer('max_attempts').notNull().default(3),
  attemptWindowDays: integer('attempt_window_days').notNull().default(30),
  cooldownHours: integer('cooldown_hours').notNull().default(0),
  issuanceMode: text('issuance_mode').$type<'auto' | 'manual'>().notNull().default('auto'),
  questionsPerAttempt: integer('questions_per_attempt').notNull().default(10),
  status: text('status').$type<'draft' | 'published' | 'archived'>().notNull().default('draft'),
  version: integer('version').notNull().default(1),
});

export const modules = pgTable('modules', {
  id: id(),
  tenantId: tenantId(),
  programId: uuid('program_id').notNull(),
  title: text('title').notNull(),
  order: integer('order').notNull(),
  content: text('content').notNull().default(''),
});

export const enrollments = pgTable('enrollments', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull(),
  programId: uuid('program_id').notNull(),
  programVersion: integer('program_version').notNull(),
  status: text('status').$type<'active' | 'passed' | 'withdrawn'>().notNull().default('active'),
  progressJson: jsonb('progress_json')
    .$type<{ completedModuleIds?: string[] }>()
    .notNull()
    .default({}),
  enrolledAt: time('enrolled_at').notNull().defaultNow(),
  dueAt: time('due_at'),
});

export type IssuanceState = 'none' | 'awaiting_admin' | 'held_quota' | 'issued';

export const attempts = pgTable('attempts', {
  id: id(),
  tenantId: tenantId(),
  enrollmentId: uuid('enrollment_id').notNull(),
  kind: text('kind').$type<'standard' | 'recert'>().notNull().default('standard'),
  status: text('status')
    .$type<'in_progress' | 'pending_review' | 'finalized'>()
    .notNull()
    .default('in_progress'),
  questionsSnapshotJson: jsonb('questions_snapshot_json').$type<unknown[]>().notNull().default([]),
  answersJson: jsonb('answers_json').$type<Record<string, unknown>>().notNull().default({}),
  gradingJson: jsonb('grading_json').$type<Record<string, unknown>>(),
  reviewedBy: uuid('reviewed_by'),
  score: numeric('score', { precision: 5, scale: 2, mode: 'number' }),
  passed: boolean('passed'),
  issuanceState: text('issuance_state').$type<IssuanceState>().notNull().default('none'),
  startedAt: time('started_at').notNull().defaultNow(),
  deadlineAt: time('deadline_at'),
  submittedAt: time('submitted_at'),
});

export const credentials = pgTable('credentials', {
  id: id(),
  tenantId: tenantId(),
  publicId: text('public_id').notNull(),
  userId: uuid('user_id').notNull(),
  programId: uuid('program_id').notNull(),
  attemptId: uuid('attempt_id').notNull(),
  holderName: text('holder_name'),
  status: text('status').$type<'valid' | 'expired' | 'revoked'>().notNull().default('valid'),
  issuedAt: time('issued_at').notNull(),
  expiresAt: time('expires_at'),
  revokedAt: time('revoked_at'),
  revokeReason: text('revoke_reason'),
  fileKey: text('file_key'),
  fileHash: text('file_hash'),
  keyVersion: integer('key_version').notNull(),
  templateVersion: integer('template_version').notNull().default(1),
  previousCredentialId: uuid('previous_credential_id'),
});

export const verificationLogs = pgTable('verification_logs', {
  id: id(),
  tenantId: uuid('tenant_id'),
  credentialId: uuid('credential_id'),
  result: text('result').notNull(),
  ipHash: text('ip_hash'),
  userAgent: text('user_agent'),
  createdAt: time('created_at').notNull().defaultNow(),
});
