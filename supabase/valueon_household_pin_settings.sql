-- Run after valueon_household_admin.sql. Existing PINs are kept.
begin;

create table if not exists valueon_admin.household_pin_setup (
  project_id text primary key,
  code_hash bytea not null,
  expires_at timestamptz not null
);
alter table valueon_admin.household_pin_setup enable row level security;
revoke all on valueon_admin.household_pin_setup from public, anon, authenticated;

create or replace function valueon_admin.issue_household_setup_code(p_project_id text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  setup_code text;
begin
  if p_project_id is null or btrim(p_project_id) = '' then
    raise exception 'A project ID is required';
  end if;
  if exists (select 1 from valueon_admin.household_access where project_id = p_project_id) then
    raise exception 'An administrator PIN is already configured for this project';
  end if;
  setup_code := encode(extensions.gen_random_bytes(16), 'hex');
  insert into valueon_admin.household_pin_setup(project_id, code_hash, expires_at)
  values (p_project_id, sha256(convert_to(setup_code, 'UTF8')), clock_timestamp() + interval '15 minutes')
  on conflict (project_id) do update
    set code_hash = excluded.code_hash, expires_at = excluded.expires_at;
  return setup_code;
end;
$$;

create or replace function valueon_admin.pin_is_configured(p_project_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from valueon_admin.household_access where project_id = p_project_id);
$$;

create or replace function valueon_admin.update_pin(p_project_id text, p_current_pin text, p_setup_code text, p_new_pin text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  login_status text;
  setup_expires_at timestamptz;
begin
  if p_new_pin is null or p_new_pin !~ '^[0-9]{4}$' then return 'invalid_new_pin'; end if;

  if p_setup_code is null then
    if p_current_pin = p_new_pin then return 'unchanged'; end if;
    -- Reuse the login attempt counter and row lock, without returning an admin session.
    login_status := valueon_admin.login(p_project_id, p_current_pin)->>'status';
    if login_status is distinct from 'ok' then return coalesce(login_status, 'invalid'); end if;
    perform valueon_admin.set_household_pin(p_project_id, p_new_pin);
    return 'ok';
  end if;

  if valueon_admin.pin_is_configured(p_project_id) then return 'already_configured'; end if;
  if p_setup_code !~ '^[0-9a-f]{32}$' then return 'setup_code_invalid'; end if;
  select expires_at into setup_expires_at
    from valueon_admin.household_pin_setup
    where project_id = p_project_id and code_hash = sha256(convert_to(p_setup_code, 'UTF8'))
    for update;
  if not found or setup_expires_at <= clock_timestamp() then return 'setup_code_invalid'; end if;

  insert into valueon_admin.household_access(project_id, pin_hash)
  values (p_project_id, extensions.crypt(p_new_pin, extensions.gen_salt('bf', 10)))
  on conflict (project_id) do nothing;
  if not found then return 'already_configured'; end if;
  delete from valueon_admin.household_pin_setup where project_id = p_project_id;
  return 'ok';
end;
$$;

create or replace function public.valueon_household_admin_pin_configured(p_project_id text)
returns boolean
language sql
stable
set search_path = ''
as $$ select valueon_admin.pin_is_configured(p_project_id); $$;

create or replace function public.valueon_household_admin_update_pin(p_project_id text, p_current_pin text, p_setup_code text, p_new_pin text)
returns text
language sql
set search_path = ''
as $$ select valueon_admin.update_pin(p_project_id, p_current_pin, p_setup_code, p_new_pin); $$;

revoke execute on function valueon_admin.issue_household_setup_code(text),
  valueon_admin.pin_is_configured(text), valueon_admin.update_pin(text, text, text, text),
  public.valueon_household_admin_pin_configured(text),
  public.valueon_household_admin_update_pin(text, text, text, text) from public, anon, authenticated;

grant execute on function valueon_admin.pin_is_configured(text), valueon_admin.update_pin(text, text, text, text),
  public.valueon_household_admin_pin_configured(text),
  public.valueon_household_admin_update_pin(text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
