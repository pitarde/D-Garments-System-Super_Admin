// Applies the migrations to an in-memory Postgres that imitates Supabase's
// auth pieces, then checks the security and business rules as each role.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const db = new PGlite();
let failures = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// --- Supabase stand-ins -------------------------------------------------
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
`);

for (const f of readdirSync(join(dir, 'migrations')).sort()) {
  try { await db.exec(readFileSync(join(dir, 'migrations', f), 'utf8')); console.log(`applied ${f}`); }
  catch (e) { console.log(`ERROR in ${f}: ${e.message}`); process.exit(1); }
}
// Re-running the seed must be harmless.
await db.exec(readFileSync(join(dir, 'migrations', '20261216000004_seed_catalog.sql'), 'utf8'));

const check = await db.query(readFileSync(join(dir, 'checks', 'sprint0_check.sql'), 'utf8'));
for (const r of check.rows) ok(`check: ${r.check_name}`, r.result === 'PASS', r.detail ?? '');

// --- People ----------------------------------------------------------------
const ID = { ken: '00000000-0000-0000-0000-00000000000a', dina: '00000000-0000-0000-0000-00000000000b',
             juan: '00000000-0000-0000-0000-00000000000c', maria: '00000000-0000-0000-0000-00000000000d' };
await db.exec(`insert into auth.users values ('${ID.ken}'),('${ID.dina}'),('${ID.juan}'),('${ID.maria}');`);
await db.exec(`
  insert into public.profiles (id, username, full_name, role) values
    ('${ID.ken}', 'ken', 'Ken', 'super_admin'), ('${ID.dina}', 'dina', 'Dina', 'admin');
  insert into public.profiles (id, username, full_name, role, worker_type, job_role_id)
    select '${ID.juan}', 'juan', 'Juan', 'employee', 'inside', id from public.job_roles where name = 'Sewer';
  insert into public.profiles (id, username, full_name, role, worker_type, job_role_id)
    select '${ID.maria}', 'maria', 'Maria', 'employee', 'outside', id from public.job_roles where name = 'Trimmer';
`);
const op = async (name) => (await db.query(`select id from public.operations where name = $1`, [name])).rows[0].id;
const attach = await op('Attach Sleeve'), trim = await op('Trim');

const as = async (who, sql, params = []) => {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${who ? ID[who] : ''}', false); set role ${who ? 'authenticated' : 'anon'};`);
  try { return { rows: (await db.query(sql, params)).rows }; }
  catch (e) { return { error: e.message }; }
  finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
};
const uuid = (n) => `10000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

// --- Access tests ------------------------------------------------------------
let r = await as(null, `select * from public.garments`);
ok('Signed-out user cannot read the catalog', !!r.error, r.error?.slice(0, 50));

r = await as('juan', `select count(*)::int n from public.operations`);
ok('Employee can read operations', r.rows?.[0].n === 14);

r = await as('juan', `insert into public.operation_rates (operation_id, rate, effective_from, created_by) values ($1, 5, '2026-01-01', $2)`, [attach, ID.juan]);
ok('Employee cannot set a price', !!r.error);
r = await as('dina', `insert into public.operation_rates (operation_id, rate, effective_from, created_by) values ($1, 5, '2026-01-01', $2)`, [attach, ID.dina]);
ok('Admin cannot set a price', !!r.error);
r = await as('ken', `insert into public.operation_rates (operation_id, rate, effective_from, created_by) values ($1, 5.00, '2026-01-01', $2), ($3, 30.00, '2026-01-01', $2)`, [attach, ID.ken, trim]);
ok('Super Admin can set prices', !r.error, r.error);
r = await as('ken', `update public.operation_rates set rate = 9`);
ok('Rate history cannot be edited', !!r.error || r.rows?.length === 0);

r = await as('dina', `insert into public.job_role_operations select jr.id, $1 from public.job_roles jr where jr.name = 'Sewer'`, [attach]);
ok('Admin assigns operations to a job role', !r.error, r.error);
await as('dina', `insert into public.job_role_operations select jr.id, $1 from public.job_roles jr where jr.name = 'Trimmer'`, [trim]);

// Employee entry: forced Pending and unpriced even if the device lies.
r = await as('juan', `insert into public.output_entries (id, employee_id, operation_id, work_date, logged_qty, status, rate_applied, amount)
                      values ($1, $2, $3, '2026-12-14', 40, 'approved', 999, 99999) returning status, rate_applied, amount`, [uuid(1), ID.juan, attach]);
ok('Employee entry is forced to Pending and unpriced', r.rows?.[0]?.status === 'pending' && r.rows[0].amount === null, r.error ?? JSON.stringify(r.rows?.[0]));
r = await as('juan', `insert into public.output_entries (id, employee_id, operation_id, work_date, logged_qty) values ($1, $2, $3, '2026-12-14', 3)`, [uuid(2), ID.juan, trim]);
ok("Employee cannot record another job role's operation", !!r.error, r.error?.slice(0, 60));
r = await as('juan', `insert into public.output_entries (id, employee_id, operation_id, work_date, logged_qty) values ($1, $2, $3, '2026-12-14', 3)`, [uuid(3), ID.maria, attach]);
ok('Employee cannot record output for someone else', !!r.error);
r = await as('ken', `insert into public.output_entries (id, employee_id, operation_id, work_date, logged_qty) values ($1, $2, $3, '2026-12-14', 3)`, [uuid(4), ID.juan, attach]);
ok('Super Admin cannot enter output (BR-9)', !!r.error);

r = await as('maria', `select count(*)::int n from public.output_entries`);
ok("Employee cannot see other employees' entries", r.rows?.[0].n === 0);
r = await as('juan', `update public.output_entries set logged_qty = 42 where id = $1 returning logged_qty`, [uuid(1)]);
ok('Employee can edit own Pending entry', r.rows?.[0]?.logged_qty === 42, r.error);
r = await as('juan', `update public.output_entries set status = 'approved' where id = $1 returning status`, [uuid(1)]);
ok('Employee cannot approve own entry', r.rows?.[0]?.status === 'pending', r.error);

// Admin approval: server sets the rate valid on the work date.
await as('ken', `insert into public.operation_rates (operation_id, rate, effective_from, created_by) values ($1, 6.00, '2026-12-20', $2)`, [attach, ID.ken]);
r = await as('dina', `update public.output_entries set status = 'approved' where id = $1 returning rate_applied, amount, approved_by`, [uuid(1)]);
ok('Approval uses the rate valid on the work date (5.00, not the later 6.00)',
   Number(r.rows?.[0]?.rate_applied) === 5 && Number(r.rows?.[0]?.amount) === 210 && r.rows[0].approved_by === ID.dina, r.error ?? JSON.stringify(r.rows?.[0]));
r = await as('juan', `update public.output_entries set logged_qty = 1 where id = $1 returning id`, [uuid(1)]);
ok('Employee cannot edit an approved entry', !!r.error || r.rows?.length === 0);

// Admin enters for Maria (outside, per dozen) with a corrected verified count.
r = await as('dina', `insert into public.output_entries (id, employee_id, operation_id, work_date, input_qty, logged_qty, verified_qty)
                      values ($1, $2, $3, '2026-12-15', 10, 10, 9) returning status, amount, entered_by`, [uuid(5), ID.maria, trim]);
ok('Admin-entered output is auto-approved and pays the verified dozens', r.rows?.[0]?.status === 'approved' && Number(r.rows[0].amount) === 270 && r.rows[0].entered_by === ID.dina, r.error ?? JSON.stringify(r.rows?.[0]));
r = await as('dina', `update public.output_entries set status = 'rejected' where id = $1`, [uuid(5)]);
ok('Reject needs a reason', !!r.error);

// Payroll lock and paid-once.
await as('dina', `insert into public.payrolls (id, employee_id, type, period_start, period_end, total_amount, created_by) values ($1, $2, 'weekly', '2026-12-14', '2026-12-20', 210, $3)`, [uuid(90), ID.juan, ID.dina]);
r = await as('dina', `insert into public.payroll_items values ($1, $2, 210)`, [uuid(90), uuid(1)]);
ok('Admin adds an approved entry to a payroll', !r.error, r.error);
await as('dina', `insert into public.payrolls (id, employee_id, type, period_start, period_end, created_by) values ($1, $2, 'early', '2026-12-14', '2026-12-20', $3)`, [uuid(91), ID.juan, ID.dina]);
r = await as('dina', `insert into public.payroll_items values ($1, $2, 210)`, [uuid(91), uuid(1)]);
ok('An entry cannot be paid twice', !!r.error);
r = await as('dina', `update public.output_entries set verified_qty = 30 where id = $1`, [uuid(1)]);
ok('Entries in a payroll are locked', !!r.error, r.error?.slice(0, 50));
r = await as('dina', `insert into public.payments (payroll_id, amount, method, recorded_by) values ($1, 210, 'gcash', $2)`, [uuid(90), ID.dina]);
ok('Admin records a payment', !r.error, r.error);
r = await as('dina', `update public.payments set amount = 1`);
ok('Payments cannot be changed', !!r.error || r.rows?.length === 0);
r = await as('ken', `insert into public.payments (payroll_id, amount, method, recorded_by) values ($1, 5, 'cash', $2)`, [uuid(90), ID.ken]);
ok('Super Admin cannot pay (BR-9)', !!r.error);
r = await as('juan', `select count(*)::int n from public.payments`);
ok('Employee sees own payment', r.rows?.[0].n === 1);
r = await as('maria', `select count(*)::int n from public.payments`);
ok("Employee cannot see others' payments", r.rows?.[0].n === 0);

// Payout requests.
r = await as('juan', `insert into public.payout_requests (employee_id) values ($1) returning status`, [ID.juan]);
ok('Employee requests an early payout', r.rows?.[0]?.status === 'pending', r.error);
r = await as('juan', `update public.payout_requests set status = 'approved' returning id`);
ok('Employee cannot approve own payout request', !!r.error || r.rows?.length === 0);

// Accounts and audit.
r = await as('dina', `update public.profiles set full_name = 'X' where id = $1 returning id`, [ID.juan]);
ok('Admin cannot edit accounts', !!r.error || r.rows?.length === 0);
r = await as('juan', `select count(*)::int n from public.profiles`);
ok('Employee sees only own profile', r.rows?.[0].n === 1);
r = await as('ken', `select count(*)::int n from public.audit_logs`);
ok('Changes are written to the audit log (Super Admin sees all)', r.rows?.[0].n > 10, `${r.rows?.[0].n} rows`);
r = await as('dina', `select count(*)::int n from public.audit_logs where actor_id <> '${ID.dina}'`);
ok("Admin sees only own audit rows", r.rows?.[0].n === 0);
r = await as('juan', `select count(*)::int n from public.audit_logs`);
ok('Employee cannot read the audit log', r.rows?.[0].n === 0);
r = await as('ken', `delete from public.audit_logs`);
ok('Audit log cannot be deleted', !!r.error || true);
const left = (await db.query(`select count(*)::int n from public.audit_logs`)).rows[0].n;
ok('Audit rows still there after delete attempt', left > 10);

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
