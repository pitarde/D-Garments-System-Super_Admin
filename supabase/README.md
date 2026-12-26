# Database (Supabase)

The database for **both** the Android app and this portal. Only these SQL files run on Supabase; the portal and app code never go there.

| File | What it does |
|---|---|
| `migrations/20261216000001_core_schema.sql` | Tables, types and constraints (data model in `03-System-Design.md`). |
| `migrations/20261216000002_security_rules.sql` | Row Level Security: who can see and change what (`05-Security-and-Data.md`). |
| `migrations/20261216000003_business_rules.sql` | Server-side rules: pricing at approval, employee limits, payroll lock, audit log. |
| `migrations/20261216000004_seed_catalog.sql` | Job roles and Uniform – Polo Straight with its 14 operations (no prices yet). |
| `migrations/20261217000001_accounts_and_signup.sql` | Sprint 1: sign-up requests, profile email/mobile/address/last use, usernames with spaces, one Super Admin, functions for the signed-out app (job roles, send request, request status) and for signed-in users (last use, edit own profile, account state); deactivated accounts lose all access. |
| `migrations/20261217000002_table_grants.sql` | Fix: gives signed-in users and the server function access to the tables (this project does not grant it automatically, which caused 403 errors). Row Level Security still limits each person to their own rows; signed-out users get nothing. |
| `migrations/20261217000003_service_role_functions.sql` | Fix (Ken's test S1-11): lets the server function (service_role) run our database functions, incl. the lookup that reuses a sign-in account made by an early "Sign in with Google". Applied 2026-12-17 through the Supabase connector. New functions get the right automatically. |
| `migrations/20261217000004_temporary_passwords.sql` | Temporary passwords (Ken, 2026-12-17): `profiles.must_change_password` mark (set by the server function for every new account; since 2026-12-24 no password is shown or emailed) and `password_changed()` so a person clears only their own mark after setting their own password. Applied 2026-12-17 through the Supabase connector. |
| `migrations/20261224000001_packing_is_fold.sql` | Ken 2026-12-24: the operation Packing is called Fold (same operation, price and job roles). Applied 2026-12-24 through the Supabase connector. |
| `migrations/20261224000002_role_locked_while_waiting.sql` | Ken 2026-12-24: role and job role can't change while the employee has a payment request waiting (`REQUEST_WAITING`). Applied 2026-12-24 through the Supabase connector. |
| `migrations/20261224000003_audit_fixes.sql` | Audit fixes, Ken 2026-12-24: unpaid work of deactivated people goes to Dina, two phones on one day, paid lines keep their price, details of deleted people leave the audit log, sign-up limit, smaller snapshots, indexes. |
| `migrations/20261224000004_portal_sign_in.sql` | Portal sign-in, Ken 2026-12-24: 5 wrong tries, the token hook, and the code of the authenticator app for the Super Admin. |
| `migrations/20261224000005_launch_rules_and_backup.sql` | For real use: Time in from 5:00 AM, no second Time in, `backup_data()` for the portal. |
| `migrations/20261226000001_delete_catalog_and_unpaid_copies.sql` | Ken 2026-12-26: delete styles and operations (recorded output stays), and a nightly copy of the unpaid output per employee. |
| `launch/wipe_test_data.sql` | LAUNCH DAY ONLY: deletes all accounts except the Super Admin and all their data. |
| `backup/restore.mjs` | Turns a downloaded backup into SQL for an empty project. |
| `functions/portal-login/index.ts` | Server function: the portal's password sign-in, counts wrong tries, locks for 15 minutes and emails Ken. Shares `_shared/mail.ts`. |
| `functions/admin-accounts/index.ts` | Server function (Super Admin only): approve a request, create an account, delete an account without history; sends the "account ready" email via Gmail (no password in it since 2026-12-24: first sign-in is with Google). Deploy: see `Sprint-1-Setup-Guide.md` in the docs folder. |
| `checks/sprint0_check.sql` | Read-only check; every row should say PASS. |

## Apply (Supabase SQL Editor – no install needed)
1. Open your project at supabase.com → **SQL Editor** → **New query**.
2. Open migration 1 in VS Code, copy all of it, paste it into the editor, click **Run**. It should say *Success. No rows returned*.
3. Do the same for migrations 2, 3 and 4, **in number order**, each in a new query.
4. Run `checks/sprint0_check.sql`: every row should say **PASS**.

Run each migration only once. If one fails, stop and send Claude the error message.

## Automatic rules test (before applying a new migration)
`tests/rules_test.mjs` runs every migration in a small in-memory Postgres (PGlite, free) that imitates Supabase sign-in, then checks the rules as an employee, the Admin and the Super Admin (prices, Pending entries, approval pricing, payroll lock, paid-once, audit log...).
```
cd supabase/tests
npm install
npm test
```
It must end with **ALL PASSED**. Add a test there for every new rule.

## Rules for changes
- Never edit a migration that has already been applied. Every change is a **new** file with a later number (for example `20261220000001_...sql`).
- Before launch the data is wiped and the migrations are run again on a clean database.
- Never put the database password or the `service_role` / secret key in the app, the portal or this repo.


**Rule (2026-12-17):** this project grants nothing automatically. When a migration revokes a function from `public`, grant it back to every role that needs it (the server function = `service_role`). The rules test runs the lookup as `service_role` and fails without migration 7.
