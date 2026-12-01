import {
  bigint,
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Role } from '@certiflow/shared';

// Mirrors migrations/0001_foundation.sql, which is authoritative for constraints and indexes.
const id = () => uuid('id').primaryKey().defaultRandom();
const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time('created_at').notNull().defaultNow();
const json = (name: string) => jsonb(name).$type<Record<string, unknown>>().notNull().default({});

export const tenants = pgTable('tenants', {
  id: id(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  plan: text('plan').$type<'free' | 'pro' | 'enterprise'>().notNull().default('free'),
  region: text('region').notNull(),
  status: text('status')
    .$type<'pending' | 'active' | 'suspended' | 'archived'>()
    .notNull()
    .default('pending'),
  brandingJson: json('branding_json'),
  quotasJson: json('quotas_json'),
  joinTokenHash: text('join_token_hash'),
  createdAt: createdAt(),
});

export const users = pgTable('users', {
  id: id(),
  tenantId: uuid('tenant_id'),
  email: text('email').notNull(),
  name: text('name').notNull(),
  passwordHash: text('password_hash'),
  role: text('role').$type<Role>().notNull(),
  status: text('status')
    .$type<'invited' | 'active' | 'deactivated' | 'deleted'>()
    .notNull()
    .default('invited'),
  emailVerifiedAt: time('email_verified_at'),
  totpSecret: text('totp_secret'),
  lastLogin: time('last_login'),
});

export const sessions = pgTable('sessions', {
  id: id(),
  tenantId: uuid('tenant_id'),
  userId: uuid('user_id').notNull(),
  familyId: uuid('family_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  device: text('device').notNull(),
  impersonatorId: uuid('impersonator_id'),
  expiresAt: time('expires_at').notNull(),
  revokedAt: time('revoked_at'),
});

export const accountTokens = pgTable('account_tokens', {
  id: id(),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  purpose: text('purpose').$type<'verify_email' | 'reset_password' | 'setup'>().notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: time('expires_at').notNull(),
  usedAt: time('used_at'),
});

export const invitations = pgTable('invitations', {
  id: id(),
  tenantId: uuid('tenant_id').notNull(),
  email: text('email').notNull(),
  role: text('role').$type<Exclude<Role, 'super_admin'>>().notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: time('expires_at').notNull(),
  acceptedAt: time('accepted_at'),
});

export const jobs = pgTable('jobs', {
  id: id(),
  tenantId: uuid('tenant_id').notNull(),
  type: text('type').notNull(),
  status: text('status')
    .$type<'queued' | 'running' | 'completed' | 'failed'>()
    .notNull()
    .default('queued'),
  payloadJson: json('payload_json'),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  createdAt: createdAt(),
  finishedAt: time('finished_at'),
});

export const notifications = pgTable('notifications', {
  id: id(),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  type: text('type').notNull(),
  payloadJson: json('payload_json'),
  readAt: time('read_at'),
  createdAt: createdAt(),
});

export const auditLogs = pgTable('audit_logs', {
  id: id(),
  tenantId: uuid('tenant_id'),
  actorId: uuid('actor_id'),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id'),
  metadataJson: json('metadata_json'),
  ipHash: text('ip_hash'),
  createdAt: createdAt(),
});

export const usageCounters = pgTable('usage_counters', {
  id: id(),
  tenantId: uuid('tenant_id').notNull(),
  metric: text('metric')
    .$type<'learners' | 'credentials' | 'storage_bytes' | 'ai_tokens'>()
    .notNull(),
  period: text('period').notNull(),
  used: bigint('used', { mode: 'number' }).notNull().default(0),
});

export const signingKeys = pgTable('signing_keys', {
  id: id(),
  version: integer('version').notNull(),
  state: text('state').$type<'active' | 'verify_only' | 'retired'>().notNull(),
});

export const featureFlags = pgTable('feature_flags', {
  id: id(),
  key: text('key').notNull(),
  enabled: boolean('enabled').notNull().default(false),
});
