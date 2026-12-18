-- Sprint 1 change (Ken, 2026-12-17): passwords made by the Super Admin.
-- When the Super Admin approves or creates an account, or clicks "Generate
-- password", the server function sets a temporary password, emails it and
-- marks the account. The app then makes the person set their own password
-- before anything else; setting it clears the mark. Passwords themselves are
-- never stored in our tables (Supabase Auth keeps them, hashed).

alter table public.profiles
  add column must_change_password boolean not null default false;

-- The person clears their own mark after setting their own password.
-- Only their own row; nothing else changes.
create or replace function public.password_changed()
returns void
language sql security definer
set search_path = ''
as $$
  update public.profiles set must_change_password = false
  where id = auth.uid() and must_change_password
$$;

revoke execute on function public.password_changed() from public, anon;
grant execute on function public.password_changed() to authenticated, service_role;
