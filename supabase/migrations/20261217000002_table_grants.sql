-- =====================================================================
-- D-Garments System – Migration 6: table access for signed-in users
-- Fix (2026-12-17): this Supabase project does NOT automatically give the
-- API roles access to new tables, so every table call from the app and the
-- portal failed with 403 "permission denied" even after a good sign-in.
--
-- These grants only open the door to the tables. Row Level Security
-- (migration 2 and 5) still decides, row by row, what each person may
-- see or change. Signed-out users (anon) still get nothing.
-- service_role is used only inside the server function (never in apps).
-- Safe to run more than once.
-- =====================================================================

grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Tables added by later migrations get the same access automatically.
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
  grant all on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to authenticated, service_role;

-- Keep signed-out users out (in case anything above widened access).
revoke all on all tables in schema public from anon;
