-- Restricted roles (research.md R4, R20). Passwords are set by the migration runner.
-- No role here has BYPASSRLS. certiflow_definer cannot log in and owns the cross-tenant
-- functions; its own policies name exactly the tables those functions may read.

do $$
declare r text;
begin
  foreach r in array array['app_user', 'platform_user', 'verifier_user', 'certiflow_definer'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I', r);
    end if;
    execute format(
      'alter role %I nosuperuser nobypassrls nocreatedb nocreaterole noinherit', r);
  end loop;
end $$;
alter role app_user login;
alter role platform_user login;
alter role verifier_user login;
alter role certiflow_definer nologin;

revoke all on schema public from public;
revoke all on all tables in schema public from public;
grant usage on schema public to app_user, platform_user, verifier_user, certiflow_definer;
alter default privileges revoke execute on functions from public;

-- The tenant of the current transaction, or null. Unset and empty both mean "no tenant".
create function app_tenant_id() returns uuid
  language sql stable set search_path = pg_catalog, pg_temp
  as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;
grant execute on function app_tenant_id() to app_user, platform_user, certiflow_definer;

do $$
declare t text;
begin
  foreach t in array array['users', 'sessions', 'account_tokens', 'invitations', 'jobs',
                           'notifications', 'audit_logs', 'usage_counters'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy %I on %I to app_user using (tenant_id = app_tenant_id())
       with check (tenant_id = app_tenant_id())', t || '_tenant', t);
  end loop;
end $$;

grant select, insert, update on
  users, sessions, account_tokens, invitations, jobs, notifications, usage_counters to app_user;
grant select, insert on audit_logs to app_user;

-- tenants has no tenant_id; its own id is the boundary.
alter table tenants enable row level security;
alter table tenants force row level security;
create policy tenants_own on tenants for select to app_user using (id = app_tenant_id());
create policy tenants_platform on tenants to platform_user using (true) with check (true);
grant select on tenants to app_user;
grant select, insert, update on tenants to platform_user;

-- platform_user: null-tenant accounts and sessions, and insert-only audit.
create policy users_platform on users to platform_user
  using (tenant_id is null) with check (tenant_id is null);
create policy sessions_platform on sessions to platform_user
  using (tenant_id is null) with check (tenant_id is null);
create policy audit_logs_platform on audit_logs for insert to platform_user
  with check (tenant_id is null);
grant select, update on users to platform_user;
grant select, insert, update on sessions to platform_user;
grant insert on audit_logs to platform_user;

grant select on signing_keys, feature_flags to app_user, platform_user;
grant insert, update on signing_keys, feature_flags to platform_user;

-- Cross-tenant functions.
create policy tenants_definer on tenants for select to certiflow_definer using (true);
create policy audit_logs_definer on audit_logs for select to certiflow_definer using (true);
grant select (id, slug, name, status) on tenants to certiflow_definer;
grant select on audit_logs to certiflow_definer;

-- Sign-in: resolve a slug before any tenant context exists.
create function resolve_tenant(p_slug text)
  returns table (id uuid, slug text, name text, status text)
  language sql stable security definer set search_path = pg_catalog, pg_temp
  as $$ select t.id, t.slug, t.name, t.status from public.tenants t where t.slug = p_slug $$;

-- Workers: list tenants, then use withTenant() for each.
create function list_tenant_ids() returns setof uuid
  language sql stable security definer set search_path = pg_catalog, pg_temp
  as $$ select t.id from public.tenants t where t.status <> 'pending' order by t.id $$;

-- Super-admin: search every tenant's audit entries, newest first.
create function search_audit_logs(
    p_tenant_id uuid default null, p_actor_id uuid default null, p_action text default null,
    p_target_id text default null, p_from timestamptz default null, p_to timestamptz default null,
    p_before timestamptz default null, p_before_id uuid default null, p_limit integer default 25)
  returns setof public.audit_logs
  language sql stable security definer set search_path = pg_catalog, pg_temp
  as $$
    select a.* from public.audit_logs a
    where (p_tenant_id is null or a.tenant_id = p_tenant_id)
      and (p_actor_id is null or a.actor_id = p_actor_id)
      and (p_action is null or a.action = p_action)
      and (p_target_id is null or a.target_id = p_target_id)
      and (p_from is null or a.created_at >= p_from)
      and (p_to is null or a.created_at < p_to)
      and (p_before is null or (a.created_at, a.id) < (p_before, p_before_id))
    order by a.created_at desc, a.id desc
    limit least(greatest(p_limit, 1), 101)
  $$;

alter function resolve_tenant(text) owner to certiflow_definer;
alter function list_tenant_ids() owner to certiflow_definer;
alter function search_audit_logs(uuid, uuid, text, text, timestamptz, timestamptz, timestamptz,
  uuid, integer) owner to certiflow_definer;
revoke all on function resolve_tenant(text), list_tenant_ids(), search_audit_logs(uuid, uuid,
  text, text, timestamptz, timestamptz, timestamptz, uuid, integer) from public;
grant execute on function resolve_tenant(text), list_tenant_ids() to app_user;
grant execute on function search_audit_logs(uuid, uuid, text, text, timestamptz, timestamptz,
  timestamptz, uuid, integer) to platform_user;

-- Append-only, for every role. 0013_retention.sql will add the one permitted exception.
create function audit_logs_append_only() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
  as $$ begin raise exception 'audit_logs is append-only'; end $$;
create trigger audit_logs_no_change before update or delete on audit_logs
  for each row execute function audit_logs_append_only();
create trigger audit_logs_no_truncate before truncate on audit_logs
  for each statement execute function audit_logs_append_only();
