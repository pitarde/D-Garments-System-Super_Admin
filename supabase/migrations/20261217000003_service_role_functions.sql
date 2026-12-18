-- Sprint 1 fix (2026-12-17, found in Ken's test S1-11 "Approve and register"):
-- the server function (role service_role) could not run our database
-- functions. Migration 20261217000001 took EXECUTE away from PUBLIC (to keep
-- admin_find_auth_user away from the apps) but never gave it to service_role,
-- and this Supabase project does not grant it automatically. Approving a
-- person whose Gmail already had a sign-in account (they tried "Sign in with
-- Google" before approval) therefore always failed.
--
-- service_role exists only on the server (the secret key is never in the app
-- or the portal), so it may run every function in public. New functions get
-- the same right automatically.

grant execute on all functions in schema public to service_role;

alter default privileges in schema public
  grant execute on functions to service_role;
