# Database (Supabase)

The database for **both** the Android app and this portal. Only these SQL files run on Supabase; the Flutter code never goes there.

| File | What it does |
|---|---|
| `migrations/20261216000001_core_schema.sql` | Tables, types and constraints (data model in `03-System-Design.md`). |
| `migrations/20261216000002_security_rules.sql` | Row Level Security: who can see and change what (`05-Security-and-Data.md`). |
| `migrations/20261216000003_business_rules.sql` | Server-side rules: pricing at approval, employee limits, payroll lock, audit log. |
| `migrations/20261216000004_seed_catalog.sql` | Job roles and Uniform – Polo Straight with its 14 operations (no prices yet). |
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
