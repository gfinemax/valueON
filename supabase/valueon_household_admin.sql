-- Run after valueon_projects.sql. Configure the PIN privately as the database owner.
begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists valueon_admin;
revoke all on schema valueon_admin from public, anon, authenticated;
grant usage on schema valueon_admin to anon, authenticated;

create table if not exists valueon_admin.household_access (
  project_id text primary key,
  pin_hash text not null,
  failed_attempts integer not null default 0,
  attempt_window_started_at timestamptz,
  blocked_until timestamptz,
  token_hash bytea,
  token_expires_at timestamptz
);
alter table valueon_admin.household_access enable row level security;
revoke all on valueon_admin.household_access from public, anon, authenticated;

create or replace function valueon_admin.set_household_pin(p_project_id text, p_pin text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_project_id is null or btrim(p_project_id) = '' or p_pin is null or p_pin !~ '^[0-9]{4}$' then
    raise exception 'A project ID and a four-digit PIN are required';
  end if;
  insert into valueon_admin.household_access (project_id, pin_hash)
  values (p_project_id, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)))
  on conflict (project_id) do update
    set pin_hash = excluded.pin_hash, failed_attempts = 0, attempt_window_started_at = null,
        blocked_until = null, token_hash = null, token_expires_at = null;
end;
$$;

create or replace function valueon_admin.household_fingerprint(p_data jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  with residential as (
    select unit from jsonb_array_elements(coalesce(p_data->'unitTypes', '[]'::jsonb)) as t(unit)
    where unit->>'category' in ('APARTMENT', 'RENTAL')
  )
  select jsonb_build_array(
    p_data->'projectTarget'->'totalHouseholds',
    p_data->'householdScenarios',
    (select jsonb_agg(jsonb_build_array(unit->'id', unit->'category', unit->'totalUnits') order by unit->>'id') from residential),
    (select jsonb_agg(jsonb_build_array(a->'id', a->'unitTypeId', a->'tier', a->'count') order by a->>'id')
      from jsonb_array_elements(coalesce(p_data->'unitAllocations', '[]'::jsonb)) as x(a)
      where a->'count' <> '0'::jsonb and exists (select 1 from residential where unit->'id' = a->'unitTypeId'))
  );
$$;

create or replace function valueon_admin.guard_household_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      raise exception using errcode = '42501', message = 'Administrator verification required to initialize this project';
    end if;
    if new.id is distinct from old.id or valueon_admin.household_fingerprint(new.data) is distinct from valueon_admin.household_fingerprint(old.data) then
      raise exception using errcode = '42501', message = 'Administrator verification required to change household allocations';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists valueon_household_update_guard on public.valueon_projects;
create trigger valueon_household_update_guard before update on public.valueon_projects
for each row execute function valueon_admin.guard_household_update();
drop trigger if exists valueon_household_insert_guard on public.valueon_projects;
create trigger valueon_household_insert_guard after insert on public.valueon_projects
for each row execute function valueon_admin.guard_household_update();
revoke delete, truncate on public.valueon_projects from public, anon, authenticated;

create or replace function valueon_admin.login(p_project_id text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  access_row valueon_admin.household_access%rowtype;
  checked_at timestamptz;
  token text;
  expires_at timestamptz;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into access_row from valueon_admin.household_access where project_id = p_project_id for update;
  if not found then return jsonb_build_object('status', 'unconfigured'); end if;
  checked_at := clock_timestamp();
  if access_row.blocked_until > checked_at then
    return jsonb_build_object('status', 'locked', 'retry_at', access_row.blocked_until);
  end if;

  if access_row.attempt_window_started_at is null or access_row.attempt_window_started_at <= checked_at - interval '15 minutes' then
    access_row.failed_attempts := 0;
    access_row.attempt_window_started_at := checked_at;
  end if;

  if extensions.crypt(p_pin, access_row.pin_hash) is distinct from access_row.pin_hash then
    access_row.failed_attempts := access_row.failed_attempts + 1;
    update valueon_admin.household_access
      set failed_attempts = access_row.failed_attempts, attempt_window_started_at = access_row.attempt_window_started_at,
          blocked_until = case when access_row.failed_attempts >= 5 then checked_at + interval '15 minutes' end
      where project_id = p_project_id
      returning blocked_until into access_row.blocked_until;
    if access_row.blocked_until is not null then
      return jsonb_build_object('status', 'locked', 'retry_at', access_row.blocked_until);
    end if;
    return jsonb_build_object('status', 'invalid');
  end if;

  token := encode(extensions.gen_random_bytes(32), 'hex');
  expires_at := checked_at + interval '15 minutes';
  update valueon_admin.household_access
    set failed_attempts = 0, attempt_window_started_at = null, blocked_until = null,
        token_hash = sha256(convert_to(token, 'UTF8')), token_expires_at = expires_at
    where project_id = p_project_id;
  return jsonb_build_object('status', 'ok', 'token', token, 'expires_at', expires_at);
end;
$$;

create or replace function valueon_admin.save_project(p_project_id text, p_token text, p_previous jsonb, p_data jsonb, p_version integer, p_activate boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_data jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return 'expired'; end if;
  perform 1 from valueon_admin.household_access
    where project_id = p_project_id and token_expires_at > clock_timestamp()
      and token_hash = sha256(convert_to(p_token, 'UTF8'))
    for share;
  if not found then return 'expired'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or p_version is null or p_activate is null then return 'invalid'; end if;

  select data into current_data from public.valueon_projects where id = p_project_id for update;
  if not found then
    insert into public.valueon_projects(id, data, version) values (p_project_id, p_data, p_version)
      on conflict (id) do nothing;
    if not found then return 'conflict'; end if;
    return 'ok';
  end if;
  if valueon_admin.household_fingerprint(current_data) is distinct from valueon_admin.household_fingerprint(p_previous) then
    return 'conflict';
  end if;

  -- Keep concurrent edits to top-level fields outside household setup.
  update public.valueon_projects
    set data = (current_data - 'householdScenarios')
      || case when p_activate then jsonb_build_object(
        'projectTarget', coalesce(current_data->'projectTarget', '{}'::jsonb)
          || jsonb_build_object('totalHouseholds', p_data->'projectTarget'->'totalHouseholds'),
        'unitTypes', p_data->'unitTypes',
        'unitAllocations', p_data->'unitAllocations'
      ) else '{}'::jsonb end
      || case when p_data ? 'householdScenarios' then jsonb_build_object('householdScenarios', p_data->'householdScenarios') else '{}'::jsonb end,
        version = p_version
    where id = p_project_id;
  return 'ok';
end;
$$;

create or replace function public.valueon_household_admin_login(p_project_id text, p_pin text)
returns jsonb
language sql
set search_path = ''
as $$ select valueon_admin.login(p_project_id, p_pin); $$;

create or replace function public.valueon_household_admin_save(p_project_id text, p_token text, p_previous jsonb, p_data jsonb, p_version integer, p_activate boolean)
returns text
language sql
set search_path = ''
as $$ select valueon_admin.save_project(p_project_id, p_token, p_previous, p_data, p_version, p_activate); $$;

revoke execute on all functions in schema valueon_admin from public, anon, authenticated;
revoke execute on function public.valueon_household_admin_login(text, text),
  public.valueon_household_admin_save(text, text, jsonb, jsonb, integer, boolean) from public, anon, authenticated;
grant execute on function valueon_admin.household_fingerprint(jsonb), valueon_admin.login(text, text),
  valueon_admin.save_project(text, text, jsonb, jsonb, integer, boolean),
  public.valueon_household_admin_login(text, text),
  public.valueon_household_admin_save(text, text, jsonb, jsonb, integer, boolean) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
