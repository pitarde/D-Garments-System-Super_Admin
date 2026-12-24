-- Portal sign-in protection (Ken, 2026-12-24):
--   * 5 wrong passwords -> locked for 15 minutes, and Ken gets an email
--     (server function portal-login);
--   * a 6-digit code from an authenticator app after the password. The
--     database itself gives the Super Admin nothing without it.

-- ---------- 1. Wrong tries -------------------------------------------------------------
-- Counted for every email typed, so the portal never tells which one is Ken's.
create table if not exists public.portal_attempts (
  email_key    text primary key,     -- a fingerprint, not the email
  fails        integer not null default 0,
  last_at      timestamptz not null default now(),
  locked_until timestamptz
);
-- One-time permission for a password sign-in that came through portal-login.
create table if not exists public.portal_tickets (
  user_id    uuid primary key,
  expires_at timestamptz not null
);
alter table public.portal_attempts enable row level security; -- no policies: functions only
alter table public.portal_tickets enable row level security;
revoke all on public.portal_attempts, public.portal_tickets from anon, authenticated;

-- Before the password is checked. The try is counted first, so many tries at
-- the same moment can't get past the limit. Returns when the lock ends, or null.
create or replace function public.portal_try(p_email text)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := md5(lower(btrim(p_email)));
  v_row public.portal_attempts;
begin
  delete from public.portal_attempts where last_at < now() - interval '1 day';
  insert into public.portal_attempts (email_key) values (v_key) on conflict do nothing;
  select * into v_row from public.portal_attempts where email_key = v_key for update;
  if v_row.locked_until > now() then return v_row.locked_until; end if;
  if v_row.locked_until is not null then v_row.fails := 0; end if;   -- the lock is over
  if v_row.fails >= 5 then return now() + interval '15 minutes'; end if;
  update public.portal_attempts set fails = v_row.fails + 1, last_at = now(), locked_until = null
   where email_key = v_key;
  insert into public.portal_tickets (user_id, expires_at)
  select p.id, now() + interval '1 minute' from public.profiles p
   where p.email = lower(btrim(p_email)) and p.role = 'super_admin' and p.is_active
  on conflict (user_id) do update set expires_at = excluded.expires_at;
  return null;
end;
$$;

-- After the check: 'ok', 'wrong' or 'unknown' (the check itself failed: not
-- counted). Returns the tries left, the end of the lock, and whether to email.
create or replace function public.portal_result(p_email text, p_result text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := md5(lower(btrim(p_email)));
  v_row public.portal_attempts;
  v_boss boolean;
begin
  if p_result = 'ok' then
    delete from public.portal_attempts where email_key = v_key;
    return '{}'::jsonb;
  end if;
  delete from public.portal_tickets t using public.profiles p
   where p.id = t.user_id and p.email = lower(btrim(p_email));
  if p_result <> 'wrong' then
    update public.portal_attempts set fails = greatest(fails - 1, 0) where email_key = v_key;
    return '{}'::jsonb;
  end if;
  select * into v_row from public.portal_attempts where email_key = v_key for update;
  if v_row.fails >= 5 and v_row.locked_until is null then
    update public.portal_attempts set locked_until = now() + interval '15 minutes'
     where email_key = v_key returning * into v_row;
    select exists (select 1 from public.profiles
                    where email = lower(btrim(p_email)) and role = 'super_admin') into v_boss;
  end if;
  return jsonb_build_object('left', greatest(5 - v_row.fails, 0), 'locked_until', v_row.locked_until,
                            'notify', coalesce(v_boss, false));
end;
$$;

-- Supabase calls this before it gives anyone a sign-in token (Authentication >
-- Hooks > Custom Access Token). The Super Admin's password works only through
-- portal-login, so nobody can go around the 5 tries. Everyone else: unchanged.
create or replace function public.access_token_hook(event jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if event ->> 'authentication_method' = 'password'
     and exists (select 1 from public.profiles
                  where id = (event ->> 'user_id')::uuid and role = 'super_admin') then
    delete from public.portal_tickets where user_id = (event ->> 'user_id')::uuid and expires_at > now();
    if not found then
      return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Use the portal to sign in.'));
    end if;
  end if;
  return event;
end;
$$;

revoke execute on function public.portal_try(text), public.portal_result(text, text),
  public.access_token_hook(jsonb) from public, anon, authenticated;
grant execute on function public.portal_try(text), public.portal_result(text, text) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function public.access_token_hook(jsonb) to supabase_auth_admin;
  end if;
end;
$$;

-- ---------- 2. The code from the authenticator app ---------------------------------------
-- aal2 = signed in with the password AND the code.
create or replace function public.has_code()
returns boolean language sql stable set search_path = ''
as $$ select coalesce(auth.jwt() ->> 'aal', '') = 'aal2' $$;
revoke execute on function public.has_code() from public, anon, authenticated;

-- Every access rule asks app_role(), so without the code the Super Admin is
-- nobody: no tables, no functions.
create or replace function public.app_role()
returns public.user_role language sql stable security definer set search_path = ''
as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.is_active and (p.role <> 'super_admin' or public.has_code())
$$;

create or replace function public.my_account_state()
returns table (state text, role public.user_role)
language sql stable security definer set search_path = ''
as $$
  select case when p.id is null then 'not_registered'
              when not p.is_active then 'inactive'
              when p.role = 'super_admin' and not public.has_code() then 'needs_code'
              else 'active' end,
         case when p.is_active then p.role end
  from (select auth.uid() as uid) me
  left join public.profiles p on p.id = me.uid
$$;
