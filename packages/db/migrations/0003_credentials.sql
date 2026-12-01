-- Programs, learning records, and credentials, per data-model.md.

create table programs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  title text not null,
  description text not null default '',
  pass_score integer not null check (pass_score between 0 and 100),
  validity_months integer check (validity_months > 0),
  time_limit_min integer check (time_limit_min > 0),
  max_attempts integer not null default 3 check (max_attempts > 0),
  attempt_window_days integer not null default 30 check (attempt_window_days > 0),
  cooldown_hours integer not null default 0 check (cooldown_hours >= 0),
  issuance_mode text not null default 'auto' check (issuance_mode in ('auto', 'manual')),
  questions_per_attempt integer not null default 10 check (questions_per_attempt > 0),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  version integer not null default 1 check (version > 0),
  unique (tenant_id, id)
);
create index programs_status on programs (tenant_id, status);

create table modules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  program_id uuid not null,
  title text not null,
  "order" integer not null check ("order" >= 0),
  content text not null default '',
  unique (tenant_id, id),
  unique (program_id, "order"),
  foreign key (tenant_id, program_id) references programs (tenant_id, id)
);
create index modules_program on modules (tenant_id, program_id);

-- progress_json: {"completedModuleIds": [uuid, ...]}
create table enrollments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  user_id uuid not null,
  program_id uuid not null,
  program_version integer not null,
  status text not null default 'active' check (status in ('active', 'passed', 'withdrawn')),
  progress_json jsonb not null default '{}',
  enrolled_at timestamptz not null default now(),
  due_at timestamptz,
  unique (tenant_id, id),
  unique (user_id, program_id, program_version),
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, program_id) references programs (tenant_id, id)
);
create index enrollments_program on enrollments (tenant_id, program_id);
create index enrollments_user on enrollments (tenant_id, user_id);

create table attempts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  enrollment_id uuid not null,
  kind text not null default 'standard' check (kind in ('standard', 'recert')),
  status text not null default 'in_progress'
    check (status in ('in_progress', 'pending_review', 'finalized')),
  questions_snapshot_json jsonb not null default '[]',
  answers_json jsonb not null default '{}',
  grading_json jsonb,
  reviewed_by uuid,
  score numeric(5, 2) check (score between 0 and 100),
  passed boolean,
  issuance_state text not null default 'none'
    check (issuance_state in ('none', 'awaiting_admin', 'held_quota', 'issued')),
  started_at timestamptz not null default now(),
  deadline_at timestamptz,
  submitted_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, enrollment_id) references enrollments (tenant_id, id),
  foreign key (tenant_id, reviewed_by) references users (tenant_id, id)
);
create index attempts_enrollment on attempts (tenant_id, enrollment_id);
create index attempts_issuance on attempts (tenant_id, issuance_state, submitted_at)
  where issuance_state in ('awaiting_admin', 'held_quota');

create table credentials (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id),
  public_id text not null unique check (public_id ~ '^CF-\d{4}(-[0-9A-HJKMNP-TV-Z]{4}){4}$'),
  user_id uuid not null,
  program_id uuid not null,
  attempt_id uuid not null,
  holder_name text,
  status text not null default 'valid' check (status in ('valid', 'expired', 'revoked')),
  issued_at timestamptz not null,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  file_key text,
  file_hash text,
  key_version integer not null references signing_keys (version),
  template_version integer not null default 1,
  previous_credential_id uuid,
  unique (tenant_id, id),
  check ((status = 'revoked') = (revoked_at is not null)),
  check ((file_key is null) = (file_hash is null)),
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, program_id) references programs (tenant_id, id),
  foreign key (tenant_id, attempt_id) references attempts (tenant_id, id),
  foreign key (tenant_id, previous_credential_id) references credentials (tenant_id, id)
);
-- R21: a correction may replace a credential, but an attempt never has two that are not revoked.
create unique index credentials_attempt on credentials (tenant_id, attempt_id)
  where status <> 'revoked';
create index credentials_user on credentials (tenant_id, user_id);
create index credentials_issued on credentials (tenant_id, issued_at desc, id desc);
create index credentials_expiry on credentials (tenant_id, expires_at) where status = 'valid';
create index credentials_no_file on credentials (tenant_id, id)
  where file_key is null and status <> 'revoked';

-- Revoked is terminal, whatever the application does.
create function credentials_revoked_is_terminal() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
  as $$ begin
    if old.status = 'revoked' and new.status <> 'revoked' then
      raise exception 'revoked is terminal';
    end if;
    return new;
  end $$;
create trigger credentials_terminal before update on credentials
  for each row execute function credentials_revoked_is_terminal();

create table verification_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants (id),
  credential_id uuid,
  result text not null check (result in ('valid', 'expired', 'revoked', 'invalid', 'not_found',
                                         'file_match', 'file_mismatch')),
  ip_hash text,
  user_agent text,
  created_at timestamptz not null default now()
);
create index verification_logs_time on verification_logs (tenant_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['programs', 'modules', 'enrollments', 'attempts', 'credentials',
                           'verification_logs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy %I on %I to app_user using (tenant_id = app_tenant_id())
       with check (tenant_id = app_tenant_id())', t || '_tenant', t);
  end loop;
end $$;
grant select, insert, update on programs, modules, enrollments, attempts, credentials to app_user;
grant delete on modules to app_user;
grant select on verification_logs to app_user;
