-- Tables shared by every story, per data-model.md. Grants and policies are in 0002_roles.sql.
-- Composite foreign keys include tenant_id so a row cannot reference another tenant's parent.

create table tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  name text not null,
  plan text not null default 'free' check (plan in ('free', 'pro', 'enterprise')),
  region text not null,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'suspended', 'archived')),
  branding_json jsonb not null default '{}',
  quotas_json jsonb not null default '{}',
  join_token_hash text,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants (id),
  email text not null check (email = lower(email)),
  name text not null,
  password_hash text,
  role text not null check (role in ('learner', 'instructor', 'tenant_admin', 'super_admin')),
  status text not null default 'invited'
    check (status in ('invited', 'active', 'deactivated', 'deleted')),
  email_verified_at timestamptz,
  totp_secret text,
  last_login timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, email),
  check ((tenant_id is null) = (role = 'super_admin'))
);
create unique index users_platform_email on users (email) where tenant_id is null;

create table sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants (id),
  user_id uuid not null references users (id),
  family_id uuid not null,
  token_hash text not null unique,
  device text not null,
  impersonator_id uuid references users (id),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  foreign key (tenant_id, user_id) references users (tenant_id, id)
);
create index sessions_family on sessions (tenant_id, family_id);
create index sessions_user on sessions (tenant_id, user_id);

create table account_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  user_id uuid not null,
  purpose text not null check (purpose in ('verify_email', 'reset_password', 'setup')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  foreign key (tenant_id, user_id) references users (tenant_id, id)
);
create index account_tokens_user on account_tokens (tenant_id, user_id);

create table invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  email text not null check (email = lower(email)),
  role text not null check (role in ('learner', 'instructor', 'tenant_admin')),
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz
);
create index invitations_email on invitations (tenant_id, email);

create table jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  type text not null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed')),
  payload_json jsonb not null default '{}',
  attempts integer not null default 0 check (attempts between 0 and 3),
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (tenant_id, id)
);
create index jobs_pending on jobs (tenant_id, created_at) where status in ('queued', 'running');

create table notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  user_id uuid not null,
  type text not null,
  payload_json jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, user_id) references users (tenant_id, id)
);
create index notifications_user on notifications (tenant_id, user_id, created_at desc);

-- actor_id has no foreign key: entries must outlive the accounts they describe.
create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants (id),
  actor_id uuid,
  action text not null,
  target_type text not null,
  target_id text,
  metadata_json jsonb not null default '{}',
  ip_hash text,
  created_at timestamptz not null default now()
);
create index audit_logs_time on audit_logs (tenant_id, created_at desc, id desc);

create table usage_counters (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  metric text not null
    check (metric in ('learners', 'credentials', 'storage_bytes', 'ai_tokens')),
  period text not null,
  used bigint not null default 0 check (used >= 0),
  unique (tenant_id, metric, period)
);

-- The secret for each version is in the environment, never here.
create table signing_keys (
  id uuid primary key default gen_random_uuid(),
  version integer not null unique check (version > 0),
  state text not null check (state in ('active', 'verify_only', 'retired'))
);
create unique index signing_keys_one_active on signing_keys (state) where state = 'active';

create table feature_flags (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  enabled boolean not null default false
);
