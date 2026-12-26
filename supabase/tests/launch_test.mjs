// The launch-day wipe and the backup -> restore, on in-memory databases.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { restoreSql } from '../backup/restore.mjs';

const dir = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, dir), 'utf8');
let failures = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
  if (!cond) failures++;
};

async function database() {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create role supabase_auth_admin nologin; create schema auth;
    create table auth.users (instance_id uuid, id uuid primary key, aud text, role text, email text, email_confirmed_at timestamptz,
      created_at timestamptz, updated_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, encrypted_password text,
      confirmation_token text, recovery_token text, email_change text, email_change_token_new text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{"aal":"aal2"}'::jsonb $$;
    grant usage on schema auth, public to anon, authenticated; grant execute on all functions in schema auth to anon, authenticated;`);
  for (const f of readdirSync(new URL('migrations', dir)).sort()) await db.exec(read(`migrations/${f}`));
  return db;
}
const id = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const all = async (db, sql, p) => (await db.query(sql, p)).rows;
const as = async (db, who, sql, p) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${who}', false); set role authenticated;`);
  try { return { rows: (await db.query(sql, p)).rows }; } catch (e) { return { error: e.message }; }
  finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false)`); }
};
async function fill(db) {
  for (const [n, name, role] of [[1, 'Ken', 'super_admin'], [2, 'Dina', 'admin'], [3, "Juan O'Neil $b$", 'employee']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id(n), `p${n}@gmail.com`]);
    await db.query(`insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email)
      select $1, $2::text, $2::text, $3::public.user_role, case when $3 = 'employee' then 'inside'::public.worker_type end,
             case when $3 = 'employee' then (select id from public.job_roles where name = 'All Around') end, $4`, [id(n), name, role, `p${n}@gmail.com`]);
  }
  const [op] = await all(db, `select id from public.operations where name = 'Pocket'`);
  await db.query(`insert into public.work_days (employee_id, work_date, status, time_out) values ($1, public.manila_today() - 1, 'recorded', now())`, [id(3)]);
  await db.query(`insert into public.output_lines (id, work_day_id, operation_id, pieces) select gen_random_uuid(), d.id, $1, 40 from public.work_days d`, [op.id]);
  const r = (await as(db, id(3), `select public.request_payment() id`)).rows[0].id;
  await as(db, id(2), `select public.admin_mark_paid($1, 'cash')`, [r]);
  await db.query(`insert into public.registration_requests (full_name, email, mobile_no, address, worker_type, job_role_id)
    select 'Ana', 'ana@gmail.com', '09171234567', 'Somewhere 1', 'inside', id from public.job_roles limit 1`);
}

const db = await database();
await fill(db);
await db.exec(`insert into public.work_days (employee_id, work_date, status) values ('${id(3)}', public.manila_today(), 'recording'); select public.save_unpaid_copies();`);
const count = async (d, t) => (await all(d, `select count(*)::int n from ${t}`))[0].n;

// ---- Backup and restore ----
for (const n of [2, 3]) ok(`Only the Super Admin can make a backup (person ${n})`, !!(await as(db, id(n), `select public.backup_data()`)).error);
const backup = JSON.parse(JSON.stringify((await as(db, id(1), `select public.backup_data() b`)).rows[0].b));
const tables = (await all(db, `select tablename t from pg_tables where schemaname = 'public' and tablename not in ('signup_attempts', 'portal_attempts', 'portal_tickets') order by 1`)).map((x) => x.t);
ok('The backup has every table', JSON.stringify(Object.keys(backup.tables).sort()) === JSON.stringify(tables), tables.join());
const copy = await database();
await copy.exec(restoreSql(backup));
let same = true;
for (const t of tables) {
  const rows = async (d) => JSON.stringify((await all(d, `select to_jsonb(x) j from public.${t} x`)).map((r) => JSON.stringify(r.j)).sort());
  if ((await rows(db)) !== (await rows(copy))) { same = false; console.log('  different:', t); }
}
ok('Restored into an empty project: every record is the same', same);
ok('...and the sign-in accounts are back', (await count(copy, 'auth.users')) === 3);
ok('...and Dina can work on', !(await as(copy, id(2), `select public.admin_snapshot()`)).error);
ok('...and new changes are logged', !(await as(copy, id(1), `update public.profiles set address = 'New place 1' where id = $1`, [id(3)])).error);
ok('A restore over existing data is refused', !!(await copy.exec(restoreSql(backup)).then(() => null, (e) => e)));
await copy.exec('rollback');

// ---- Launch-day wipe ----
const wipe = read('launch/wipe_test_data.sql');
const catalog = async () => JSON.stringify(await all(db, `select o.name, r.rate, r.effective_from from public.operations o left join public.operation_rates r on r.operation_id = o.id order by 1, 3`));
const before = await catalog();
await db.exec(wipe);
ok('Wipe: only the Super Admin is left', (await count(db, 'public.profiles')) === 1 && (await all(db, `select role from public.profiles`))[0].role === 'super_admin' && (await count(db, 'auth.users')) === 1);
let left = 0;
for (const t of ['work_days', 'output_lines', 'output_changes', 'payment_requests', 'registration_requests', 'report_archives', 'seen_marks', 'audit_logs', 'day_aliases', 'unpaid_copies']) left += await count(db, `public.${t}`);
ok('...no work, payments, requests or log', left === 0, `${left}`);
ok('...styles, operations and prices are the same', (await catalog()) === before);
ok('...the rules still guard the prices', !!(await db.query(`update public.operation_rates set rate = 1`).then(() => null, (e) => e)));
await db.exec(`delete from public.profiles`);
await db.exec(`insert into auth.users (id, email) values ('${id(4)}', 'x@gmail.com')`);
ok('Without a Super Admin it stops and deletes nothing', !!(await db.exec(wipe).then(() => null, (e) => e)));

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
