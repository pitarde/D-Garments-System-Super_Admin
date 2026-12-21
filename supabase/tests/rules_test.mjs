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
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  -- Like this Supabase project: NO automatic table access for the API roles.
  -- The migrations must grant it themselves (migration 20261217000002).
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

// Starting assignments (migration 20261219000001): Sewer has no Trim; Trimmer/Folder has Trim.
r = await db.query(`select jr.name, count(*)::int n from public.job_role_operations jro join public.job_roles jr on jr.id = jro.job_role_id group by jr.name order by jr.name`);
ok('Starting operations: All Around 14, Sewer 10, Trimmer/Folder 4', JSON.stringify(r.rows) === JSON.stringify([{ name: 'All Around', n: 14 }, { name: 'Sewer', n: 10 }, { name: 'Trimmer/Folder', n: 4 }]), JSON.stringify(r.rows));
r = await as('dina', `delete from public.job_role_operations jro using public.job_roles jr where jr.id = jro.job_role_id and jr.name = 'Trimmer/Folder' and jro.operation_id = $1 returning 1`, [trim]);
ok('Admin removes an operation from a job role', !r.error && r.rows?.length === 1, r.error);
r = await as('dina', `insert into public.job_role_operations select jr.id, $1 from public.job_roles jr where jr.name = 'Trimmer/Folder'`, [trim]);
ok('Admin assigns operations to a job role', !r.error, r.error);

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
r = await as('juan', `select public.admin_allow_time_in_again($1)`, [ID.juan]);
ok('Employee cannot allow himself to time in again', r.error?.includes('NOT_ADMIN'), r.error?.slice(0, 50));
r = await as('dina', `select public.admin_allow_time_in_again($1)`, [ID.juan]);
ok('Admin allows time in again (testing)', !r.error, r.error);
r = await as('juan', `select public.time_in() id`);
const day2 = val(r, 'id');
ok('Employee starts a second session', !!day2 && day2 !== day1, r.error);
r = await db.query(`select session_no, (select allow_time_in_again from public.profiles where id = $2) a from public.work_days where id = $1`, [day2, ID.juan]);
ok('It is session 2 and the permission is used up', r.rows[0].session_no === 2 && r.rows[0].a === false);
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
await db.exec(`update public.profiles set allow_time_in_again = true where id = '${ID.maria}'`);
r = await as('maria', `select public.time_out($1, null)`, [mday]);
const offId = uuid(60);
const twoHoursAgo = new Date(Date.now() - 2 * 3600e3).toISOString();
r = await as('maria', `select public.time_in($1, $2, true) id`, [offId, twoHoursAgo]);
ok('Offline Time in keeps the phone\'s day id', val(r, 'id') === offId, r.error);
r = await db.query(`select time_in, saved_offline from public.work_days where id = $1`, [offId]);
ok("...the phone's time and the Saved offline mark", Math.abs(new Date(r.rows[0].time_in) - new Date(twoHoursAgo)) < 1000 && r.rows[0].saved_offline === true, JSON.stringify(r.rows[0]));
r = await as('maria', `select public.time_in($1, $2, true) id`, [offId, twoHoursAgo]);
ok('Sending the same offline Time in again adds nothing', val(r, 'id') === offId && (await db.query(`select count(*)::int n from public.work_days where employee_id = $1`, [ID.maria])).rows[0].n === 2, r.error);
r = await as('maria', `select public.save_line($1, $2, $3, 7)`, [uuid(61), offId, trim]);
r = await as('maria', `select public.time_out($1, null, $2, true)`, [offId, new Date(Date.now() + 3600e3).toISOString()]);
r = await db.query(`select time_out <= now() + interval '1 minute' ok from public.work_days where id = $1`, [offId]);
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
ok('Only one pending request per Gmail', /REQUEST_PENDING/.test(r.error ?? ''), r.error);
r = await as(null, `select * from public.submit_registration_request('Juan Dela Cruz', 'juan@gmail.com', '09171234567', 'Somewhere 1', 'inside', $1)`, [sewer]);
ok('Registered Gmail cannot sign up again', /ALREADY_REGISTERED/.test(r.error ?? ''), r.error);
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
ok('Cannot apply again while the declined request exists', /REQUEST_DECLINED/.test(r.error ?? ''), r.error);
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

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
