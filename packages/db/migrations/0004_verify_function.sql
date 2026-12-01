-- The only thing verifier_user can do (R4, R20). It decides and logs the result, and returns
-- public fields only, so the API never holds a record it must not show.

grant select (id, branding_json) on tenants to certiflow_definer;
grant select (id, title) on programs to certiflow_definer;
grant select (id, tenant_id, public_id, program_id, holder_name, status, issued_at, expires_at,
              file_hash, key_version) on credentials to certiflow_definer;
grant select on signing_keys to certiflow_definer;
grant insert on verification_logs to certiflow_definer;
create policy programs_definer on programs for select to certiflow_definer using (true);
create policy credentials_definer on credentials for select to certiflow_definer using (true);
create policy verification_logs_definer on verification_logs for insert to certiflow_definer
  with check (true);

-- p_matching: key versions for which the caller's signature is correct. It must contain the
-- credential's own version. p_known: versions whose secrets the caller has loaded; if the
-- credential's is missing the caller cannot decide, so this raises instead of answering.
-- p_unsigned: lookup by typed ID, which the caller must label as such.
create function verify_credential(
    p_public_id text, p_known integer[], p_matching integer[], p_unsigned boolean,
    p_file_hash text, p_ip_hash text, p_user_agent text)
  returns jsonb
  language plpgsql volatile security definer set search_path = pg_catalog, pg_temp
  as $$
declare
  r record;
  v_found boolean;
  v_result text;
  v_matches boolean;
begin
  select c.id, c.tenant_id, c.public_id, c.holder_name, c.status, c.issued_at, c.expires_at,
         c.file_hash, c.key_version, k.state as key_state, p.title,
         t.name as tenant_name, t.branding_json as branding
    into r
    from public.credentials c
    join public.programs p on p.id = c.program_id
    join public.tenants t on t.id = c.tenant_id
    join public.signing_keys k on k.version = c.key_version
    where c.public_id = p_public_id;
  v_found := found;

  if not v_found then
    v_result := 'not_found';
  elsif not p_unsigned and r.key_state = 'retired' then
    v_result := 'invalid';
  elsif not p_unsigned and not (r.key_version = any (p_known)) then
    raise exception 'signing key % is not loaded', r.key_version;
  elsif not p_unsigned and not (r.key_version = any (p_matching)) then
    v_result := 'invalid';
  elsif r.status = 'revoked' then
    v_result := 'revoked';
  elsif r.status = 'expired' or r.expires_at <= now() then
    v_result := 'expired';
  else
    v_result := 'valid';
  end if;

  if p_file_hash is not null and v_result in ('valid', 'expired', 'revoked') then
    v_matches := coalesce(r.file_hash = p_file_hash, false);
  end if;

  insert into public.verification_logs (tenant_id, credential_id, result, ip_hash, user_agent)
    values (case when v_found then r.tenant_id end, case when v_found then r.id end,
            case v_matches when true then 'file_match' when false then 'file_mismatch'
                           else v_result end,
            p_ip_hash, left(p_user_agent, 200));

  if v_result in ('invalid', 'not_found') then
    return jsonb_build_object('status', v_result);
  end if;
  return jsonb_build_object(
    'status', v_result,
    'publicId', r.public_id,
    'holderName', case when r.branding ->> 'namePolicy' = 'masked'
                       then regexp_replace(r.holder_name, '(\S)\S*', '\1•••', 'g')
                       else r.holder_name end,
    'program', r.title,
    'issuer', coalesce(nullif(r.branding ->> 'issuerName', ''), r.tenant_name),
    'issuedAt', r.issued_at,
    'expiresAt', r.expires_at,
    'fileMatches', v_matches);
end $$;

alter function verify_credential(text, integer[], integer[], boolean, text, text, text)
  owner to certiflow_definer;
revoke all on function verify_credential(text, integer[], integer[], boolean, text, text, text)
  from public;
grant execute on function verify_credential(text, integer[], integer[], boolean, text, text, text)
  to verifier_user;
