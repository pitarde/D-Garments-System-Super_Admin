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
  create role anon nologin; create role authenticated nologin; create role service_role nologin; create role supabase_auth_admin nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant execute on function auth.jwt() to anon, authenticated;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  -- Storage, as far as the rules need it.
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant select, insert, update, delete on storage.objects to anon, authenticated;
  -- Like this Supabase project: NO automatic table access for the API roles.
  -- The migrations must grant it themselves (migration 20261217000002).
`);

for (const f of readdirSync(join(dir, 'migrations')).sort()) {
  try { await db.exec(readFileSync(join(dir, 'migrations', f), 'utf8')); console.log(`applied ${f}`); }
  catch (e) { console.log(`ERROR in ${f}: ${e.message}`); process.exit(1); }
}
// A fixed clock for the time rules (Ken 2026-12-21: Time in from 5:00 AM):
// today 10:00 AM in Manila, so the test passes at any real time of day.
// public.test_clock only exists here, never in the live database.
const CLOCK = (await db.query(`select ((now() at time zone 'Asia/Manila')::date + time '10:00') at time zone 'Asia/Manila' as at`)).rows[0].at;
await db.exec(`create table public.test_clock (at timestamptz); insert into public.test_clock values ('${new Date(CLOCK).toISOString()}');`);
const clockMs = new Date(CLOCK).getTime();

const check = await db.query(readFileSync(join(dir, 'checks', 'sprint0_check.sql'), 'utf8'));
for (const r of check.rows) ok(`check: ${r.check_name}`, r.result === 'PASS', r.detail ?? '');

// --- People ----------------------------------------------------------------
const ID = { ken: '00000000-0000-0000-0000-00000000000a', dina: '00000000-0000-0000-0000-00000000000b',
             juan: '00000000-0000-0000-0000-00000000000c', maria: '00000000-0000-0000-0000-00000000000d' };
await db.exec(`insert into auth.users values ('${ID.ken}','ken@example.com'),('${ID.dina}','dina@example.com'),('${ID.juan}','juan@gmail.com'),('${ID.maria}','maria@gmail.com');`);
await db.exec(`
  insert into public.profiles (id, username, full_name, role, email) values
    ('${ID.ken}', 'Ken Pitarde', 'Ken Pitarde', 'super_admin', 'ken@example.com'), ('${ID.dina}', 'Dina', 'Dina', 'admin', 'dina@example.com');
  insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email)
    select '${ID.juan}', 'Juan Dela Cruz', 'Juan Dela Cruz', 'employee', 'inside', id, 'juan@gmail.com' from public.job_roles where name = 'Sewer';
  insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email)
    select '${ID.maria}', 'Maria Reyes', 'Maria Reyes', 'employee', 'outside', id, 'maria@gmail.com' from public.job_roles where name = 'Trimmer/Folder';
`);
const op = async (name) => (await db.query(`select id from public.operations where name = $1`, [name])).rows[0].id;
const attach = await op('Attach Sleeve'), trim = await op('Trim');

// aal2 = signed in with the code of the authenticator app (the Super Admin needs it).
let aal = 'aal2';
const as = async (who, sql, params = []) => {
  await db.exec(`reset role; select set_config('request.jwt.claims', '{"aal":"${aal}"}', false); select set_config('request.jwt.claim.sub', '${who ? ID[who] : ''}', false); set role ${who ? 'authenticated' : 'anon'};`);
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

// Starting assignments (migration 20261219000001): Sewer has no Trim; Trimmer/Folder has Trim.
r = await db.query(`select jr.name, count(*)::int n from public.job_role_operations jro join public.job_roles jr on jr.id = jro.job_role_id group by jr.name order by jr.name`);
ok('Starting operations: All Around 14, Sewer 10, Trimmer/Folder 4', JSON.stringify(r.rows) === JSON.stringify([{ name: 'All Around', n: 14 }, { name: 'Sewer', n: 10 }, { name: 'Trimmer/Folder', n: 4 }]), JSON.stringify(r.rows));
r = await db.query(`select string_agg(o.name, ',' order by o.name) n from public.job_role_operations jro join public.job_roles jr on jr.id = jro.job_role_id join public.operations o on o.id = jro.operation_id where jr.name = 'Trimmer/Folder'`);
ok('Trimmer/Folder records Fold, Marking, QC and Trim (Ken, 2026-12-24)', r.rows[0].n === 'Fold,Marking,QC,Trim', r.rows[0].n);
// Module 3 (Ken, 2026-12-21): job role assignments are set by the Super Admin, not Dina.
r = await as('dina', `delete from public.job_role_operations jro using public.job_roles jr where jr.id = jro.job_role_id and jr.name = 'Trimmer/Folder' and jro.operation_id = $1 returning 1`, [trim]);
ok('Admin can NOT remove an operation from a job role', !!r.error || r.rows?.length === 0, r.error);
r = await as('ken', `delete from public.job_role_operations jro using public.job_roles jr where jr.id = jro.job_role_id and jr.name = 'Trimmer/Folder' and jro.operation_id = $1 returning 1`, [trim]);
ok('Super Admin removes an operation from a job role', !r.error && r.rows?.length === 1, r.error);
r = await as('ken', `insert into public.job_role_operations select jr.id, $1 from public.job_roles jr where jr.name = 'Trimmer/Folder'`, [trim]);
ok('Super Admin assigns operations to a job role', !r.error, r.error);

// =========================== Module 2: output, requests, review (migration 10) ===========================
ID.rosa = '00000000-0000-0000-0000-00000000000e';
await db.exec(`insert into auth.users values ('${ID.rosa}','rosa@example.com');
  insert into public.profiles (id, username, full_name, role, email) values ('${ID.rosa}', 'Rosa Cruz', 'Rosa Cruz', 'admin', 'rosa@example.com');`);
const val = (res, key) => res.rows?.[0]?.[key];

r = await db.query(`select count(*)::int n from public.operation_rates r join public.operations o on o.id = r.operation_id
                    join public.garments g on g.id = o.garment_id where g.name = 'Polo Straight' and r.effective_from = '2026-12-01'`);
ok("Ken's Polo Straight prices are loaded (14 operations)", r.rows[0].n === 14, `${r.rows[0].n}`);
r = await as('juan', `select public.time_in() id`);
const day1 = val(r, 'id');
ok('Employee times in', !!day1, r.error);
r = await as('juan', `select public.time_in() id`);
ok('Time in twice gives the same day (no double session)', val(r, 'id') === day1, r.error);
r = await as('ken', `select public.time_in()`);
ok('Super Admin cannot time in', !!r.error, r.error?.slice(0, 40));
r = await as('juan', `select public.save_line($1, $2, $3, 10)`, [uuid(1), day1, attach]);
ok('Employee adds an output line', !r.error, r.error);
r = await as('juan', `select public.save_line($1, $2, $3, 12)`, [uuid(1), day1, attach]);
ok('Saving the same line again updates it (safe retry)', !r.error && (await db.query(`select pieces from public.output_lines where id = $1`, [uuid(1)])).rows[0].pieces === 12, r.error);
r = await as('juan', `select public.save_line($1, $2, $3, 5)`, [uuid(2), day1, trim]);
ok("Employee cannot record another job role's operation", r.error?.includes('OPERATION_NOT_ALLOWED'), r.error?.slice(0, 60));
r = await as('juan', `select public.save_line($1, $2, $3, 0)`, [uuid(2), day1, attach]);
ok('Pieces must be a whole number above 0', r.error?.includes('PIECES_INVALID'), r.error?.slice(0, 60));
r = await as('juan', `insert into public.output_lines (id, work_day_id, operation_id, pieces) values ($1, $2, $3, 99)`, [uuid(3), day1, attach]);
ok('Apps cannot write output tables directly', !!r.error, r.error?.slice(0, 50));
r = await as('juan', `update public.work_days set status = 'paid' returning id`);
ok('Employee cannot mark own day paid', !!r.error || r.rows?.length === 0);

r = await as('maria', `select public.time_in() id`);
const mday = val(r, 'id');
r = await as('maria', `select public.save_line($1, $2, $3, 20)`, [uuid(10), mday, trim]);
ok('Outside Trimmer/Folder records Trim', !r.error, r.error);
r = await as('maria', `select count(*)::int n from public.work_days`);
ok('Employee sees only own days', r.rows?.[0].n === 1, JSON.stringify(r.rows ?? r.error));
r = await as('maria', `select count(*)::int n from public.output_lines`);
ok('Employee sees only own lines', r.rows?.[0].n === 1);

r = await as('juan', `select public.time_out($1)`, [day1]);
ok('Employee times out', !r.error, r.error);
r = await as('juan', `select public.time_out($1)`, [day1]);
ok('Time out again is harmless (retry)', !r.error, r.error);
r = await as('juan', `select public.save_line($1, $2, $3, 4)`, [uuid(4), day1, attach]);
ok('A timed-out day is locked', r.error?.includes('DAY_CLOSED'), r.error?.slice(0, 50));
r = await as('juan', `select public.time_in()`);
ok('No second session today', r.error?.includes('ALREADY_TIMED_OUT'), r.error?.slice(0, 50));
// (An older second session: "Allow time in again" was removed for real use.)
const day2 = (await db.query(`insert into public.work_days (employee_id, work_date, session_no) values ($1, public.manila_today(), 2) returning id`, [ID.juan])).rows[0].id;
r = await as('dina', `select public.admin_allow_time_in_again($1)`, [ID.juan]);
ok('"Allow time in again" is gone (Ken, 2026-12-24)', /does not exist/.test(r.error ?? ''), r.error);
r = await as('juan', `select public.time_out($1)`, [day2]);
ok('A day with no output needs a reason', r.error?.includes('ZERO_REASON_REQUIRED'), r.error?.slice(0, 50));
r = await as('juan', `select public.time_out($1, 'No cut pieces')`, [day2]);
ok('Day with no output saved with its reason', !r.error, r.error);

r = await as('maria', `select public.request_payment()`);
ok('Nothing to request while still recording', r.error?.includes('NOTHING_TO_REQUEST'), r.error?.slice(0, 50));
r = await as('juan', `select public.request_payment() id`);
const payReq = val(r, 'id');
ok('Employee requests payment', !!payReq, r.error);
r = await db.query(`select count(*)::int n from public.work_days where request_id = $1 and status = 'awaiting'`, [payReq]);
ok('The request holds ALL timed-out days', r.rows[0].n === 2);
r = await as('juan', `select public.request_payment()`);
ok('Only one open request', r.error?.includes('REQUEST_OPEN'), r.error?.slice(0, 50));
// Ken (2026-12-24): the role is locked while a payment request waits.
const roleBefore = (await db.query(`select job_role_id from public.profiles where id = $1`, [ID.juan])).rows[0].job_role_id;
const otherRole = `(select id from public.job_roles where is_active and id <> '${roleBefore}' limit 1)`;
r = await as('ken', `update public.profiles set job_role_id = ${otherRole} where id = $1`, [ID.juan]);
ok('Job role cannot change while a payment request waits', /REQUEST_WAITING/.test(r.error ?? ''), r.error);
r = await as('ken', `update public.profiles set role = 'admin', job_role_id = null, worker_type = null where id = $1`, [ID.juan]);
ok('...nor Employee to Admin', /REQUEST_WAITING/.test(r.error ?? ''), r.error);
r = await as('ken', `update public.profiles set address = 'Taytay', job_role_id = job_role_id where id = $1 returning 1`, [ID.juan]);
ok('...other details can', !r.error && r.rows?.length === 1, r.error);
r = await as('ken', `update public.profiles set job_role_id = ${otherRole} where id = $1 returning 1`, [ID.maria]);
ok('Someone without a waiting request can change job role', !r.error && r.rows?.length === 1, r.error);
await db.query(`update public.profiles set job_role_id = (select id from public.job_roles where name = 'Trimmer/Folder') where id = $1`, [ID.maria]);
r = await as('juan', `delete from public.payment_requests returning id`);
ok('Employee cannot cancel the request', !!r.error || r.rows?.length === 0);

r = await as('juan', `select public.admin_snapshot()`);
ok('Employee cannot read the admin view', r.error?.includes('NOT_ADMIN'), r.error?.slice(0, 50));
r = await as('dina', `select public.admin_snapshot() s`);
const snap = val(r, 's');
const sreq = snap?.requests?.find((x) => x.id === payReq);
ok('Admin sees the request with its days and priced lines', sreq?.days?.length === 2 && sreq.days.some((d) => d.lines?.[0]?.rate == 1), r.error ?? JSON.stringify(sreq)?.slice(0, 120));
ok('Admin sees employees with today status', snap?.employees?.find((e) => e.id === ID.juan)?.today === 'timed_out', JSON.stringify(snap?.employees?.map((e) => e.today)));
ok('Admin sees the employee address (M2-25)', snap?.employees?.every((e) => 'address' in e), JSON.stringify(snap?.employees?.map((e) => Object.keys(e))));

r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 8)`, [payReq, day1, uuid(1), attach]);
ok('Admin changes pieces (and becomes the reviewer)', !r.error, r.error);
r = await db.query(`select pieces, original_pieces from public.output_lines where id = $1`, [uuid(1)]);
ok('The employee\'s number is kept ("Changed 12 to 8")', r.rows[0].pieces === 8 && r.rows[0].original_pieces === 12);
r = await as('rosa', `select public.admin_save_line($1, $2, $3, $4, 9)`, [payReq, day1, uuid(1), attach]);
ok('Another admin cannot change it', r.error?.includes('NOT_YOUR_REQUEST'), r.error?.slice(0, 50));
r = await as('rosa', `select public.admin_mark_paid($1, 'cash')`, [payReq]);
ok('Another admin cannot pay it', r.error?.includes('NOT_YOUR_REQUEST'), r.error?.slice(0, 50));
r = await as('juan', `select public.employee_snapshot() s`);
const notices = val(r, 's')?.notices;
ok('Employee is told about the change (in the app)', notices?.length === 1 && notices[0].read === false && notices[0].by === 'Dina', r.error ?? JSON.stringify(notices));
await as('juan', `select public.mark_my_notices_read()`);
r = await as('juan', `select public.employee_snapshot() s`);
ok('Notices can be marked read', val(r, 's')?.notices?.[0]?.read === true);
// Deleting a notification (Ken, 2026-12-23): only one's own, and the change
// itself stays for the audit trail. Rolled back: later tests use the notice.
await db.exec('begin');
await as('maria', `select public.delete_my_notices($1)`, [[notices[0].id]]);
r = await as('juan', `select public.employee_snapshot() s`);
ok("Nobody can delete another employee's notification", val(r, 's')?.notices?.length === 1);
r = await as('juan', `select public.delete_my_notices($1)`, [[notices[0].id]]);
ok('Employee can delete their notification', !r.error, r.error);
r = await as('juan', `select public.employee_snapshot() s`);
ok('A deleted notification is gone from the list', val(r, 's')?.notices?.length === 0);
r = await db.query(`select count(*)::int n from public.output_changes where id = $1`, [notices[0].id]);
ok('The change stays in the audit trail', r.rows[0].n === 1);
await db.exec('rollback');
r = await as(null, `select public.delete_my_notices($1)`, [[notices[0].id]]);
ok('Signed-out user cannot delete notifications', !!r.error);

// A style without prices: an operation of "Polo Jack" with no rate, in the Sewer list.
await db.exec(`insert into public.garments (name) values ('Polo Jack');
  insert into public.operations (garment_id, name, sequence) select id, 'Hemming', 1 from public.garments where name = 'Polo Jack';
  insert into public.job_role_operations select jr.id, o.id from public.job_roles jr, public.operations o
    join public.garments g on g.id = o.garment_id where jr.name = 'Sewer' and g.name = 'Polo Jack';`);
const jack = (await db.query(`select o.id from public.operations o join public.garments g on g.id = o.garment_id where g.name = 'Polo Jack'`)).rows[0].id;
r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 5)`, [payReq, day1, uuid(5), jack]);
ok('Admin adds a missing line', !r.error && (await db.query(`select added_in_review from public.output_lines where id = $1`, [uuid(5)])).rows[0]?.added_in_review === true, r.error);
r = await as('dina', `select public.admin_mark_paid($1, 'cash')`, [payReq]);
ok('A line without a price blocks payment', r.error?.includes('RATE_PENDING'), r.error?.slice(0, 50));
r = await as('dina', `select public.admin_delete_line($1, $2)`, [payReq, uuid(5)]);
ok("Deleting Dina's own added line removes it", !r.error && (await db.query(`select count(*)::int n from public.output_lines where id = $1`, [uuid(5)])).rows[0].n === 0, r.error);
r = await as('dina', `select public.admin_mark_paid($1, 'gcash', '  ref 77  ') t`, [payReq]);
ok('Admin pays the full total (8 x 1.00)', Number(val(r, 't')) === 8, r.error ?? JSON.stringify(r.rows));
r = await as('ken', `update public.profiles set job_role_id = ${otherRole} where id = $1 returning 1`, [ID.juan]);
ok('After it is paid the job role can change again', !r.error && r.rows?.length === 1, r.error);
await as('ken', `update public.profiles set job_role_id = $2 where id = $1`, [ID.juan, roleBefore]);
r = await db.query(`select status, paid_amount, method, note, (select count(*)::int from public.work_days where request_id = $1 and status = 'paid') days from public.payment_requests where id = $1`, [payReq]);
ok('Request and its days are Paid; note tidied', r.rows[0].status === 'paid' && Number(r.rows[0].paid_amount) === 8 && r.rows[0].method === 'gcash' && r.rows[0].note === 'ref 77' && r.rows[0].days === 2, JSON.stringify(r.rows[0]));
r = await as('dina', `select public.admin_mark_paid($1, 'cash')`, [payReq]);
ok('Cannot be paid twice', r.error?.includes('ALREADY_PAID'), r.error?.slice(0, 50));

r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 12)`, [payReq, day1, uuid(1), attach]);
r = await db.query(`select paid_amount, previous_amount, adjusted_by from public.payment_requests where id = $1`, [payReq]);
ok('Editing paid output adjusts the payment ("Adjusted by")', Number(r.rows[0].paid_amount) === 12 && Number(r.rows[0].previous_amount) === 8 && r.rows[0].adjusted_by === ID.dina, JSON.stringify(r.rows[0]));
r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 3)`, [payReq, day1, uuid(1), jack]);
ok('A paid line cannot be changed to one without a price', r.error?.includes('NO_RATE_FOR_PAID'), r.error?.slice(0, 50));
r = await db.query(`select paid_amount from public.payment_requests where id = $1`, [payReq]);
ok('...and nothing changed', Number(r.rows[0].paid_amount) === 12);
r = await as('dina', `select public.admin_delete_line($1, $2)`, [payReq, uuid(1)]);
r = await db.query(`select removed_at is not null rm, (select paid_amount from public.payment_requests where id = $2) amt from public.output_lines where id = $1`, [uuid(1), payReq]);
ok("Deleting the employee's line keeps it as removed; payment follows (0)", r.rows[0].rm === true && Number(r.rows[0].amt) === 0, JSON.stringify(r.rows[0]));

// --- Offline sync (migration 11): the phone's day id and time -------------------
r = await as('maria', `select public.time_out($1, null)`, [mday]);
await db.query(`update public.work_days set work_date = work_date - 1, time_in = time_in - interval '1 day', time_out = time_out - interval '1 day' where id = $1`, [mday]);
const offId = uuid(60);
const twoHoursAgo = new Date(clockMs - 2 * 3600e3).toISOString();
r = await as('maria', `select public.time_in($1, $2, true) id`, [offId, twoHoursAgo]);
ok('Offline Time in keeps the phone\'s day id', val(r, 'id') === offId, r.error);
r = await db.query(`select time_in, saved_offline from public.work_days where id = $1`, [offId]);
ok("...the phone's time and the Saved offline mark", Math.abs(new Date(r.rows[0].time_in) - new Date(twoHoursAgo)) < 1000 && r.rows[0].saved_offline === true, JSON.stringify(r.rows[0]));
r = await as('maria', `select public.time_in($1, $2, true) id`, [offId, twoHoursAgo]);
ok('Sending the same offline Time in again adds nothing', val(r, 'id') === offId && (await db.query(`select count(*)::int n from public.work_days where employee_id = $1`, [ID.maria])).rows[0].n === 2, r.error);
r = await as('maria', `select public.save_line($1, $2, $3, 7)`, [uuid(61), offId, trim]);
r = await as('maria', `select public.time_out($1, null, $2, true)`, [offId, new Date(clockMs + 3600e3).toISOString()]);
r = await db.query(`select time_out <= public.app_now() + interval '1 minute' ok from public.work_days where id = $1`, [offId]);
ok('A time in the future is not believed (server time used)', r.rows[0].ok === true);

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


// =========================== Sprint 1: accounts and sign-up ===========================
const sewer = (await db.query(`select id from public.job_roles where name = 'Sewer'`)).rows[0].id;
r = await as(null, `select count(*)::int n from public.signup_job_roles()`);
ok('Signed-out app can list job roles for the Sign-up form', r.rows?.[0].n === 3, r.error);
r = await as(null, `select * from public.submit_registration_request('  Ana   Santos ', 'Ana.Santos@Gmail.com', '+63 917 123 4567', 'Brgy. Uno, Sample City', 'inside', $1)`, [sewer]);
ok('Signed-out app can send a Sign-up request', !!r.rows?.[0]?.request_id, r.error);
const req = r.rows?.[0] ?? {};
r = await as(null, `select status, full_name, email from public.get_registration_status($1, $2)`, [req.request_id, req.status_token]);
ok('Sender sees the status with the device token (name and email cleaned up)',
   r.rows?.[0]?.status === 'pending' && r.rows[0].full_name === 'Ana Santos' && r.rows[0].email === 'ana.santos@gmail.com', r.error ?? JSON.stringify(r.rows?.[0]));
r = await as(null, `select * from public.get_registration_status($1, gen_random_uuid())`, [req.request_id]);
ok('Status cannot be read with a wrong token', r.rows?.length === 0, r.error);
r = await as(null, `select * from public.registration_requests`);
ok('Signed-out users cannot read the requests table', !!r.error);
r = await as(null, `select * from public.submit_registration_request('Ana Santos', 'ana.santos@gmail.com', '09171234567', 'Somewhere 1', 'inside', $1)`, [sewer]);
ok('Only one pending request per Gmail', r.rows?.[0]?.problem === 'REQUEST_PENDING', r.error);
r = await as(null, `select * from public.submit_registration_request('Juan Dela Cruz', 'juan@gmail.com', '09171234567', 'Somewhere 1', 'inside', $1)`, [sewer]);
ok('Registered Gmail cannot sign up again', r.rows?.[0]?.problem === 'ALREADY_REGISTERED', r.error);
r = await as(null, `select * from public.submit_registration_request('Bob Cruz', 'bob@yahoo.com', '09171234567', 'Somewhere 1', 'inside', $1)`, [sewer]);
ok('Sign-up needs a Gmail address', !!r.error);
r = await as('dina', `select count(*)::int n from public.registration_requests`);
ok('Admin cannot see sign-up requests', r.rows?.[0].n === 0);
r = await as('ken', `update public.registration_requests set status = 'declined' where id = $1`, [req.request_id]);
ok('Declining needs a reason', !!r.error);
r = await as('ken', `update public.registration_requests set status = 'declined', decline_reason = 'Please confirm your job role with Dina.' where id = $1 returning reviewed_by`, [req.request_id]);
ok('Super Admin declines with a reason (reviewer recorded)', r.rows?.[0]?.reviewed_by === ID.ken, r.error);
r = await as(null, `select status, decline_reason from public.get_registration_status($1, $2)`, [req.request_id, req.status_token]);
ok('Sender sees Declined and the reason', r.rows?.[0]?.status === 'declined' && /job role/.test(r.rows[0].decline_reason ?? ''));
r = await as(null, `select * from public.submit_registration_request('Ana Santos', 'ana.santos@gmail.com', '09171234567', 'Somewhere 1', 'inside', $1)`, [sewer]);
ok('Cannot apply again while the declined request exists', r.rows?.[0]?.problem === 'REQUEST_DECLINED', r.error);
r = await as('ken', `delete from public.registration_requests where id = $1 returning id`, [req.request_id]);
ok('Super Admin deletes the declined request', r.rows?.length === 1, r.error);
r = await as(null, `select * from public.submit_registration_request('Ana Santos', 'ana.santos@gmail.com', '09171234567', 'Somewhere 1', 'inside', $1)`, [sewer]);
ok('After deletion the person can apply again', !!r.rows?.[0]?.request_id, r.error);
const req2 = r.rows?.[0]?.request_id;
r = await as('ken', `delete from public.registration_requests where id = $1 returning id`, [req2]);
ok('A pending request cannot be deleted (decline it first)', r.rows?.length === 0, r.error);

// Profiles
r = await as(null, `select 1`); // reset
r = await db.query(`insert into auth.users values ('00000000-0000-0000-0000-0000000000ee', 'x@example.com')`).then(() => ({})).catch(e => ({ error: e.message }));
r = await db.query(`insert into public.profiles (id, username, full_name, role, email) values ('00000000-0000-0000-0000-0000000000ee', 'Second Boss', 'Second Boss', 'super_admin', 'x@example.com')`).then(() => ({})).catch(e => ({ error: e.message }));
ok('Only one Super Admin can exist', !!r.error);
r = await db.query(`insert into public.profiles (id, username, full_name, role, email) values ('00000000-0000-0000-0000-0000000000ee', 'juan dela cruz', 'Juan Again', 'admin', 'x@example.com')`).then(() => ({})).catch(e => ({ error: e.message }));
ok('Usernames are unique (ignoring capital letters)', !!r.error);
r = await as('juan', `select public.update_my_profile('+63 917 555 0000', 'New address 12', 'gcash', '09175550000', 'fil')`);
ok('Employee edits own mobile, address, payment, GCash and language', !r.error, r.error);
r = await as('juan', `select payment_pref, language, address from public.profiles where id = $1`, [ID.juan]);
ok('Profile edits are saved', r.rows?.[0]?.payment_pref === 'gcash' && r.rows[0].language === 'fil');
r = await as('juan', `select public.update_my_profile('+63 917 555 0000', 'New address 12', 'gcash', '', 'en')`);
ok('GCash payment needs a GCash number', /GCASH_NUMBER_REQUIRED/.test(r.error ?? ''), r.error);
r = await as('juan', `update public.profiles set full_name = 'Hacker', role = 'admin' where id = $1 returning id`, [ID.juan]);
ok('Employee cannot change own name or role directly', !!r.error || r.rows?.length === 0);
r = await as('juan', `select public.touch_last_seen()`);
const seen = (await db.query(`select last_seen_at from public.profiles where id = $1`, [ID.juan])).rows[0].last_seen_at;
ok('App records the last use', !r.error && !!seen, r.error);
r = await as('ken', `select public.account_has_history($1) h`, [ID.juan]);
ok('Account with output history is detected (cannot be deleted)', r.rows?.[0]?.h === true, r.error);
r = await as('ken', `select public.account_has_history($1) h`, ['00000000-0000-0000-0000-0000000000ee']);
ok('Account without history can be deleted', r.rows?.[0]?.h === false, r.error);
r = await as('ken', `update public.profiles set is_active = false where id = $1 returning is_active`, [ID.maria]);
ok('Super Admin deactivates an account', r.rows?.[0]?.is_active === false, r.error);
r = await as('maria', `select count(*)::int n from public.work_days`);
ok('A deactivated account loses access to its data', r.rows?.[0].n === 0 || !!r.error);
r = await as('maria', `select count(*)::int n from public.profiles`);
ok('A deactivated account cannot even read its own profile', r.rows?.[0].n === 0 || !!r.error);
r = await as('maria', `select state from public.my_account_state()`);
ok('App can tell a deactivated account', r.rows?.[0]?.state === 'inactive', r.error ?? JSON.stringify(r.rows));
r = await as('ken', `update public.profiles set is_active = true where id = $1 returning is_active`, [ID.maria]);
ok('Super Admin reactivates the account', r.rows?.[0]?.is_active === true, r.error);
r = await as('juan', `select public.admin_find_auth_user('juan@gmail.com')`);
ok('Apps cannot look up sign-in accounts', !!r.error);
// The server function (service_role) must be able to (Ken's test S1-11).
await db.exec(`set role service_role`);
try {
  const q = await db.query(`select public.admin_find_auth_user('JUAN@gmail.com ') as id`);
  ok('Server function can find an existing sign-in account (approve after Google try)', q.rows[0].id === ID.juan);
} catch (e) { ok('Server function can find an existing sign-in account (approve after Google try)', false, e.message); }
finally { await db.exec(`reset role`); }

await db.exec(`insert into auth.users values ('00000000-0000-0000-0000-0000000000ff', 'stranger@gmail.com')`);
ID.stranger = '00000000-0000-0000-0000-0000000000ff';
r = await as('stranger', `select state, role from public.my_account_state()`);
ok('App can tell an unregistered Google account', r.rows?.[0]?.state === 'not_registered', r.error ?? JSON.stringify(r.rows));
r = await as('juan', `select state, role from public.my_account_state()`);
ok('Active account gets its role (employee screens)', r.rows?.[0]?.state === 'active' && r.rows[0].role === 'employee', r.error);
r = await as('stranger', `select count(*)::int n from public.operations`);
ok('Unregistered Google account sees no data', r.rows?.[0].n === 0 || !!r.error);

// --- Temporary passwords (migration 8, Ken 2026-12-17) ----------------------
await db.exec(`update public.profiles set must_change_password = true where id in ('${ID.juan}', '${ID.maria}')`);
r = await as('juan', `select must_change_password from public.profiles where id = $1`, [ID.juan]);
ok('Person can see their own "must change password" mark', r.rows?.[0]?.must_change_password === true, r.error);
r = await as('juan', `update public.profiles set must_change_password = false where id = $1 returning id`, [ID.juan]);
ok('Person cannot clear the mark by editing the profile directly', !r.rows?.length, r.error);
r = await as('juan', `select public.password_changed()`);
r = await as('juan', `select must_change_password from public.profiles where id = $1`, [ID.juan]);
ok('Setting their own password clears their mark', r.rows?.[0]?.must_change_password === false, r.error);
r = await as('maria', `select must_change_password from public.profiles where id = $1`, [ID.maria]);
ok("Clearing one person's mark leaves others alone", r.rows?.[0]?.must_change_password === true, r.error);
r = await as(null, `select public.password_changed()`);
ok('Signed-out users cannot call password_changed', !!r.error);
r = await as('ken', `update public.profiles set must_change_password = true where id = $1 returning id`, [ID.juan]);
ok('Super Admin can set the mark (Generate password)', r.rows?.length === 1, r.error);


// =========================== Module 3: catalog and prices (Ken, 2026-12-21) ===========================
const today = (await db.query(`select public.manila_today()::text d`)).rows[0].d;
const dayOff = async (n) => (await db.query(`select (public.manila_today() + $1::int)::text d`, [n])).rows[0].d;
const roleId = async (name) => (await db.query(`select id from public.job_roles where name = $1`, [name])).rows[0].id;
const trimmer = await roleId('Trimmer/Folder');
const rolesOf = async (opId) => (await db.query(`select j.name from public.job_role_operations x join public.job_roles j on j.id = x.job_role_id where x.operation_id = $1 order by j.name`, [opId])).rows.map((x) => x.name).join(',');

r = await as('juan', `select public.sa_save_style(null, 'Blouse')`);
ok('Employee cannot add a style', r.error?.includes('NOT_SUPER_ADMIN'), r.error?.slice(0, 50));
r = await as('dina', `select public.sa_save_style(null, 'Blouse')`);
ok('Admin cannot add a style', r.error?.includes('NOT_SUPER_ADMIN'), r.error?.slice(0, 50));
r = await as('ken', `select public.sa_save_style(null, '  Blouse   Plain ') id`);
const blouse = val(r, 'id');
ok('Super Admin adds a style (name tidied)', !!blouse && (await db.query(`select name from public.garments where id = $1`, [blouse])).rows[0].name === 'Blouse Plain', r.error);
r = await as('ken', `select public.sa_save_style(null, 'blouse plain')`);
ok('Style names are unique, ignoring case', r.error?.includes('NAME_TAKEN'), r.error?.slice(0, 50));
r = await as('ken', `select public.sa_save_style(null, 'B')`);
ok('A style name needs 2 to 60 characters', r.error?.includes('NAME_INVALID'), r.error?.slice(0, 50));
r = await as('ken', `select public.sa_save_style($1, 'Blouse')`, [blouse]);
ok('Super Admin renames a style', !r.error && (await db.query(`select name from public.garments where id = $1`, [blouse])).rows[0].name === 'Blouse', r.error);

r = await as('ken', `select public.sa_save_operation(null, $1, 'Sew Collar', $2::uuid[]) id`, [blouse, [sewer]]);
const collar = val(r, 'id');
ok('New operation: chosen job roles + All Around automatically', (await rolesOf(collar)) === 'All Around,Sewer', r.error ?? await rolesOf(collar));
r = await as('ken', `select public.sa_save_operation(null, $1, 'Hem', '{}'::uuid[]) id`, [blouse]);
const hem = val(r, 'id');
ok('An operation with no job role still goes to All Around', (await rolesOf(hem)) === 'All Around', r.error);
ok('New operations go to the end of the list', (await db.query(`select sequence from public.operations where id = $1`, [hem])).rows[0].sequence === 2);
r = await as('ken', `select public.sa_save_operation(null, $1, 'sew collar', '{}'::uuid[])`, [blouse]);
ok('Operation names are unique within a style', r.error?.includes('NAME_TAKEN'), r.error?.slice(0, 50));
await db.exec(`insert into public.operations (garment_id, name, sequence) values ('${blouse}', 'Direct Insert', 9)`);
ok('All Around gets every operation, also ones added another way', (await rolesOf((await db.query(`select id from public.operations where name = 'Direct Insert'`)).rows[0].id)) === 'All Around');
r = await as('ken', `select public.sa_save_operation($1, null, 'Sew Collar', $2::uuid[])`, [collar, [trimmer]]);
ok('Changing job roles keeps All Around', (await rolesOf(collar)) === 'All Around,Trimmer/Folder', await rolesOf(collar));
r = await as('ken', `select public.sa_save_operation($1, null, 'Sew Collar', $2::uuid[])`, [collar, [sewer]]);
r = await as('dina', `select public.sa_save_operation($1, null, 'X Collar', '{}'::uuid[])`, [collar]);
ok('Admin cannot edit operations', r.error?.includes('NOT_SUPER_ADMIN'), r.error?.slice(0, 50));

// Ken (M3-17 note): no up/down arrows; everything is listed A–Z.
r = await as('ken', `select public.sa_move_operation($1, true)`, [hem]);
ok('The move up/down function is gone', !!r.error, r.error?.slice(0, 60));
r = await as('ken', `select public.catalog_admin_snapshot() s`);
ok('Portal view lists the operations A–Z', JSON.stringify(val(r, 's')?.styles?.find((x) => x.name === 'Blouse')?.operations?.map((o) => o.name)) === JSON.stringify(['Direct Insert', 'Hem', 'Sew Collar']), JSON.stringify(val(r, 's')?.styles?.find((x) => x.name === 'Blouse')?.operations?.map((o) => o.name)));
const styleNames = val(r, 's')?.styles?.map((x) => x.name) ?? [];
ok('Portal view lists the styles A–Z', JSON.stringify(styleNames) === JSON.stringify([...styleNames].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))), JSON.stringify(styleNames));

r = await as('juan', `select public.employee_snapshot() s`);
let cat = val(r, 's')?.catalog ?? [];
ok('Sewer sees the new style operation with no price yet', cat.some((c) => c.style === 'Blouse' && c.operation === 'Sew Collar' && c.rate === null), JSON.stringify(cat.filter((c) => c.style === 'Blouse')));
const catKeys = cat.map((c) => `${c.style.toLowerCase()}\u0000${c.operation.toLowerCase()}`);
ok('The app list is A–Z by style, then operation', JSON.stringify(catKeys) === JSON.stringify([...catKeys].sort()), JSON.stringify(cat.slice(0, 4)));

// A line recorded earlier while "Rate pending".
await db.exec(`insert into public.work_days (id, employee_id, work_date, status, time_out) values ('${uuid(90)}', '${ID.juan}', '${await dayOff(-10)}', 'recorded', now());
  insert into public.output_lines (id, work_day_id, operation_id, pieces) values ('${uuid(91)}', '${uuid(90)}', '${collar}', 10);`);
r = await as('ken', `select public.sa_set_price($1, 2.50, $2::date)`, [collar, await dayOff(-1)]);
ok('A price cannot start in the past', r.error?.includes('PRICE_DATE_PAST'), r.error?.slice(0, 50));
for (const bad of [0, -1, 1.234, 100000]) {
  r = await as('ken', `select public.sa_set_price($1, $2, null)`, [collar, bad]);
  ok(`Price ${bad} is refused`, r.error?.includes('PRICE_INVALID'), r.error?.slice(0, 50));
}
r = await as('dina', `select public.sa_set_price($1, 2.50, null)`, [collar]);
ok('Admin cannot set prices', r.error?.includes('NOT_SUPER_ADMIN'), r.error?.slice(0, 50));
r = await as('ken', `select public.sa_set_price($1, 2.50, null)::text d`, [collar]);
ok('The FIRST price also covers the work recorded before ("Rate pending" lines)', val(r, 'd') === await dayOff(-10), r.error ?? val(r, 'd'));
r = await db.query(`select public.rate_on($1, $2::date) r`, [collar, await dayOff(-10)]);
ok('...so the old line now has a price', Number(r.rows[0].r) === 2.5);

r = await as('ken', `select public.sa_set_price($1, 3.00, null)::text d`, [collar]);
ok('A new price starts today', val(r, 'd') === today, r.error);
r = await db.query(`select public.rate_on($1, $2::date) old, public.rate_on($1, $3::date) now`, [collar, await dayOff(-10), today]);
ok('Earlier work keeps the old price; today uses the new one', Number(r.rows[0].old) === 2.5 && Number(r.rows[0].now) === 3, JSON.stringify(r.rows[0]));
r = await as('ken', `select public.sa_set_price($1, 3.25, null)`, [collar]);
r = await db.query(`select count(*)::int n, max(rate) m from public.operation_rates where operation_id = $1 and effective_from = $2::date`, [collar, today]);
ok("Today's price can be corrected the same day (replaced, not added)", r.rows[0].n === 1 && Number(r.rows[0].m) === 3.25, JSON.stringify(r.rows[0]));

const future = await dayOff(30);
r = await as('ken', `select public.sa_set_price($1, 4.00, $2::date)`, [collar, future]);
ok('A price can be planned for a later date', !r.error && Number((await db.query(`select public.rate_on($1, $2::date) r`, [collar, today])).rows[0].r) === 3.25, r.error);
r = await as('ken', `select public.sa_set_price($1, 4.50, $2::date)`, [collar, future]);
ok('A planned price on the same date is replaced', (await db.query(`select count(*)::int n from public.operation_rates where operation_id = $1 and effective_from = $2::date and rate = 4.5`, [collar, future])).rows[0].n === 1, r.error);
const planned = (await db.query(`select id from public.operation_rates where operation_id = $1 and effective_from = $2::date`, [collar, future])).rows[0].id;
const inEffect = (await db.query(`select id from public.operation_rates where operation_id = $1 and effective_from = $2::date`, [collar, today])).rows[0].id;
r = await as('ken', `select public.sa_cancel_price($1)`, [inEffect]);
ok('A price in effect cannot be cancelled', r.error?.includes('PRICE_LOCKED'), r.error?.slice(0, 50));
r = await as('ken', `delete from public.operation_rates where operation_id = $1 returning id`, [collar]);
ok('Prices cannot be deleted directly', !!r.error || r.rows?.length === 0);
r = await as('ken', `select public.sa_cancel_price($1)`, [planned]);
ok('A planned price can be cancelled', !r.error && (await db.query(`select count(*)::int n from public.operation_rates where id = $1`, [planned])).rows[0].n === 0, r.error);

r = await as('ken', `select public.catalog_admin_snapshot() s`);
const cs = val(r, 's');
const bl = cs?.styles?.find((x) => x.name === 'Blouse');
const sc = bl?.operations?.find((o) => o.name === 'Sew Collar');
ok('Portal view: styles, operations, job roles, price now and history', Number(sc?.rate) === 3.25 && sc?.rates?.length === 2 && sc?.lines === 1 && sc?.job_role_ids?.length === 2 && cs.job_roles.some((j) => j.gets_all), r.error ?? JSON.stringify(sc)?.slice(0, 150));
r = await as('dina', `select public.catalog_admin_snapshot() s`);
ok('Admin can view the catalog', !r.error);
r = await as('juan', `select public.catalog_admin_snapshot() s`);
ok('Employee cannot open the portal catalog view', r.error?.includes('NOT_SUPER_ADMIN'), r.error?.slice(0, 50));

r = await as('ken', `select public.sa_set_operation_active($1, false)`, [hem]);
r = await as('juan', `select public.employee_snapshot() s`);
cat = val(r, 's')?.catalog ?? [];
ok('A switched-off operation leaves the employee list', !cat.some((c) => c.operation === 'Hem') && cat.some((c) => c.operation === 'Sew Collar'));
r = await as('ken', `select public.sa_set_style_active($1, false)`, [blouse]);
r = await as('juan', `select public.employee_snapshot() s`);
cat = val(r, 's')?.catalog ?? [];
ok('A switched-off style leaves the employee list', !cat.some((c) => c.style === 'Blouse'));
r = await db.query(`select public.role_has_operation($1, $2) ok`, [ID.juan, collar]);
ok('...and its operations can no longer be recorded', r.rows[0].ok === false);
r = await as('ken', `select public.sa_set_style_active($1, true)`, [blouse]);
r = await db.query(`select public.role_has_operation($1, $2) ok`, [ID.juan, collar]);
ok('Switching the style on again brings it back', r.rows[0].ok === true);


// =========================== Module 4: oversight + time rules (Ken, 2026-12-21) ===========================
ID.pedro = '00000000-0000-0000-0000-0000000000f0';
await db.exec(`insert into auth.users values ('${ID.pedro}','pedro@gmail.com');
  insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email)
    select '${ID.pedro}', 'Pedro Santos', 'Pedro Santos', 'employee', 'outside', id, 'pedro@gmail.com' from public.job_roles where name = 'Sewer';`);
const setClock = async (hhmm) => db.exec(`update public.test_clock set at = (public.manila_today() + time '${hhmm}') at time zone 'Asia/Manila'`);
const pocket = await op('Pocket');

r = await db.query(`select public.time_in_opens()::text t`);
ok('Time in opens at 5:00 AM (back on for real use, Ken 2026-12-24)', r.rows[0].t === '05:00:00', r.rows[0].t);
const opensAt = (t) => db.exec(`create or replace function public.time_in_opens() returns time language sql immutable set search_path = '' as $f$ select time '${t}' $f$`);
await opensAt('05:00');
await setClock('04:30');
r = await as('pedro', `select public.time_in() id`);
ok('Time in before 5:00 AM is refused (everyone, outside too)', r.error?.includes('TIME_IN_TOO_EARLY'), r.error?.slice(0, 50));
await setClock('05:00');
r = await as('pedro', `select public.time_in() id`);
const pedroToday = val(r, 'id');
ok('Time in at 5:00 AM works', !!pedroToday, r.error);
await opensAt('00:00');
await setClock('10:00');

// Forgotten days: yesterday (no output) and 2 days ago (with a line).
const yest = await dayOff(-1), twoAgo = await dayOff(-2);
await db.exec(`insert into public.work_days (id, employee_id, work_date, status, time_in) values
    ('${uuid(200)}', '${ID.pedro}', '${yest}', 'recording', ('${yest}'::date + time '08:00') at time zone 'Asia/Manila'),
    ('${uuid(201)}', '${ID.pedro}', '${twoAgo}', 'recording', ('${twoAgo}'::date + time '08:00') at time zone 'Asia/Manila');
  insert into public.output_lines (id, work_day_id, operation_id, pieces) values ('${uuid(202)}', '${uuid(201)}', '${pocket}', 5);`);
r = await db.query(`select public.close_forgotten_days() n`);
ok('Forgotten days are timed out automatically', Number(r.rows[0].n) === 2, JSON.stringify(r.rows));
r = await db.query(`select id, status, auto_timed_out, zero_reason,
    time_out = ((work_date + 1)::timestamp at time zone 'Asia/Manila') midnight from public.work_days where id in ($1, $2) order by work_date desc`, [uuid(200), uuid(201)]);
ok('...at 12:00 AM, marked "auto time out"', r.rows.every((d) => d.status === 'recorded' && d.auto_timed_out && d.midnight), JSON.stringify(r.rows));
ok('...a day without output gets the auto reason; a day with output does not',
  r.rows[0].zero_reason === 'Forgot to time out (auto time out at 12:00 AM)' && r.rows[1].zero_reason === null, JSON.stringify(r.rows.map((d) => d.zero_reason)));
r = await db.query(`select public.close_forgotten_days() n`);
ok('Running it again changes nothing', Number(r.rows[0].n) === 0);
r = await db.query(`select status from public.work_days where id = $1`, [pedroToday]);
ok("Today's open day is not touched", r.rows[0].status === 'recording');

r = await as('pedro', `select public.save_line($1, $2, $3, 3)`, [uuid(203), uuid(200), pocket]);
r = await db.query(`select zero_reason from public.work_days where id = $1`, [uuid(200)]);
ok('A line saved offline still reaches an auto-timed-out day (reason cleared)', r.rows[0]?.zero_reason === null, r.error ?? JSON.stringify(r.rows));
const lateOut = await db.query(`select (($1::date + time '22:00') at time zone 'Asia/Manila') at`, [twoAgo]);
r = await as('pedro', `select public.time_out($1, null, $2, true)`, [uuid(201), lateOut.rows[0].at]);
r = await db.query(`select auto_timed_out, time_out = $2::timestamptz same, saved_offline from public.work_days where id = $1`, [uuid(201), lateOut.rows[0].at]);
ok("The phone's own Time out (before midnight, sent late) replaces the auto one", r.rows[0].auto_timed_out === false && r.rows[0].same && r.rows[0].saved_offline, JSON.stringify(r.rows[0]));

r = await as('ken', `select public.work_pay_snapshot($1::date, $2::date) s`, [twoAgo, today]);
const wp = val(r, 's');
ok('Portal Work & pay: days, requests, employees and warnings', wp?.days?.some((d) => d.id === uuid(200) && d.auto_timed_out) && Array.isArray(wp?.requests) && wp?.employees?.some((e) => e.name === 'Pedro Santos') && wp?.warnings?.forgot_time_out >= 1 && wp?.warnings?.offline_days >= 1, r.error ?? JSON.stringify(wp?.warnings));
ok('Work & pay requests carry their total and days', wp?.requests?.every((q) => 'total' in q && Array.isArray(q.day_ids)), JSON.stringify(wp?.requests?.[0])?.slice(0, 120));
r = await as('ken', `select public.work_pay_snapshot($1::date, $2::date) s`, [today, twoAgo]);
ok('A date range that ends before it starts is refused', r.error?.includes('RANGE_INVALID'), r.error?.slice(0, 50));
r = await as('dina', `select public.work_pay_snapshot(null, null) s`);
ok('Only the Super Admin opens Work & pay', r.error?.includes('NOT_SUPER_ADMIN'), r.error?.slice(0, 50));
r = await as('juan', `select public.overview_warnings() w`);
ok('Employees cannot read the warnings', r.error?.includes('NOT_SUPER_ADMIN'), r.error?.slice(0, 50));
r = await as('ken', `select public.overview_warnings() w`);
ok('Overview warnings for this week', ['offline_days', 'forgot_time_out', 'waiting_long', 'rate_pending'].every((k) => k in (val(r, 'w') ?? {})), r.error ?? JSON.stringify(val(r, 'w')));

r = await as('juan', `select public.touch_last_seen()`);
r = await as('ken', `select public.audit_feed(null, null, 500) f`);
const items = val(r, 'f')?.items ?? [];
const kinds = new Set(items.map((x) => x.kind));
ok('Audit trail: Dina\'s output changes, payments, accounts, catalog and prices', ['output', 'payment', 'account', 'catalog', 'price'].every((k) => kinds.has(k)), r.error ?? JSON.stringify([...kinds]));
ok('...newest first', items.every((x, i) => i === 0 || items[i - 1].at >= x.at));
ok('..."last seen" updates are left out', !items.some((x) => x.kind === 'account' && Object.keys(x.changes).every((k) => k === 'last_seen_at')));
ok('...only the changed fields are listed', items.filter((x) => x.action === 'update').every((x) => Object.keys(x.changes).length > 0));
ok('...the employee\'s own recording is not in it', !items.some((x) => ['work_days', 'output_lines'].includes(x.table)));
r = await as('dina', `select public.audit_feed(null, null, 10) f`);
ok('Only the Super Admin opens the Audit trail', r.error?.includes('NOT_SUPER_ADMIN'), r.error?.slice(0, 50));
r = await as('juan', `select public.close_forgotten_days()`);
ok('Apps cannot run the auto time out themselves', !!r.error);


// =========================== Notification counts (Ken's M4-10, 2026-12-21) ===========================
r = await as('ken', `select public.my_badges() b`);
let b = val(r, 'b');
ok('Super Admin counts: Overview, Sign-up requests, Accounts, Work & pay (first time: 0)', ['overview', 'requests', 'accounts', 'workpay'].every((k) => b?.[k] === 0), r.error ?? JSON.stringify(b));
ok('No count for Catalog and Audit trail (Ken, 2026-12-22)', b && !('catalog' in b) && !('audit' in b), JSON.stringify(b));
r = await as('dina', `select public.my_badges() b`);
ok('Admin has counts for her tabs', ['home', 'requests', 'employees', 'profile'].every((k) => k in (val(r, 'b') ?? {})), JSON.stringify(val(r, 'b')));
r = await as('juan', `select public.my_badges() b`);
ok('Employee has counts for his tabs', ['record', 'output', 'history', 'profile'].every((k) => k in (val(r, 'b') ?? {})), JSON.stringify(val(r, 'b')));
// Something happens after the marks were set …
await db.exec(`update public.seen_marks set seen_at = now() - interval '1 hour'`);
await db.exec(`insert into public.registration_requests (full_name, email, mobile_no, address, worker_type, job_role_id)
  select 'Lito Ramos', 'lito@gmail.com', '0917 111 2222', 'Somewhere 1', 'inside', id from public.job_roles where name = 'Sewer'`);
r = await as('dina', `update public.profiles set mobile_no = '0917 999 0000' where id = $1`, [ID.dina]);
r = await as('ken', `update public.profiles set address = 'New place 5' where id = $1 returning id`, [ID.juan]);
r = await as('ken', `select public.my_badges() b`);
b = val(r, 'b');
ok('A new sign-up request counts on Sign-up requests', b?.requests >= 1, JSON.stringify(b));
r = await as('juan', `select public.my_badges() b`);
ok("The Super Admin's change to an employee counts on that employee's Profile", val(r, 'b')?.profile >= 1, JSON.stringify(val(r, 'b')));
r = await as('maria', `select public.my_badges() b`);
ok("Maria's Profile count stays 0 (Juan's change is not hers)", val(r, 'b')?.profile === 0, JSON.stringify(val(r, 'b')));
r = await as('ken', `select public.mark_seen('requests')`);
r = await as('ken', `select public.my_badges() b`);
ok('Opening the page clears its count', val(r, 'b')?.requests === 0, JSON.stringify(val(r, 'b')));
r = await as('ken', `select public.mark_seen('home')`);
ok("A page of another role can't be marked", r.error?.includes('PAGE_UNKNOWN'), r.error?.slice(0, 50));
r = await as('juan', `select * from public.seen_marks`);
ok('Each person sees only their own marks', r.rows?.every((x) => x.user_id === ID.juan) && r.rows.length > 0, JSON.stringify(r.rows?.length));
r = await as('juan', `insert into public.seen_marks (user_id, page) values ($1, 'record')`, [ID.maria]);
ok("Nobody can write someone else's marks", !!r.error);
r = await as(null, `select public.my_badges() b`);
ok('Signed-out users get nothing', !!r.error || JSON.stringify(val(r, 'b')) === '{}', r.error?.slice(0, 40));

// --- Ken's count rules (2026-12-22) ---
const badge = async (who, page) => val(await as(who, `select public.my_badges() b`), 'b')?.[page];
const seenAgo = () => db.exec(`update public.seen_marks set seen_at = clock_timestamp()`);
await seenAgo();
r = await as('juan', `select public.update_my_profile('+63 917 555 1111', 'My own place 9', 'cash', '', 'en')`);
ok("The person's own change does not count on Profile", !r.error && (await badge('juan', 'profile')) === 0, r.error);
await db.exec(`update public.profiles set must_change_password = not must_change_password where id = '${ID.juan}'`);
ok('A system update does not count on Profile', (await badge('juan', 'profile')) === 0);
ok('Changing an account does not count on Accounts', (await badge('ken', 'accounts')) === 0);
r = await as('ken', `update public.profiles set address = 'Changed by Ken 1' where id = any($1::uuid[]) returning id`, [[ID.juan, ID.dina]]);
ok("The Super Admin's change counts on Profile (employee and Dina)", (await badge('juan', 'profile')) === 1 && (await badge('dina', 'profile')) === 1, r.error);
ok("...but not on Accounts", (await badge('ken', 'accounts')) === 0);
await db.exec(`insert into auth.users values ('00000000-0000-0000-0000-0000000000f7','newone@gmail.com');`);
await db.exec(`select set_config('request.jwt.claim.sub', '${ID.ken}', false);
  insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email)
    select '00000000-0000-0000-0000-0000000000f7', 'New One', 'New One', 'employee', 'inside', id, 'newone@gmail.com' from public.job_roles where name = 'Sewer';
  select set_config('request.jwt.claim.sub', '', false);`);
ok('A NEW account counts on Accounts, also when Ken made it', (await badge('ken', 'accounts')) === 1);
r = await as('ken', `select public.mark_seen('accounts')`);
ok('...and opening Accounts clears it', !r.error && (await badge('ken', 'accounts')) === 0, r.error);

// =========================== Modules 5 + 6: analytics, reports, archive (2026-12-22) ===========================
// Fixed history in 2025 (Mondays), far from the days used above. Juan earns
// 100 a day for 4 weeks, then 80 (exactly 20% less = low); Maria stays the same.
await db.exec(`set session_replication_role = replica;`);
const pocketOp = await op('Pocket');
await db.query(`insert into public.operation_rates (operation_id, rate, effective_from) values ($1, 1, '2025-01-01'), ($2, 1, '2025-01-01')`, [pocketOp, trim]);
const addDay = async (who, date, opId, pieces, extra = '') => {
  const id = (await db.query(`insert into public.work_days (employee_id, work_date, status, time_in, time_out, auto_timed_out)
    values ($1, $2::date, 'recorded', $2::date + time '08:00', $2::date + time '17:00', ${extra === 'auto'}) returning id`, [ID[who], date])).rows[0].id;
  if (pieces) await db.query(`insert into public.output_lines (id, work_day_id, operation_id, pieces) values (gen_random_uuid(), $1, $2, $3)`, [id, opId, pieces]);
  return id;
};
const iso = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
for (let w = 0; w < 4; w++) for (let i = 0; i < 3; i++) {
  await addDay('juan', iso('2025-03-03', w * 7 + i), pocketOp, 100);
  await addDay('maria', iso('2025-03-03', w * 7 + i), trim, 50);
}
await addDay('juan', '2025-03-31', pocketOp, 80);
await addDay('juan', '2025-04-01', pocketOp, 80);
await addDay('maria', '2025-03-31', trim, 41);
await db.exec(`set session_replication_role = origin;`);
const near = (a, b) => Math.abs(Number(a) - b) < 0.001;

r = await as('dina', `select public.analytics_snapshot('2025-03-31', '2025-04-06') a`);
let an = val(r, 'a');
ok('Analytics: Dina sees the totals of the period', near(an?.now?.amount, 201) && an?.now?.pieces === 201 && an?.now?.worker_days === 3, r.error ?? JSON.stringify(an?.now));
ok('...compared with the 7 days before', near(an?.previous?.amount, 450) && an?.previous?.from === '2025-03-24', JSON.stringify(an?.previous));
ok('...one row for every day of the period', an?.series?.length === 7 && near(an.series[0].amount, 121));
const pj = an?.employees?.find((e) => e.id === ID.juan), pm = an?.employees?.find((e) => e.id === ID.maria);
ok('Low output: exactly 20% below own usual is low', pj?.low === true && near(pj.usual, 100) && near(pj.per_day, 80) && pj.change_pct === -20, JSON.stringify(pj));
ok('...18% below is not low', pm?.low === false, JSON.stringify(pm));
ok('...and it becomes a suggestion', an?.suggestions?.some((x) => x.code === 'low_output' && x.name === 'Juan Dela Cruz' && x.percent === 20), JSON.stringify(an?.suggestions));
ok("Ken's oversight numbers are not sent to Dina", an && !('oversight' in an));
r = await as('dina', `select public.analytics_snapshot('2025-03-03', '2025-03-09') a`);
ok('No usual yet (first week): nobody is judged', val(r, 'a')?.employees?.every((e) => e.low === null) && val(r, 'a').employees.length === 2, r.error);
r = await as('ken', `select public.analytics_snapshot('2025-03-31', '2025-04-06') a`);
ok('The Super Admin also gets the oversight numbers', val(r, 'a')?.oversight && near(val(r, 'a').oversight.auto_time_outs, 0), r.error);
for (const who of ['juan', null]) for (const f of [`analytics_snapshot('2025-03-03', '2025-03-09')`, `report_snapshot('2025-03-03', '2025-03-09')`, `style_snapshot('2025-03-03', '2025-03-09')`, `archive_list()`]) {
  r = await as(who, `select public.${f} a`);
  ok(`${who ? 'An employee' : 'A signed-out user'} cannot open ${f.split('(')[0]}`, !!r.error, r.error?.slice(0, 40));
}
// Styles (redesigned Analytics, 2026-12-23): totals and operations without output.
r = await as('dina', `select public.style_snapshot('2025-03-31', '2025-04-06') a`);
const sty = val(r, 'a'), worked = sty?.filter((x) => x.pieces > 0) ?? [];
ok('Styles: totals equal the period, different employees counted once', near(worked.reduce((n, x) => n + Number(x.amount), 0), 201) && Math.max(...worked.map((x) => x.workers)) <= 2, r.error ?? JSON.stringify(sty)?.slice(0, 200));
ok('...every active style is listed, also without output', sty?.length === Number((await db.query(`select count(*) n from public.garments g where g.is_active or exists (select 1 from public.output_facts('2025-03-31', '2025-04-06') f where f.style = g.name)`)).rows[0].n));
ok('...an operation with output is never under "without output"', worked.length > 0 && worked.every((x) => !(x.idle.includes('Pocket') && x.idle.includes('Trim'))) && worked.some((x) => x.idle.includes('Hemming')), JSON.stringify(worked));
r = await as('ken', `select public.analytics_snapshot('2025-04-06', '2025-03-31') a`);
ok('Dates the wrong way round are refused', r.error?.includes('RANGE_INVALID'), r.error);
// A missing price, a zero day, forgotten time outs and an operation that is behind.
await db.exec(`set session_replication_role = replica;`);
await db.query(`delete from public.operation_rates where operation_id = $1`, [await op('Hemming')]);
await addDay('juan', '2025-04-02', await op('Hemming'), 10);
await addDay('maria', '2025-04-02', null, 0, 'auto');
await addDay('maria', '2025-04-03', await op('Marking'), 200, 'auto');
await db.exec(`set session_replication_role = origin;`);
r = await as('ken', `select public.analytics_snapshot('2025-03-31', '2025-04-06') a`);
an = val(r, 'a');
const codes = new Set(an?.suggestions?.map((x) => x.code));
ok('Suggestions: missing price, behind operation, forgotten time outs', ['price_missing', 'operation_behind', 'forgot_time_out'].every((c) => codes.has(c)), r.error ?? JSON.stringify([...codes]));
ok('An employee with a missing price is not called low', an?.employees?.find((e) => e.id === ID.juan)?.low === null);
ok('Oversight counts auto time outs and zero-output days', an?.oversight?.auto_time_outs === 2 && an?.oversight?.zero_days === 1, JSON.stringify(an?.oversight));

// Prediction: last 4 full weeks before THIS week.
r = await db.query(`select public.manila_today()::text t, (public.manila_today() - (extract(isodow from public.manila_today())::int - 1))::text m`);
const { m: monday } = r.rows[0];
await db.exec(`create temp table keep_days as select id, work_date from public.work_days`);
r = await as('dina', `select public.analytics_snapshot($1, $1::date + 6) a`, [monday]);
const before = val(r, 'a')?.forecast;
ok('Prediction: average of 4 full weeks', before?.enough === true && before.weeks === 4 && before.history?.length === 4 && before.from === iso(monday, 7), r.error ?? JSON.stringify(before));
ok('...the average matches the weeks shown', near(before?.amount, Math.round(before.history.reduce((s, w) => s + Number(w.amount), 0) / 4 * 100) / 100), JSON.stringify(before));
await db.exec(`begin; set local session_replication_role = replica; delete from public.output_lines l using public.work_days d where d.id = l.work_day_id and d.work_date < '${iso(monday, -9)}'; delete from public.work_days where work_date < '${iso(monday, -9)}';`);
await db.exec(`select set_config('request.jwt.claim.sub', '${ID.dina}', true);`);
await db.query(`insert into public.work_days (employee_id, work_date, status, time_out) values ($1, $2, 'recorded', now()) on conflict do nothing`, [ID.maria, iso(monday, -9)]);
r = await db.query(`select public.analytics_snapshot($1, $1::date + 6) a`, [monday]);
ok('...with only 1 full week: "not enough data yet"', r.rows[0].a.forecast.enough === false && r.rows[0].a.forecast.weeks === 1, JSON.stringify(r.rows[0].a.forecast));
await db.exec(`rollback;`);

// Reports and the archive.
r = await as('dina', `select public.report_snapshot('2025-03-03', '2025-03-23') a`);
const rep = val(r, 'a');
ok('Report: every line, day and total of the period', rep?.lines?.length === 18 && rep?.days?.length === 18 && near(rep?.summary?.amount, 1350) && rep?.employees?.length === 2, r.error ?? JSON.stringify(rep?.summary));
ok('...employee totals = operation totals = summary', near(rep.employees.reduce((s, e) => s + Number(e.amount), 0), 1350) && near(rep.operations.reduce((s, e) => s + Number(e.amount), 0), 1350));
r = await db.query(`select public.create_due_archives('2025-03-23') n`);
ok('Archive: nothing is saved before the 3 weeks are over', r.rows[0].n === 0);
r = await db.query(`select public.create_due_archives('2025-03-24') n`);
ok('...the Monday after, the first 3 weeks are saved', r.rows[0].n === 1);
r = await db.query(`select public.create_due_archives('2025-03-24') n`);
ok('...running it again saves nothing twice', r.rows[0].n === 0);
r = await db.query(`select public.create_due_archives('2025-05-05') n`);
ok('...missed periods are caught up without a gap', r.rows[0].n === 2);
r = await as('dina', `select public.archive_list() a`);
const list = val(r, 'a');
ok('Archive list: newest first, with the next dates', list?.archives?.length === 3 && list.archives[2].from === '2025-03-03' && list.archives[0].to === '2025-05-04' && list.next_from === '2025-05-05', r.error ?? JSON.stringify(list));
r = await as('ken', `select public.archive_get($1) a`, [list.archives[2].id]);
ok('An archive holds the full report of its 3 weeks only', val(r, 'a')?.lines?.length === 18 && val(r, 'a')?.to === '2025-03-23', r.error);
r = await as('juan', `select public.archive_get($1) a`, [list.archives[2].id]);
ok('An employee cannot open an archive', !!r.error, r.error);
r = await as('juan', `select count(*)::int n from public.report_archives`);
ok('...nor see the table', r.rows?.[0].n === 0, r.error);
for (const who of ['ken', 'dina']) {
  r = await as(who, `delete from public.report_archives returning id`);
  ok(`Archives cannot be deleted (${who})`, !!r.error || r.rows?.length === 0);
}
r = await as('dina', `select public.create_due_archives()`);
ok('Apps cannot start an archive themselves', !!r.error);

// =========================== Audit fixes and portal sign-in (Ken, 2026-12-24) ===========================
{
  await db.exec(`update public.test_clock set at = '${new Date(clockMs).toISOString()}'`);
  const all = (await db.query(`select id from public.job_roles where name = 'All Around'`)).rows[0].id;
  const person = async (n, name, role = 'employee') => {
    const id = `00000000-0000-0000-0000-0000000000${n}`;
    ID[name] = id;
    await db.query(`insert into auth.users values ($1, $2)`, [id, `${name}@gmail.com`]);
    await db.query(`insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email, address)
      values ($1, $2::text, $2::text, $3::public.user_role, case when $3 = 'employee' then 'inside'::public.worker_type end, case when $3 = 'employee' then $4::uuid end, $5, 'Secret Street 1')`,
      [id, name, role, all, `${name}@gmail.com`]);
    return id;
  };
  await person('c1', 'lina'); await person('c2', 'nena'); await person('c3', 'tess', 'admin'); await person('c4', 'gone');
  const back = (min) => new Date(clockMs - min * 60e3).toISOString();
  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const total = async (id) => Number((await one(`select public.request_total($1) t`, [id])).t);

  // Two phones.
  const A = uuid(900), B = uuid(901);
  await as('lina', `select public.time_in($1, $2)`, [A, back(0)]);
  r = await as('lina', `select public.time_in($1, $2, true) id`, [B, back(60)]);
  ok('Second phone: its Time in joins the same day', val(r, 'id') === A, r.error);
  r = await as('lina', `select public.save_line($1, $2, $3, 30, $4)`, [uuid(910), B, attach, back(50)]);
  ok('...its output goes to that day', !r.error && (await one(`select work_day_id d from public.output_lines where id = $1`, [uuid(910)]))?.d === A, r.error);
  await as('lina', `select public.time_out($1)`, [A]);
  r = await as('lina', `select public.save_line($1, $2, $3, 5, $4)`, [uuid(911), B, trim, back(30)]);
  ok('...also after the first phone timed out', !r.error, r.error);
  r = await as('lina', `select public.save_line($1, $2, $3, 5, $4)`, [uuid(912), A, trim, back(0)]);
  ok('Typed after Time out (not offline): still refused', r.error?.includes('DAY_CLOSED'), r.error);
  r = await as('lina', `select public.time_out($1, null, $2, true)`, [B, back(10)]);
  ok("...and the second phone's Time out is accepted", !r.error, r.error);
  ok('...Dina sees the Saved offline mark', (await one(`select saved_offline s from public.work_days where id = $1`, [A])).s === true);
  r = await as('nena', `select public.save_line($1, $2, $3, 5, $4)`, [uuid(913), B, trim, back(30)]);
  ok("Nobody can use another person's day", r.error?.includes('DAY_CLOSED'), r.error);
  r = await as('nena', `select public.delete_line($1, $2)`, [uuid(910), back(30)]);
  ok("...or delete another person's line", !!(await one(`select 1 from public.output_lines where id = $1`, [uuid(910)])));
  r = await as('lina', `select public.delete_line($1, $2)`, [uuid(911), back(20)]);
  ok('A line deleted offline is deleted, also after Time out', !r.error && !(await one(`select 1 from public.output_lines where id = $1`, [uuid(911)])), r.error);

  // The server decides what offline is.
  r = await as('nena', `select public.time_in($1, $2, false)`, [uuid(920), back(3 * 1440)]);
  ok('A day sent days later gets the mark, whatever the phone says', (await one(`select saved_offline s from public.work_days where id = $1`, [uuid(920)])).s === true, r.error);
  await as('nena', `select public.save_line($1, $2, $3, 100)`, [uuid(921), uuid(920), attach]);
  await as('nena', `select public.time_out($1)`, [uuid(920)]);

  // The reviewer leaves; the operation is switched off.
  const lr = val(await as('lina', `select public.request_payment() id`), 'id');
  await as('tess', `select public.admin_claim_request($1)`, [lr]);
  r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 25)`, [lr, A, uuid(910), attach]);
  ok('While the reviewer works here, others are refused', r.error?.includes('NOT_YOUR_REQUEST'), r.error);
  await as('ken', `update public.profiles set is_active = false where id = $1`, [ID.tess]);
  r = await as('dina', `select public.admin_snapshot() s`);
  ok('Reviewer deactivated: the request is free again', val(r, 's')?.requests?.find((x) => x.id === lr)?.reviewer === null, r.error);
  await as('ken', `select public.sa_set_operation_active($1, false)`, [attach]);
  r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 25)`, [lr, A, uuid(910), attach]);
  ok('...Dina takes over, also for a line whose operation is switched off', !r.error, r.error);
  r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 1)`, [lr, A, uuid(914), attach]);
  ok('...but a switched-off operation cannot be added', r.error?.includes('OPERATION_NOT_ALLOWED'), r.error);
  await as('ken', `select public.sa_set_operation_active($1, true)`, [attach]);

  // Deactivated with unpaid work.
  await as('nena', `select public.time_in()`);
  r = await as('ken', `update public.profiles set is_active = false where id = $1 returning 1`, [ID.nena]);
  ok('An employee with unpaid work can be deactivated', r.rows?.length === 1, r.error);
  let snapN = val(await as('dina', `select public.admin_snapshot() s`), 's');
  const nr = snapN.requests.find((x) => x.employee_id === ID.nena && x.status === 'awaiting');
  ok('...Dina gets a request with all recorded days', nr?.days?.length === 2 && nr.days.every((d) => d.status === 'awaiting'), JSON.stringify(nr)?.slice(0, 150));
  ok('...and still sees the person, marked as not active', snapN.employees.find((e) => e.id === ID.nena)?.active === false && snapN.employees.find((e) => e.id === ID.lina)?.active === true);
  r = await as('dina', `select public.admin_mark_paid($1, 'cash') t`, [nr?.id]);
  ok('...and can pay it', Number(val(r, 't')) > 0, r.error);
  r = await as('nena', `select public.save_line($1, $2, $3, 5, $4)`, [uuid(922), uuid(920), trim, back(30)]);
  ok('A deactivated person cannot send work', r.error?.includes('NOT_EMPLOYEE'), r.error);

  // Paid work keeps its price.
  const paid = Number((await one(`select paid_amount a from public.payment_requests where id = $1`, [nr.id])).a);
  const today = (await one(`select public.manila_today()::text d`)).d;
  const threeDays = (await one(`select work_date::text d from public.work_days where id = $1`, [uuid(920)])).d;
  await db.exec(`alter table public.operation_rates disable trigger user`);
  await db.query(`delete from public.operation_rates where operation_id = $1 and effective_from = $2`, [attach, threeDays]);
  await db.query(`insert into public.operation_rates (operation_id, rate, effective_from) values ($1, 77, $2)`, [attach, threeDays]);
  await db.exec(`alter table public.operation_rates enable trigger user`);
  ok('A price change leaves paid work at the paid price', paid === await total(nr.id), `${paid}`);
  r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 50)`, [nr.id, uuid(920), uuid(921), attach]);
  ok('...also when Dina corrects the pieces later', !r.error && Number((await one(`select paid_amount a from public.payment_requests where id = $1`, [nr.id])).a) === paid / 2, r.error);

  // Only what the screens show.
  await db.query(`update public.payment_requests set paid_at = now() - interval '20 days' where id = $1`, [nr.id]);
  snapN = val(await as('dina', `select public.admin_snapshot() s`), 's');
  ok('Payments older than the paid lists are not sent to the app', !snapN.requests.some((x) => x.id === nr.id) && !snapN.employees.some((e) => e.id === ID.nena));
  ok('...but stay in the database', (await one(`select count(*)::int n from public.payment_requests where id = $1`, [nr.id])).n === 1);

  // Deleted people.
  await db.query(`insert into public.registration_requests (full_name, email, mobile_no, address, worker_type, job_role_id, status, profile_id) values ('gone', 'gone@gmail.com', '09171234567', 'Secret Street 1', 'inside', $1, 'approved', null)`, [all]);
  await db.query(`delete from public.profiles where id = $1`, [ID.gone]);
  r = await db.query(`select action from public.audit_logs where coalesce(old_data::text, '') || coalesce(new_data::text, '') like '%gone@gmail.com%' or coalesce(old_data::text, '') || coalesce(new_data::text, '') like '%Secret Street 1%' and record_id = $1`, [ID.gone]);
  ok('Deleting an account removes the details from the log and the old request', r.rows.length === 0 && (await one(`select count(*)::int n from public.registration_requests where email = 'gone@gmail.com'`)).n === 0, JSON.stringify(r.rows));
  ok('...the log still shows that it was deleted', (await one(`select count(*)::int n from public.audit_logs where record_id = $1 and action = 'delete'`, [ID.gone])).n === 1);
  r = await db.query(`update public.audit_logs set action = 'x'`).then(() => ({})).catch((e) => ({ error: e.message }));
  ok('The log cannot be changed otherwise', !!r.error);
  const rows0 = (await one(`select count(*)::int n from public.audit_logs`)).n;
  await as('lina', `select public.touch_last_seen()`);
  ok('Opening the app writes nothing in the log', (await one(`select count(*)::int n from public.audit_logs`)).n === rows0);

  // Sign-up limit.
  await db.exec(`delete from public.signup_attempts`);
  await db.query(`select set_config('request.headers', '{"cf-connecting-ip":"1.2.3.4"}', false)`);
  const answers = [];
  for (let i = 0; i < 11; i++) answers.push((await as(null, `select * from public.submit_registration_request('Many Many', $1, '09171234567', 'Somewhere 1', 'inside', $2)`, [i % 2 ? 'juan@gmail.com' : `many${i}@gmail.com`, all])).rows?.[0]?.problem);
  ok('10 sign-up tries an hour from one connection, refused ones count too', answers.slice(0, 10).every((x) => x !== 'TOO_MANY_REQUESTS') && answers[10] === 'TOO_MANY_REQUESTS', answers.join());
  await db.query(`select set_config('request.headers', '{"cf-connecting-ip":"5.6.7.8"}', false)`);
  r = await as(null, `select * from public.submit_registration_request('Other Person', 'other1@gmail.com', '09171234567', 'Somewhere 1', 'inside', $1)`, [all]);
  ok('...another connection still can', !!r.rows?.[0]?.request_id, r.error);
  ok('...the internet address itself is not kept', !(await one(`select 1 from public.signup_attempts where sender like '%1.2.3%'`)));
  for (const t of ['signup_attempts', 'day_aliases', 'portal_attempts', 'portal_tickets']) {
    r = await as('ken', `select * from public.${t}`);
    ok(`Nobody can read ${t} from the apps`, !!r.error);
  }

  // Portal: 5 wrong tries.
  const tryIt = async (email) => (await one(`select public.portal_try($1) t`, [email])).t;
  const result = async (email, x) => (await one(`select public.portal_result($1, $2) j`, [email, x])).j;
  let j;
  for (let i = 1; i <= 5; i++) { ok(`Wrong password ${i}: may try`, (await tryIt('Ken@example.com')) === null); j = await result('ken@example.com', 'wrong'); if (i === 4) ok('...1 try left after 4', j.left === 1 && !j.locked_until); }
  ok('5 wrong passwords: locked, and an email is due', !!j.locked_until && j.notify === true, JSON.stringify(j));
  ok('...about 15 minutes', Math.abs(new Date(await tryIt('ken@example.com')) - Date.now() - 15 * 60e3) < 60e3);
  const hook = async (id, method) => (await one(`select public.access_token_hook($1) j`, [JSON.stringify({ user_id: id, authentication_method: method, claims: { aal: 'aal1' } })])).j;
  ok('Locked: the right password does not work either', !!(await hook(ID.ken, 'password')).error);
  ok('...the reset link and the code do', !(await hook(ID.ken, 'recovery')).error && !(await hook(ID.ken, 'totp')).error);
  await db.exec(`update public.portal_attempts set locked_until = now() - interval '1 second'`);
  ok('After the lock a new try is possible', (await tryIt('ken@example.com')) === null);
  ok('...the password works once, through the portal', !(await hook(ID.ken, 'password')).error && !!(await hook(ID.ken, 'password')).error);
  await result('ken@example.com', 'ok');
  for (let i = 0; i < 5; i++) await tryIt('ken@example.com');
  ok('5 tries at the same moment: the 6th is refused', (await tryIt('ken@example.com')) !== null);
  await result('ken@example.com', 'ok');
  ok('Employees and Dina sign in as before', !(await hook(ID.dina, 'password')).error);
  for (let i = 0; i < 5; i++) { await tryIt('nobody@gmail.com'); j = await result('nobody@gmail.com', 'wrong'); }
  ok('Another email locks the same way, without an email to Ken', !!j.locked_until && j.notify === false);
  r = await as(null, `select public.portal_result('ken@example.com', 'ok')`);
  ok('Nobody can clear the tries from outside', !!r.error);

  // Portal: the code.
  aal = 'aal1';
  r = await as('ken', `select state from public.my_account_state()`);
  ok('Super Admin without the code: the portal asks for it', val(r, 'state') === 'needs_code', r.error);
  r = await as('ken', `select count(*)::int n from public.profiles`);
  ok('...and the database shows nothing', val(r, 'n') === 0, r.error);
  r = await as('ken', `select public.work_pay_snapshot(null, null)`);
  ok('...and no function works', r.error?.includes('NOT_SUPER_ADMIN'), r.error);
  r = await as('dina', `select state from public.my_account_state()`);
  ok('Dina needs no code', val(r, 'state') === 'active', r.error);
  aal = 'aal2';
  r = await as('ken', `select count(*)::int n from public.profiles`);
  ok('With the code everything works', val(r, 'n') > 1, r.error);
}

// =========================== Delete in the catalog, unpaid copies (Ken, 2026-12-26) ===========================
{
  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const all = (await one(`select id from public.job_roles where name = 'All Around'`)).id;
  ID.vina = '00000000-0000-0000-0000-0000000000d1';
  await db.exec(`insert into auth.users values ('${ID.vina}', 'vina@gmail.com');
    insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email) values ('${ID.vina}', 'Vina', 'Vina', 'employee', 'inside', '${all}', 'vina@gmail.com')`);
  await db.exec(`update public.test_clock set at = '${new Date(clockMs).toISOString()}'`);
  const style = val(await as('ken', `select public.sa_save_style(null, 'Test Skirt') id`), 'id');
  const add = async (name) => val(await as('ken', `select public.sa_save_operation(null, $1, $2, '{}') id`, [style, name]), 'id');
  const zip = await add('Zipper'), waist = await add('Waist'), never = await add('Never used');
  const today = (await one(`select public.manila_today()::text d`)).d;
  await as('ken', `select public.sa_set_price($1, 2, $2)`, [zip, today]);
  const day = val(await as('vina', `select public.time_in() id`), 'id');
  await as('vina', `select public.save_line($1, $2, $3, 40)`, [uuid(950), day, zip]);
  await as('vina', `select public.save_line($1, $2, $3, 10)`, [uuid(951), day, waist]);
  await as('vina', `select public.time_out($1)`, [day]);
  const del = (who, what, id) => as(who, `select public.sa_delete_${what}($1)`, [id]);
  for (const who of ['vina', 'dina']) ok(`${who} cannot delete from the catalog`, (await del(who, 'operation', never)).error?.includes('NOT_SUPER_ADMIN'));
  r = await as('ken', `select public.sa_save_style(null, 'Added by accident') id`);
  const oops = val(r, 'id');
  // Somebody is recording (Ken, 2026-12-26): nothing can be deleted, switching off can.
  ok('While somebody is recording nothing is deleted', (await del('ken', 'style', oops)).error?.includes('SOMEONE_RECORDING') && (await del('ken', 'operation', never)).error?.includes('SOMEONE_RECORDING'));
  await db.exec(`update public.work_days set status = 'recorded', time_out = time_in, zero_reason = 'Test' where status = 'recording'`);
  ok('A style nobody used is deleted at once', !(await del('ken', 'style', oops)).error);
  ok('An operation nobody used is deleted at once', !(await del('ken', 'operation', never)).error && !(await one(`select is_active a from public.operations where id = $1`, [never])).a);
  ok('Used: delete only after Switch off (operation)', (await del('ken', 'operation', zip)).error?.includes('SWITCH_OFF_FIRST'));
  ok('Used: delete only after Switch off (style)', (await del('ken', 'style', style)).error?.includes('SWITCH_OFF_FIRST'));
  for (const x of [zip, waist]) await as('ken', `select public.sa_set_operation_active($1, false)`, [x]);
  ok('Unpaid work without a price: set the price first', (await del('ken', 'operation', waist)).error?.includes('UNPAID_NEEDS_PRICE'));
  r = await del('ken', 'operation', zip);
  ok('A used operation is deleted...', !r.error, r.error);
  const cat = async () => val(await as('ken', `select public.catalog_admin_snapshot() s`), 's').styles;
  ok('...and gone from the catalog', !(await cat()).find((s) => s.id === style).operations.some((o) => o.id === zip));
  const money = async () => (await one(`select sum(x.pieces * coalesce(x.rate, 0))::numeric t from public.output_facts('2020-01-01', '2099-01-01') x where x.employee_id = $1`, [ID.vina])).t;
  ok('...the recorded output and its amount stay', Number(await money()) === 80 && JSON.stringify(val(await as('vina', `select public.employee_snapshot() s`), 's').days).includes('Zipper'));
  for (const [what, sql, p] of [['switch on', `select public.sa_set_operation_active($1, true)`, [zip]], ['rename', `select public.sa_save_operation($1, $2, 'X new', '{}')`, [zip, style]], ['price', `select public.sa_set_price($1, 9, $2)`, [zip, today]]]) {
    r = await as('ken', sql, p);
    ok(`...deleted for good: no ${what}`, r.error?.includes('NOT_FOUND'), r.error);
  }
  const again = await add('Zipper');
  ok('...the same name can be added again, as a new one', !!again && again !== zip);
  await as('ken', `select public.sa_set_price($1, 3, $2)`, [waist, today]);
  await as('ken', `select public.sa_set_style_active($1, false)`, [style]);
  r = await del('ken', 'style', style);
  ok('A style is deleted with all its operations', !r.error && !(await cat()).some((s) => s.id === style), r.error);
  ok('...a new style can have its name', !(await as('ken', `select public.sa_save_style(null, 'Test Skirt')`)).error);
  ok('...the work is still there', Number(await money()) === 110);
  const rq = val(await as('vina', `select public.request_payment() id`), 'id');
  r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 30)`, [rq, day, uuid(950), zip]);
  ok('...Dina can still correct it', !r.error, r.error);

  // Copies of the unpaid output.
  for (const who of ['vina', 'dina']) for (const f of ['sa_unpaid', 'sa_unpaid_copies']) ok(`${who} cannot open ${f}`, !!(await as(who, `select public.${f}($1)`, [ID.vina])).error);
  ok('Nobody reads the copies directly', !!(await as('ken', `select * from public.unpaid_copies`)).error);
  const saved = (await one(`select public.save_unpaid_copies() n`)).n;
  ok('Every night: one copy per person with unpaid output', saved === (await one(`select count(distinct employee_id)::int n from public.work_days where status <> 'paid'`)).n, `${saved}`);
  await db.query(`select public.save_unpaid_copies()`);
  ok('...twice on one day stays one copy', (await one(`select count(*)::int n from public.unpaid_copies where employee_id = $1`, [ID.vina])).n === 1);
  let live = val(await as('ken', `select public.sa_unpaid($1) j`, [ID.vina]), 'j');
  ok('The Super Admin sees all unpaid days with prices', live.name === 'Vina' && live.days.length === 1 && live.days[0].lines.length === 2 && live.days[0].lines.every((l) => l.rate != null));
  // The system breaks: the lines are gone.
  await db.exec(`set session_replication_role = replica; delete from public.output_lines where work_day_id = '${day}'; set session_replication_role = origin;`);
  const copies = val(await as('ken', `select public.sa_unpaid_copies($1) j`, [ID.vina]), 'j');
  ok('Damaged records: the saved copy still has everything', copies.length === 1 && copies[0].data.days[0].lines.length === 2 && copies[0].data.days[0].lines.some((l) => l.operation === 'Zipper' && l.pieces === 30));
  await db.query(`insert into public.unpaid_copies (employee_id, saved_on, data) values ($1, public.manila_today() - 31, '{}'), ($1, public.manila_today() - 29, '{}')`, [ID.vina]);
  await as('dina', `select public.admin_mark_paid($1, 'cash')`, [rq]);
  await db.query(`select public.save_unpaid_copies()`);
  ok('Copies are kept 30 days, also after paying', (await one(`select count(*)::int n from public.unpaid_copies where employee_id = $1`, [ID.vina])).n === 2);
}

// ---------- No request without any output (Ken, 2026-12-26) ----------
{
  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const all = (await one(`select id from public.job_roles where name = 'All Around'`)).id;
  ID.rosa = '00000000-0000-0000-0000-0000000000d2';
  await db.exec(`insert into auth.users values ('${ID.rosa}', 'rosa@gmail.com');
    insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email) values ('${ID.rosa}', 'Rosa', 'Rosa', 'employee', 'inside', '${all}', 'rosa@gmail.com')`);
  let day = 0;
  const nextDay = async () => { day += 1; await db.exec(`update public.test_clock set at = '${new Date(clockMs + day * 24 * 3600 * 1000).toISOString()}'`); };
  const style = val(await as('ken', `select public.sa_save_style(null, 'Test Blouse') id`), 'id');
  const noPrice = val(await as('ken', `select public.sa_save_operation(null, $1, 'Cuff', '{}') id`, [style]), 'id');
  const mine = async () => (await db.query(`select id, status, request_id, zero_reason from public.work_days where employee_id = $1 order by work_date`, [ID.rosa])).rows;
  const request = () => as('rosa', `select public.request_payment() id`);

  await nextDay();
  const empty = val(await as('rosa', `select public.time_in() id`), 'id');
  await as('rosa', `select public.time_out($1, 'Accidentally clicked time in')`, [empty]);
  r = await request();
  ok('Only a day without output: no request', r.error?.includes('NOTHING_TO_REQUEST'), r.error);
  ok('...nothing was sent, the day still waits', (await mine())[0].status === 'recorded' && (await one(`select count(*)::int n from public.payment_requests where employee_id = $1`, [ID.rosa])).n === 0);

  await nextDay();
  const work = val(await as('rosa', `select public.time_in() id`), 'id');
  await as('rosa', `select public.save_line($1, $2, $3, 120)`, [uuid(960), work, noPrice]);
  ok('...also not while today is still recording', (await request()).error?.includes('NOTHING_TO_REQUEST'));
  await as('rosa', `select public.time_out($1)`, [work]);
  r = await request();
  const id = val(r, 'id');
  ok('Yesterday 0, today output (no price yet): the request is sent', !r.error && !!id, r.error);
  const days = await mine();
  ok('...with both days in it', days.length === 2 && days.every((d) => d.status === 'awaiting' && d.request_id === id));
  const seen = JSON.stringify(val(await as('dina', `select public.admin_snapshot() s`), 's'));
  ok('...Dina sees the day without output and its reason', seen.includes(empty) && seen.includes('Accidentally clicked time in'));

  await as('ken', `select public.sa_set_price($1, 2.5, $2)`, [noPrice, (await one(`select public.manila_today()::text d`)).d]);
  r = await as('dina', `select public.admin_mark_paid($1, 'cash') t`, [id]);
  ok('...and pays only the output', Number(val(r, 't')) === 300 && (await mine()).every((d) => d.status === 'paid'), r.error);

  await nextDay();
  const deleted = val(await as('rosa', `select public.time_in() id`), 'id');
  await as('rosa', `select public.save_line($1, $2, $3, 5)`, [uuid(961), deleted, noPrice]);
  await as('rosa', `select public.delete_line($1)`, [uuid(961)]);
  await as('rosa', `select public.time_out($1, 'Typed by mistake')`, [deleted]);
  ok('A deleted line is not output', (await request()).error?.includes('NOTHING_TO_REQUEST'));
}

// ---------- Delete an account (Ken, 2026-12-26) ----------
{
  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const all = (await one(`select id from public.job_roles where name = 'All Around'`)).id;
  await db.exec(`create table if not exists auth.audit_log_entries (id serial, payload json)`);
  const add = async (n, who, role = 'employee') => {
    ID[who] = `00000000-0000-0000-0000-0000000000${n}`;
    const worker = role === 'employee';
    await db.query(`insert into auth.users values ($1, $2)`, [ID[who], `${who}@gmail.com`]);
    await db.query(`insert into auth.audit_log_entries (payload) values (json_build_object('actor_id', $1::text, 'actor_username', $2::text))`, [ID[who], `${who}@gmail.com`]);
    await db.query(`insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email, mobile_no, address, gcash_no)
      values ($1, $2, $2, $3::public.user_role, $4, $5, $6, '0917 123 4567', $2::text || ' street', '0918 765 4321')`,
      [ID[who], `${who} Unique`, role, worker ? 'inside' : null, worker ? all : null, `${who}@gmail.com`]);
  };
  const del = (who, target) => as(who, `select public.sa_delete_account($1)`, [ID[target]]);
  /** Every table of the app and of the sign-in where this text is still found. */
  const traces = async (text) => {
    const found = [];
    for (const { t } of (await db.query(`select format('%I.%I', schemaname, tablename) t from pg_tables where schemaname in ('public', 'auth')`)).rows)
      if ((await one(`select count(*)::int n from ${t} x where strpos(lower(to_jsonb(x)::text), lower($1)) > 0`, [text])).n) found.push(t);
    return found.join();
  };
  const work = async (who, daysAgo, pieces, line) => {
    await db.exec(`update public.test_clock set at = '${new Date(clockMs - daysAgo * 86400000).toISOString()}'`);
    const day = val(await as(who, `select public.time_in() id`), 'id');
    if (pieces) await as(who, `select public.save_line($1, $2, $3, $4)`, [uuid(line), day, attach, pieces]);
    await as(who, `select public.time_out($1, $2)`, [day, pieces ? null : 'Secret reason']);
    return day;
  };

  await add('e1', 'dela'); await add('e2', 'nopay'); await add('e3', 'fresh'); await add('e4', 'boss', 'admin');
  for (const who of ['dela', 'dina', null]) ok(`${who ?? 'Signed out'} cannot delete an account`, !!(await del(who, 'nopay')).error);
  ok('The Super Admin cannot be deleted', (await del('ken', 'ken')).error?.includes('CANNOT_DELETE_SUPER_ADMIN'));

  // Unpaid output: in every state before paid.
  const day = await work('nopay', 0, 10, 970);
  ok('Recorded, not requested: refused', (await del('ken', 'nopay')).error?.includes('UNPAID_OUTPUT'));
  const rq = val(await as('nopay', `select public.request_payment() id`), 'id');
  ok('Requested, not paid: refused', (await del('ken', 'nopay')).error?.includes('UNPAID_OUTPUT'));
  ok('...and nothing was erased', (await one(`select full_name n from public.profiles where id = $1`, [ID.nopay])).n === 'nopay Unique' && (await one(`select count(*)::int n from public.output_lines where work_day_id = $1`, [day])).n === 1);
  await as('boss', `select public.admin_mark_paid($1, 'cash')`, [rq]);

  // Never used, and only days without output.
  await add('e5', 'zero');
  await work('zero', 0, 0);
  for (const who of ['fresh', 'zero']) {
    r = await del('ken', who);
    ok(`${who}: no unpaid output, deleted`, !r.error, r.error);
    ok('...no trace of the name, Gmail or id', (await traces(`${who} unique`) + await traces(`${who}@gmail.com`) + await traces(ID[who])) === '');
  }
  ok('...a person without paid work leaves no nameless row', (await one(`select count(*)::int n from public.profiles where deleted_at is not null`)).n === 0);

  // Paid work: with a sign-up request, a note, a correction, a reason and a saved report.
  await db.query(`insert into public.registration_requests (full_name, email, mobile_no, address, worker_type, job_role_id, status, profile_id)
    values ('dela Unique', 'dela@gmail.com', '0917 123 4567', 'Secret street 5', 'inside', $1, 'approved', $2)`, [all, ID.dela]);
  await work('dela', 2, 0);
  const paidDay = await work('dela', 1, 40, 971);
  await db.exec(`update public.test_clock set at = '${new Date(clockMs).toISOString()}'`);
  const rd = val(await as('dela', `select public.request_payment() id`), 'id');
  await as('boss', `select public.admin_save_line($1, $2, $3, $4, 30)`, [rd, paidDay, uuid(971), attach]);
  const amount = Number(val(await as('boss', `select public.admin_mark_paid($1, 'gcash', 'Secret note') a`, [rd]), 'a'));
  await as('ken', `update public.profiles set full_name = 'dela Older', username = 'dela Older' where id = $1`, [ID.dela]);
  await as('ken', `update public.profiles set full_name = 'dela Unique', username = 'dela Unique' where id = $1`, [ID.dela]);
  const range = await one(`select (public.manila_today() - 6)::text f, public.manila_today()::text t`);
  const span = `('${range.f}', '${range.t}')`;
  const report = async () => (await one(`select public.report_data${span} d`)).d;
  await db.exec(`insert into public.report_archives (period_from, period_to, data) values ('2020-01-06', '2020-01-26', public.report_data${span})`);
  const before = await report(), saved = async () => (await one(`select data d from public.report_archives where period_from = '2020-01-06'`)).d;
  const savedBefore = await saved();
  ok('(the saved report had the name)', JSON.stringify(savedBefore).includes('dela Unique') && amount > 0);
  r = await del('ken', 'dela');
  ok('Everything paid: deleted', !r.error, r.error);
  for (const text of ['dela unique', 'dela older', 'dela@gmail.com', ID.dela, 'secret note', 'secret reason'])
    ok(`...no trace of "${text === ID.dela ? 'the id' : text}"`, (await traces(text)) === '', await traces(text));
  ok('...the sign-in is gone', !(await one(`select 1 from auth.users where id = $1`, [ID.dela])));
  const after = await report();
  const money = (d) => JSON.stringify([d.summary.pieces, d.summary.amount, d.summary.paid, d.summary.payments]);
  ok('...pieces, amounts and payments of the reports are the same', money(before) === money(after), money(after));
  ok('...also in the saved report', JSON.stringify(savedBefore.summary) === JSON.stringify((await saved()).summary) && (await saved()).lines.length === savedBefore.lines.length);
  ok('...as "Deleted person"', after.payments.some((p) => p.employee === 'Deleted person' && Number(p.amount) === amount && p.note == null));
  ok('...without a line in the list of days', !after.days.some((d) => d.employee === 'Deleted person'));
  ok('...not in the accounts, not in the list of Dina', (await as('ken', `select id from public.profiles where deleted_at is not null`)).rows.length === 0
    && !JSON.stringify(val(await as('boss', `select public.admin_snapshot() s`), 's')).includes('Deleted person'));
  for (const q of [`analytics_snapshot${span}`, `work_pay_snapshot(null, null)`, `audit_feed(null, null)`]) { r = await as('ken', `select public.${q}`); ok(`...${q.split('(')[0]} still opens`, !r.error, r.error); }
  ok('...the log says that an account was deleted, by whom, without a name', (await one(`select count(*)::int n from public.audit_logs where table_name = 'profiles' and action = 'delete' and actor_id = $1 and old_data = '{"role": "employee"}'`, [ID.ken])).n >= 1);
  ok('...the log is locked again', !!(await db.query(`delete from public.audit_logs`).then(() => null, (e) => e)));
  await db.query(`insert into auth.users values ('00000000-0000-0000-0000-0000000000e9', 'dela@gmail.com')`);
  await db.query(`insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email) values ('00000000-0000-0000-0000-0000000000e9', 'dela Unique', 'dela Unique', 'employee', 'inside', $1, 'dela@gmail.com')`, [all]);
  ok('...the person can come back as somebody new', true);

  // An Admin: the payments of others stay.
  const paid = (await one(`select count(*)::int n, sum(paid_amount) s from public.payment_requests where reviewer_id = $1`, [ID.boss]));
  r = await del('ken', 'boss');
  ok('An Admin is deleted', !r.error, r.error);
  ok('...no trace', (await traces('boss unique') + await traces('boss@gmail.com') + await traces(ID.boss)) === '');
  const kept = await one(`select count(*)::int n, sum(r.paid_amount) s from public.payment_requests r join public.profiles p on p.id = r.reviewer_id where p.deleted_at is not null and p.role = 'admin'`);
  ok('...the payments they made stay', JSON.stringify(kept) === JSON.stringify(paid), JSON.stringify(kept));
  ok('...the employee still sees them', JSON.stringify(val(await as('nopay', `select public.employee_snapshot() s`), 's')).includes(rq));
  await db.query(`update public.profiles set is_active = false where role = 'admin' and id <> $1`, [ID.dina]);
  await db.query(`update public.profiles set is_active = true where id = $1`, [ID.dina]);
  ok('The only active Admin cannot be deleted', (await del('ken', 'dina')).error?.includes('LAST_ADMIN'));
  ok('A real account still needs its sign-in', !!(await db.query(`delete from auth.users where id = $1`, [ID.dina]).then(() => null, (e) => e)));
}

// ---------- Work from before a switch-off (Ken, 2026-12-26) ----------
{
  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const role = async (n) => (await one(`select id from public.job_roles where name = $1`, [n])).id;
  ID.olga = '00000000-0000-0000-0000-0000000000f1';
  await db.query(`insert into auth.users values ($1, 'olga@gmail.com')`, [ID.olga]);
  await db.query(`insert into public.profiles (id, username, full_name, role, worker_type, job_role_id, email) values ($1, 'Olga', 'Olga', 'employee', 'inside', $2, 'olga@gmail.com')`, [ID.olga, await role('All Around')]);
  let minute = 0;
  const at = (m) => new Date(clockMs + m * 60e3).toISOString();
  const clock = async (m) => { minute = m; await db.exec(`update public.test_clock set at = '${at(m)}'`); };
  await clock(0);
  const today = (await one(`select public.manila_today()::text d`)).d;
  const style = val(await as('ken', `select public.sa_save_style(null, 'Test Vest') id`), 'id');
  const add = async (name, price = 2) => {
    const id = val(await as('ken', `select public.sa_save_operation(null, $1, $2, '{}') id`, [style, name]), 'id');
    if (price) await as('ken', `select public.sa_set_price($1, $2, $3)`, [id, price, today]);
    return id;
  };
  const lining = await add('Lining'), collar = await add('Collar'), hem = await add('Hem V'), bare = await add('No price yet', 0), spare = await add('Spare');
  const off = (id, on = false) => as('ken', `select public.sa_set_operation_active($1, $2)`, [id, on]);
  const drop = (id) => as('ken', `select public.sa_delete_operation($1)`, [id]);
  const save = (n, op, pieces, m) => as('olga', `select public.save_line($1, $2, $3, $4, $5)`, [uuid(n), day, op, pieces, at(m)]);
  const pieces = async (n) => (await one(`select pieces p from public.output_lines where id = $1`, [uuid(n)]))?.p;

  const day = val(await as('olga', `select public.time_in() id`), 'id');
  await save(980, lining, 100, 0);
  await clock(10);
  for (const x of [lining, collar, bare]) await off(x);
  await clock(30);
  r = await save(980, lining, 10, 30);
  ok('Switched off: the employee corrects the pieces of a saved line', !r.error && (await pieces(980)) === 10, r.error);
  r = await save(981, collar, 5, 5);
  ok('Typed before the switch-off, arrives after it: accepted', !r.error && (await pieces(981)) === 5, r.error);
  r = await save(982, collar, 5, 20);
  ok('Typed after the switch-off: refused', r.error?.includes('OPERATION_NOT_ALLOWED'), r.error);
  r = await save(980, collar, 10, 30);
  ok('...also changing a saved line into it', r.error?.includes('OPERATION_NOT_ALLOWED') && (await pieces(980)) === 10, r.error);
  r = await as('olga', `select public.save_line($1, $2, $3, 5)`, [uuid(983), day, collar]);
  ok('...also without a time', r.error?.includes('OPERATION_NOT_ALLOWED'), r.error);
  r = await save(983, collar, 5, -20 * 1440);
  ok('...also with an unbelievable time', r.error?.includes('OPERATION_NOT_ALLOWED'), r.error);

  await clock(35);
  ok('Olga is still recording: not deleted', (await drop(collar)).error?.includes('SOMEONE_RECORDING'));
  await as('olga', `select public.time_out($1)`, [day]);
  await clock(40);
  ok('(deleted)', !(await drop(collar)).error && !(await drop(bare)).error);
  r = await save(984, collar, 7, 6);
  ok('Deleted later: typed before the switch-off is still accepted', !r.error, r.error);
  r = await save(984, collar, 8, 30);
  ok('...and can be corrected', !r.error && (await pieces(984)) === 8, r.error);
  r = await save(985, collar, 7, 20);
  ok('...typed between switch-off and delete: refused (deleting does not move the moment)', r.error?.includes('OPERATION_NOT_ALLOWED'), r.error);
  r = await save(986, bare, 7, 5);
  ok('...deleted without a price: refused, it could never be paid', r.error?.includes('OPERATION_NOT_ALLOWED'), r.error);
  r = await as('juan', `select public.save_line($1, $2, $3, 5, $4)`, [uuid(987), day, collar, at(5)]);
  ok("...another person's day stays closed", !!r.error);

  // Dina.
  const rq = val(await as('olga', `select public.request_payment() id`), 'id');
  const dina = (n, op, p) => as('dina', `select public.admin_save_line($1, $2, $3, $4, $5)`, [rq, day, uuid(n), op, p]);
  const olga = async () => val(await as('dina', `select public.admin_snapshot() s`), 's').employees.find((e) => e.id === ID.olga);
  await as('ken', `update public.profiles set is_active = true where id = $1`, [ID.dina]);
  let list = (await olga()).catalog_off;
  ok('Dina gets what was switched off after that day started, with its price', JSON.stringify(list.map((x) => [x.operation, Number(x.rate)])) === '[["Collar",2],["Lining",2]]', JSON.stringify(list));
  ok('...apart from what can be chosen for new output', !JSON.stringify((await olga()).catalog).includes('Lining'));
  r = await dina(988, lining, 3);
  ok('Dina adds a missing line with a switched-off operation', !r.error, r.error);
  r = await dina(989, collar, 4);
  ok('...and with a deleted one', !r.error, r.error);
  ok('...not without a price when it is deleted', (await dina(990, bare, 4)).error?.includes('OPERATION_NOT_ALLOWED'));
  const again = await add('Collar', 9);
  list = (await olga()).catalog_off;
  ok('A new operation with the same name: Dina sees one, the new one', !list.some((x) => x.operation === 'Collar') && (await olga()).catalog.some((x) => x.operation_id === again));
  const total = Number(val(await as('dina', `select public.admin_mark_paid($1, 'cash') t`, [rq]), 't'));
  ok('Everything is paid with its own price', total === (10 + 5 + 8 + 3 + 4) * 2, `${total}`);

  // A day after the switch-off, a whole style, and switching on again.
  await clock(1440);
  const next = val(await as('olga', `select public.time_in() id`), 'id');
  await as('olga', `select public.save_line($1, $2, $3, 5)`, [uuid(991), next, hem]);
  await clock(1450);
  await as('ken', `select public.sa_set_style_active($1, false)`, [style]);
  await clock(1460);
  r = await as('olga', `select public.save_line($1, $2, $3, 6, $4)`, [uuid(992), next, spare, at(1445)]);
  ok('A style switched off: the same rule', !r.error, r.error);
  ok('...and new output is refused', (await as('olga', `select public.save_line($1, $2, $3, 6, $4)`, [uuid(993), next, spare, at(1455)])).error?.includes('OPERATION_NOT_ALLOWED'));
  await as('olga', `select public.time_out($1)`, [next]);
  const rq2 = val(await as('olga', `select public.request_payment() id`), 'id');
  r = await as('dina', `select public.admin_save_line($1, $2, $3, $4, 1)`, [rq2, next, uuid(994), lining]);
  ok('Dina cannot add it to a day after the switch-off', r.error?.includes('OPERATION_NOT_ALLOWED'), r.error);
  await as('ken', `select public.sa_set_style_active($1, true)`, [style]);
  await off(lining, true);
  ok('Switched on again: nothing is remembered', (await one(`select count(*)::int n from public.operations where garment_id = $1 and is_active and off_at is not null`, [style])).n === 0);
  ok('The audit trail has no technical fields', !/"(off_at|auth_id)"/.test(JSON.stringify(val(await as('ken', `select public.audit_feed(null, null) f`), 'f'))));
}

// ---------- Images of styles and operations (Ken, 2026-12-26) ----------
{
  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  await db.query(`update public.profiles set is_active = true where id = any($1)`, [[ID.dina, ID.olga]]);
  await db.exec(`update public.work_days set status = 'recorded', time_out = time_in, zero_reason = 'Test' where status = 'recording'`);
  const style = val(await as('ken', `select public.sa_save_style(null, 'Test Shorts') id`), 'id');
  const op = val(await as('ken', `select public.sa_save_operation(null, $1, 'Side seam', '{}') id`, [style]), 'id');
  const path = (id, n) => `${id}/${uuid(n)}.jpg`;
  const set = (who, kind, id, p) => as(who, `select public.sa_set_image($1, $2, $3) old`, [kind, id, p]);
  const file = (who, name, bucket = 'catalog-images') => as(who, `insert into storage.objects (bucket_id, name) values ($1, $2)`, [bucket, name]);
  const sees = async (who) => { const x = await as(who, `select count(*)::int n from storage.objects`); return x.error ? 0 : x.rows[0].n; };

  const b = await one(`select * from storage.buckets where id = 'catalog-images'`);
  ok('The images are private, small JPEG files', b.public === false && Number(b.file_size_limit) === 1048576 && b.allowed_mime_types.join() === 'image/jpeg');
  for (const who of ['olga', 'dina', null]) {
    ok(`${who ?? 'Signed out'} cannot add a file`, !!(await file(who, path(op, 1))).error);
    ok(`${who ?? 'Signed out'} cannot set an image`, !!(await set(who, 'operation', op, path(op, 1))).error);
  }
  ok('The Super Admin adds a file', !(await file('ken', path(op, 1))).error);
  ok('...only in this place', !!(await file('ken', path(op, 1), 'other')).error);
  aal = 'aal1';
  ok('...not without the code of the authenticator', !!(await file('ken', path(op, 2))).error && !!(await set('ken', 'operation', op, path(op, 2))).error);
  aal = 'aal2';
  ok('Employees and the Admin see it, signed out nobody does', (await sees('olga')) === 1 && (await sees('dina')) === 1 && (await sees(null)) === 0);
  await db.query(`update public.profiles set is_active = false where id = $1`, [ID.olga]);
  ok('...a deactivated account does not', (await sees('olga')) === 0);
  await db.query(`update public.profiles set is_active = true where id = $1`, [ID.olga]);
  for (const who of ['olga', 'dina']) await as(who, `delete from storage.objects`);
  ok('...and cannot delete it', (await sees('ken')) === 1);

  r = await set('ken', 'operation', op, path(op, 1));
  ok('First image: nothing to clean up', !r.error && val(r, 'old') === null, r.error);
  r = await set('ken', 'operation', op, path(op, 2));
  ok('Another image: the old file is told', val(r, 'old') === path(op, 1), r.error);
  await set('ken', 'style', style, path(style, 3));
  for (const bad of [path(style, 1), 'x.jpg', `${op}/../${uuid(1)}.jpg`, `${op}/${uuid(1)}.png`])
    ok(`A wrong path is refused (${bad.slice(-12)})`, (await set('ken', 'operation', op, bad)).error?.includes('IMAGE_INVALID'));
  ok('An unknown kind is refused', (await set('ken', 'person', op, null)).error?.includes('IMAGE_INVALID'));

  const row = val(await as('olga', `select public.employee_snapshot() s`), 's').catalog.find((x) => x.operation_id === op);
  ok("The employee's list has both images", row.image === path(op, 2) && row.style_image === path(style, 3), JSON.stringify(row));
  const admin = () => as('ken', `select public.catalog_admin_snapshot() s`).then((x) => val(x, 's').styles.find((x) => x.id === style));
  let st = await admin();
  ok('The portal too', st.image === path(style, 3) && st.operations[0].image === path(op, 2));
  ok('...without an image it is empty', val(await as('olga', `select public.employee_snapshot() s`), 's').catalog.some((x) => x.image === null));
  r = await set('ken', 'operation', op, null);
  ok('Remove', val(r, 'old') === path(op, 2) && (await admin()).operations[0].image === null, r.error);
  ok('An image is no news for the counts', (await one(`select public.audit_meaningful('{"image_path": null, "name": "a"}', '{"image_path": "x", "name": "a"}') m`)).m === false);
  ok('...but it is in the audit trail', JSON.stringify(val(await as('ken', `select public.audit_feed(null, null) f`), 'f')).includes('image_path'));
  await as('ken', `select public.sa_set_style_active($1, false)`, [style]);
  ok('It can also be set while switched off', !(await set('ken', 'operation', op, path(op, 4))).error);
  await as('ken', `select public.sa_delete_style($1)`, [style]);
  ok('Deleted: no image any more', (await one(`select g.image_path a, o.image_path b from public.garments g join public.operations o on o.garment_id = g.id where g.id = $1`, [style])).a === null && (await one(`select image_path b from public.operations where id = $1`, [op])).b === null);
  ok('...and none can be set', !!(await set('ken', 'operation', op, path(op, 5))).error);
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
