-- =====================================================================
-- D-Garments System – Migration 10: Module 2 output, payment requests and
-- Dina's review (Ken's decisions 2026-12-19, SECOND_BRAIN.md):
--   * Employees (inside AND outside) time in, add output lines (style +
--     operation + pieces), time out. One session per day; a testing-only
--     switch lets Dina allow one more session.
--   * No fixed payday: "Request payment" sends ALL timed-out unpaid days in
--     one request; one open request per employee; no cancel.
--   * Dina reviews (only the reviewing admin may change or pay), can edit,
--     add or delete lines (also after Paid – the payment record follows the
--     new total, "Adjusted by"), then pays in full (cash/GCash + note).
--   * A line without a price blocks payment.
--   * Price = style + operation only (no boss), per piece, set by the Super
--     Admin (operation_rates, effective dated).
--   * Employees are told about Dina's changes inside the app (notifications).
-- Replaces the old weekly-payroll tables (all empty when this was written).
-- All writes go through the functions below; tables are read-only to apps.
-- =====================================================================

-- ---------- 1. Remove the old Sprint 0 output/payroll design ---------------
drop table if exists public.adjustments cascade;
drop table if exists public.payments cascade;
drop table if exists public.payroll_items cascade;
drop table if exists public.payout_requests cascade;
drop table if exists public.payrolls cascade;
drop table if exists public.output_entries cascade;
drop function if exists public.output_entries_guard() cascade;
drop type if exists public.entry_status;
drop type if exists public.payout_status;
drop type if exists public.payroll_type;
drop type if exists public.payroll_status;

-- ---------- 2. Catalog: Polo Straight and Ken's per-piece prices -------------
update public.garments set name = 'Polo Straight' where name = 'Uniform – Polo Straight';
update public.operations o set name = v.new_name
  from (values ('Collar prep to body', 'Collar Prep to Body')) as v(old_name, new_name)
 where o.name = v.old_name;

insert into public.operation_rates (operation_id, rate, effective_from)
select o.id, v.rate, date '2026-12-01'
  from (values
    ('Collar Prep to Body', 6.00), ('Join Shoulder', 0.50), ('Attach Sleeve', 1.00),
    ('Side Close', 1.00), ('Prep Sleeve', 1.00), ('Overlock Placket', 1.00),
    ('Pocket', 1.00), ('Hemming', 1.50), ('Button Hole', 1.08), ('Marking', 0.33),
    ('Button Sew', 1.00), ('Trim', 0.83), ('Packing', 0.83), ('QC', 0.42)
  ) as v(op_name, rate)
  join public.operations o on o.name = v.op_name
  join public.garments g on g.id = o.garment_id and g.name = 'Polo Straight'
 where not exists (select 1 from public.operation_rates r
                    where r.operation_id = o.id and r.effective_from = date '2026-12-01');

-- Job role -> operations for Polo Straight (same rule as migration 9, which
-- looked the style up by its old name; harmless when already there).
insert into public.job_role_operations (job_role_id, operation_id)
select jr.id, o.id
  from public.job_roles jr
  join public.operations o on o.is_active
  join public.garments g on g.id = o.garment_id and g.name = 'Polo Straight'
 where (jr.name = 'Sewer'          and o.name not in ('Marking', 'Trim', 'Packing', 'QC'))
    or (jr.name = 'Trimmer/Folder' and o.name in ('Marking', 'Trim', 'Packing', 'QC'))
    or  jr.name = 'All Around'
on conflict do nothing;

-- ---------- 3. Tables ---------------------------------------------------------
create type public.day_status as enum ('recording', 'recorded', 'awaiting', 'paid');
create type public.pay_request_status as enum ('awaiting', 'paid');
create type public.change_kind as enum ('edited', 'added', 'removed');

-- Testing only (Ken 2026-12-19): Dina lets an employee time in once more today.
alter table public.profiles add column if not exists allow_time_in_again boolean not null default false;

create table public.payment_requests (
  id              uuid primary key default gen_random_uuid(),
  employee_id     uuid not null references public.profiles (id),
  requested_at    timestamptz not null default now(),
  status          public.pay_request_status not null default 'awaiting',
  reviewer_id     uuid references public.profiles (id),
  paid_at         timestamptz,
  method          public.payment_method,
  note            text check (note is null or length(note) <= 120),
  paid_amount     numeric(12, 2),
  adjusted_by     uuid references public.profiles (id),
  adjusted_at     timestamptz,
  previous_amount numeric(12, 2),
  constraint payment_requests_paid_fields check (
    (status = 'awaiting' and paid_at is null and paid_amount is null)
    or (status = 'paid' and paid_at is not null and method is not null and paid_amount is not null)
  )
);
-- One open request per employee.
create unique index payment_requests_one_open on public.payment_requests (employee_id)
  where status = 'awaiting';
create index payment_requests_status on public.payment_requests (status, requested_at);

create table public.work_days (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles (id),
  work_date   date not null,
  session_no  smallint not null default 1 check (session_no > 0),
  status      public.day_status not null default 'recording',
  time_in     timestamptz not null default now(),
  time_out    timestamptz,
  zero_reason text check (zero_reason is null or length(trim(zero_reason)) between 1 and 200),
  request_id  uuid references public.payment_requests (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (employee_id, work_date, session_no),
  constraint work_days_request check (
    (status in ('recording', 'recorded') and request_id is null)
    or (status in ('awaiting', 'paid') and request_id is not null)
  )
);
create index work_days_employee on public.work_days (employee_id, work_date desc);
create index work_days_request on public.work_days (request_id);
create trigger work_days_updated_at before update on public.work_days
  for each row execute function public.set_updated_at();

create table public.output_lines (
  id                    uuid primary key,          -- made by the app (safe retries)
  work_day_id           uuid not null references public.work_days (id) on delete cascade,
  operation_id          uuid not null references public.operations (id),
  pieces                integer not null check (pieces between 1 and 99999),
  original_pieces       integer,                   -- what the employee entered (Dina changed it)
  original_operation_id uuid references public.operations (id),
  added_in_review       boolean not null default false,
  removed_at            timestamptz,               -- Dina removed it (kept so the employee sees it)
  removed_by            uuid references public.profiles (id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index output_lines_day on public.output_lines (work_day_id);
create trigger output_lines_updated_at before update on public.output_lines
  for each row execute function public.set_updated_at();

-- Dina's review changes: audit trail + what the employee is told.
create table public.output_changes (
  id               uuid primary key default gen_random_uuid(),
  employee_id      uuid not null references public.profiles (id),
  work_day_id      uuid not null references public.work_days (id) on delete cascade,
  line_id          uuid,
  kind             public.change_kind not null,
  old_operation_id uuid references public.operations (id),
  new_operation_id uuid references public.operations (id),
  old_pieces       integer,
  new_pieces       integer,
  changed_by       uuid not null references public.profiles (id),
  changed_at       timestamptz not null default now(),
  read_at          timestamptz                     -- the employee saw the notice
);
create index output_changes_employee on public.output_changes (employee_id, changed_at desc);

-- ---------- 4. Read rules (writes only through the functions below) ---------
alter table public.payment_requests enable row level security;
alter table public.work_days        enable row level security;
alter table public.output_lines     enable row level security;
alter table public.output_changes   enable row level security;

create policy payment_requests_select on public.payment_requests for select to authenticated
  using ((select public.is_active_user()) and (employee_id = (select auth.uid()) or (select public.is_staff())));
create policy work_days_select on public.work_days for select to authenticated
  using ((select public.is_active_user()) and (employee_id = (select auth.uid()) or (select public.is_staff())));
create policy output_lines_select on public.output_lines for select to authenticated
  using ((select public.is_active_user()) and (
    (select public.is_staff())
    or exists (select 1 from public.work_days d where d.id = work_day_id and d.employee_id = (select auth.uid()))));
create policy output_changes_select on public.output_changes for select to authenticated
  using ((select public.is_active_user()) and (employee_id = (select auth.uid()) or (select public.is_staff())));

-- Audit like the other tables.
do $$
declare t text;
begin
  foreach t in array array['payment_requests', 'work_days', 'output_lines'] loop
    execute format('create trigger %I after insert or update or delete on public.%I
                      for each row execute function public.write_audit_log()', t || '_audit', t);
  end loop;
end;
$$;

-- ---------- 5. Helpers --------------------------------------------------------
-- Business date in the Philippines.
create or replace function public.manila_today()
returns date language sql stable set search_path = ''
as $$ select (now() at time zone 'Asia/Manila')::date $$;

-- Lines that count (not removed by Dina).
create or replace function public.request_total(p_request uuid)
returns numeric language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(l.pieces * public.rate_on(l.operation_id, d.work_date)), 0)
    from public.work_days d
    join public.output_lines l on l.work_day_id = d.id and l.removed_at is null
   where d.request_id = p_request
$$;

create or replace function public.request_unpriced(p_request uuid)
returns integer language sql stable security definer set search_path = ''
as $$
  select count(*)::int
    from public.work_days d
    join public.output_lines l on l.work_day_id = d.id and l.removed_at is null
   where d.request_id = p_request and public.rate_on(l.operation_id, d.work_date) is null
$$;

-- Can this person record this operation (their job role's list)?
create or replace function public.role_has_operation(p_employee uuid, p_operation uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
      join public.job_role_operations j on j.job_role_id = p.job_role_id
      join public.operations o on o.id = j.operation_id and o.is_active
     where p.id = p_employee and j.operation_id = p_operation)
$$;

-- ---------- 6. Employee actions -----------------------------------------------
create or replace function public.time_in()
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_today date := public.manila_today();
  v_last public.work_days;
  v_id uuid;
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  select * into v_last from public.work_days
   where employee_id = v_me and work_date = v_today order by session_no desc limit 1;
  if found then
    if v_last.status = 'recording' then return v_last.id; end if;   -- already in: no double
    if not (select allow_time_in_again from public.profiles where id = v_me) then
      raise exception 'ALREADY_TIMED_OUT' using errcode = 'P0001';
    end if;
    update public.profiles set allow_time_in_again = false where id = v_me;
  end if;
  insert into public.work_days (employee_id, work_date, session_no)
  values (v_me, v_today, coalesce(v_last.session_no, 0) + 1)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.save_line(p_id uuid, p_day uuid, p_operation uuid, p_pieces integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.work_days d
                  where d.id = p_day and d.employee_id = v_me and d.status = 'recording')
     or not public.is_active_employee() then
    raise exception 'DAY_CLOSED' using errcode = 'P0001';
  end if;
  if not public.role_has_operation(v_me, p_operation) then
    raise exception 'OPERATION_NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_pieces is null or p_pieces < 1 or p_pieces > 99999 then
    raise exception 'PIECES_INVALID' using errcode = 'P0001';
  end if;
  insert into public.output_lines (id, work_day_id, operation_id, pieces)
  values (p_id, p_day, p_operation, p_pieces)
  on conflict (id) do update set operation_id = excluded.operation_id, pieces = excluded.pieces
   where public.output_lines.work_day_id = p_day;
end;
$$;

create or replace function public.delete_line(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.output_lines l using public.work_days d
   where l.id = p_id and d.id = l.work_day_id
     and d.employee_id = auth.uid() and d.status = 'recording';
end;
$$;

create or replace function public.time_out(p_day uuid, p_zero_reason text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_day public.work_days;
  v_lines integer;
  v_reason text := nullif(btrim(coalesce(p_zero_reason, '')), '');
begin
  select * into v_day from public.work_days where id = p_day and employee_id = auth.uid();
  if not found then raise exception 'DAY_NOT_FOUND' using errcode = 'P0001'; end if;
  if v_day.status <> 'recording' then return; end if;               -- retry: already saved
  select count(*) into v_lines from public.output_lines where work_day_id = p_day;
  if v_lines = 0 and v_reason is null then
    raise exception 'ZERO_REASON_REQUIRED' using errcode = 'P0001';
  end if;
  update public.work_days
     set status = 'recorded', time_out = now(),
         zero_reason = case when v_lines = 0 then left(v_reason, 200) end
   where id = p_day;
end;
$$;

create or replace function public.request_payment()
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  if exists (select 1 from public.payment_requests where employee_id = v_me and status = 'awaiting') then
    raise exception 'REQUEST_OPEN' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.work_days where employee_id = v_me and status = 'recorded') then
    raise exception 'NOTHING_TO_REQUEST' using errcode = 'P0001';
  end if;
  insert into public.payment_requests (employee_id) values (v_me) returning id into v_id;
  update public.work_days set status = 'awaiting', request_id = v_id
   where employee_id = v_me and status = 'recorded';
  return v_id;
end;
$$;

create or replace function public.mark_my_notices_read()
returns void language sql security definer set search_path = ''
as $$
  update public.output_changes set read_at = now()
   where employee_id = auth.uid() and read_at is null
$$;

-- ---------- 7. Admin (Dina) actions --------------------------------------------
-- Only the reviewing admin may change or pay a request (Ken).
create or replace function public.admin_take_request(p_request uuid)
returns public.payment_requests language plpgsql security definer set search_path = ''
as $$
declare v_req public.payment_requests;
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = 'P0001'; end if;
  select * into v_req from public.payment_requests where id = p_request for update;
  if not found then raise exception 'REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  if v_req.reviewer_id is null then
    update public.payment_requests set reviewer_id = auth.uid() where id = p_request
    returning * into v_req;
  elsif v_req.reviewer_id <> auth.uid() then
    raise exception 'NOT_YOUR_REQUEST' using errcode = 'P0001';
  end if;
  return v_req;
end;
$$;

create or replace function public.admin_claim_request(p_request uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = 'P0001'; end if;
  update public.payment_requests set reviewer_id = auth.uid()
   where id = p_request and status = 'awaiting' and reviewer_id is null;
end;
$$;

-- After a change to a PAID request: the payment record follows the new full
-- total ("Adjusted by"); a line without a price blocks it.
create or replace function public.adjust_paid(p_request uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_req public.payment_requests;
begin
  select * into v_req from public.payment_requests where id = p_request;
  if v_req.status <> 'paid' then return; end if;
  if public.request_unpriced(p_request) > 0 then
    raise exception 'NO_RATE_FOR_PAID' using errcode = 'P0001';
  end if;
  update public.payment_requests
     set paid_amount = public.request_total(p_request),
         previous_amount = coalesce(previous_amount, v_req.paid_amount),
         adjusted_by = auth.uid(), adjusted_at = now()
   where id = p_request;
end;
$$;

create or replace function public.admin_save_line(
  p_request uuid, p_day uuid, p_line uuid, p_operation uuid, p_pieces integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_req public.payment_requests := public.admin_take_request(p_request);
  v_day public.work_days;
  v_old public.output_lines;
begin
  select * into v_day from public.work_days where id = p_day and request_id = p_request;
  if not found then raise exception 'DAY_NOT_IN_REQUEST' using errcode = 'P0001'; end if;
  if not public.role_has_operation(v_req.employee_id, p_operation) then
    raise exception 'OPERATION_NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_pieces is null or p_pieces < 1 or p_pieces > 99999 then
    raise exception 'PIECES_INVALID' using errcode = 'P0001';
  end if;
  select * into v_old from public.output_lines
   where id = p_line and work_day_id = p_day and removed_at is null;
  if found then
    update public.output_lines
       set operation_id = p_operation, pieces = p_pieces,
           original_pieces = case when added_in_review then null else coalesce(original_pieces, v_old.pieces) end,
           original_operation_id = case when added_in_review then null
                                        else coalesce(original_operation_id, v_old.operation_id) end
     where id = p_line;
    insert into public.output_changes (employee_id, work_day_id, line_id, kind, old_operation_id,
                                       new_operation_id, old_pieces, new_pieces, changed_by)
    values (v_req.employee_id, p_day, p_line, 'edited', v_old.operation_id, p_operation,
            v_old.pieces, p_pieces, auth.uid());
  else
    insert into public.output_lines (id, work_day_id, operation_id, pieces, added_in_review)
    values (p_line, p_day, p_operation, p_pieces, true);
    insert into public.output_changes (employee_id, work_day_id, line_id, kind, new_operation_id,
                                       new_pieces, changed_by)
    values (v_req.employee_id, p_day, p_line, 'added', p_operation, p_pieces, auth.uid());
  end if;
  perform public.adjust_paid(p_request);
end;
$$;

create or replace function public.admin_delete_line(p_request uuid, p_line uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_req public.payment_requests := public.admin_take_request(p_request);
  v_line public.output_lines;
  v_day public.work_days;
begin
  select l.* into v_line from public.output_lines l
    join public.work_days d on d.id = l.work_day_id and d.request_id = p_request
   where l.id = p_line and l.removed_at is null;
  if not found then raise exception 'LINE_NOT_FOUND' using errcode = 'P0001'; end if;
  if v_line.added_in_review then
    delete from public.output_lines where id = p_line;              -- Dina's own line
  else
    update public.output_lines set removed_at = now(), removed_by = auth.uid() where id = p_line;
  end if;
  insert into public.output_changes (employee_id, work_day_id, line_id, kind, old_operation_id,
                                     old_pieces, changed_by)
  values (v_req.employee_id, v_line.work_day_id, p_line, 'removed', v_line.operation_id,
          v_line.pieces, auth.uid());
  perform public.adjust_paid(p_request);
end;
$$;

create or replace function public.admin_mark_paid(
  p_request uuid, p_method public.payment_method, p_note text default null)
returns numeric language plpgsql security definer set search_path = ''
as $$
declare
  v_req public.payment_requests := public.admin_take_request(p_request);
  v_total numeric;
begin
  if v_req.status = 'paid' then raise exception 'ALREADY_PAID' using errcode = 'P0001'; end if;
  if public.request_unpriced(p_request) > 0 then
    raise exception 'RATE_PENDING' using errcode = 'P0001';
  end if;
  v_total := public.request_total(p_request);
  update public.payment_requests
     set status = 'paid', paid_at = now(), method = p_method,
         note = nullif(left(btrim(coalesce(p_note, '')), 120), ''), paid_amount = v_total
   where id = p_request;
  update public.work_days set status = 'paid' where request_id = p_request;
  return v_total;
end;
$$;

-- Testing only (remove after testing): Dina lets an employee time in again.
create or replace function public.admin_allow_time_in_again(p_employee uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = 'P0001'; end if;
  update public.profiles set allow_time_in_again = true
   where id = p_employee and role = 'employee';
end;
$$;

-- ---------- 8. What the screens read (one call each) ----------------------------
-- A day with its lines (priced at the work date) and removed lines.
create or replace function public.day_json(p_day public.work_days)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_day.id, 'employee_id', p_day.employee_id, 'work_date', p_day.work_date,
    'session_no', p_day.session_no, 'status', p_day.status, 'time_in', p_day.time_in,
    'time_out', p_day.time_out, 'zero_reason', p_day.zero_reason, 'request_id', p_day.request_id,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'operation_id', l.operation_id, 'operation', o.name, 'style', g.name,
        'pieces', l.pieces, 'rate', public.rate_on(l.operation_id, p_day.work_date),
        'original_pieces', l.original_pieces,
        'original_label', case when l.original_operation_id is not null
                                and l.original_operation_id <> l.operation_id
                               then og.name || ' · ' || oo.name end,
        'added_in_review', l.added_in_review, 'removed', l.removed_at is not null)
        order by l.created_at)
        from public.output_lines l
        join public.operations o on o.id = l.operation_id
        join public.garments g on g.id = o.garment_id
        left join public.operations oo on oo.id = l.original_operation_id
        left join public.garments og on og.id = oo.garment_id
       where l.work_day_id = p_day.id), '[]'::jsonb))
$$;

create or replace function public.request_json(p_req public.payment_requests)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_req.id, 'employee_id', p_req.employee_id, 'requested_at', p_req.requested_at,
    'status', p_req.status, 'reviewer', (select full_name from public.profiles where id = p_req.reviewer_id),
    'paid_at', p_req.paid_at, 'method', p_req.method, 'note', p_req.note,
    'paid_amount', p_req.paid_amount, 'previous_amount', p_req.previous_amount,
    'adjusted_by', (select full_name from public.profiles where id = p_req.adjusted_by),
    'adjusted_at', p_req.adjusted_at,
    'days', coalesce((select jsonb_agg(public.day_json(d) order by d.work_date desc, d.session_no desc)
                        from public.work_days d where d.request_id = p_req.id), '[]'::jsonb))
$$;

-- The catalog someone may record from: their job role's operations, priced today.
create or replace function public.catalog_for(p_employee uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'style', g.name, 'operation_id', o.id, 'operation', o.name,
           'rate', public.rate_on(o.id, public.manila_today()))
           order by g.name, o.sequence), '[]'::jsonb)
    from public.profiles p
    join public.job_role_operations j on j.job_role_id = p.job_role_id
    join public.operations o on o.id = j.operation_id and o.is_active
    join public.garments g on g.id = o.garment_id and g.is_active
   where p.id = p_employee
$$;

create or replace function public.employee_snapshot()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_me uuid := auth.uid();
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'today', public.manila_today(),
    'allow_time_in_again', (select allow_time_in_again from public.profiles where id = v_me),
    'catalog', public.catalog_for(v_me),
    'days', coalesce((select jsonb_agg(public.day_json(d) order by d.work_date desc, d.session_no desc)
                        from public.work_days d where d.employee_id = v_me), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', r.id, 'requested_at', r.requested_at, 'status', r.status,
                    'paid_at', r.paid_at, 'method', r.method, 'note', r.note,
                    'paid_amount', r.paid_amount) order by r.requested_at desc)
                    from public.payment_requests r where r.employee_id = v_me), '[]'::jsonb),
    'notices', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', c.id, 'kind', c.kind, 'work_date', d.work_date, 'changed_at', c.changed_at,
                    'by', (select full_name from public.profiles where id = c.changed_by),
                    'read', c.read_at is not null) order by c.changed_at desc)
                    from public.output_changes c join public.work_days d on d.id = c.work_day_id
                   where c.employee_id = v_me), '[]'::jsonb));
end;
$$;

create or replace function public.admin_snapshot()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'today', public.manila_today(),
    'employees', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'worker_type', p.worker_type, 'job_role', j.name,
        'method', p.payment_pref, 'mobile', p.mobile_no, 'gcash_no', p.gcash_no,
        'allow_time_in_again', p.allow_time_in_again,
        'today', (select case when bool_or(d.status = 'recording') then 'recording'
                              when count(*) > 0 then 'timed_out' else 'not_timed_in' end
                    from public.work_days d where d.employee_id = p.id and d.work_date = public.manila_today()),
        'unrequested_days', coalesce((select jsonb_agg(public.day_json(d) order by d.work_date desc, d.session_no desc)
                                        from public.work_days d where d.employee_id = p.id and d.status = 'recorded'), '[]'::jsonb),
        'catalog', public.catalog_for(p.id))
        order by p.full_name)
        from public.profiles p left join public.job_roles j on j.id = p.job_role_id
       where p.role = 'employee' and p.is_active), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(public.request_json(r) order by r.requested_at)
                            from public.payment_requests r), '[]'::jsonb));
end;
$$;

-- ---------- 9. Who may call what --------------------------------------------------
revoke execute on function
  public.manila_today(), public.request_total(uuid), public.request_unpriced(uuid),
  public.role_has_operation(uuid, uuid), public.time_in(), public.save_line(uuid, uuid, uuid, integer),
  public.delete_line(uuid), public.time_out(uuid, text), public.request_payment(),
  public.mark_my_notices_read(), public.admin_take_request(uuid), public.admin_claim_request(uuid),
  public.adjust_paid(uuid), public.admin_save_line(uuid, uuid, uuid, uuid, integer),
  public.admin_delete_line(uuid, uuid), public.admin_mark_paid(uuid, public.payment_method, text),
  public.admin_allow_time_in_again(uuid), public.day_json(public.work_days),
  public.request_json(public.payment_requests), public.catalog_for(uuid),
  public.employee_snapshot(), public.admin_snapshot()
  from public, anon;
grant execute on function
  public.time_in(), public.save_line(uuid, uuid, uuid, integer), public.delete_line(uuid),
  public.time_out(uuid, text), public.request_payment(), public.mark_my_notices_read(),
  public.admin_claim_request(uuid), public.admin_save_line(uuid, uuid, uuid, uuid, integer),
  public.admin_delete_line(uuid, uuid), public.admin_mark_paid(uuid, public.payment_method, text),
  public.admin_allow_time_in_again(uuid), public.employee_snapshot(), public.admin_snapshot()
  to authenticated;
-- Internal helpers stay closed to the apps.
revoke execute on function
  public.request_total(uuid), public.request_unpriced(uuid), public.role_has_operation(uuid, uuid),
  public.admin_take_request(uuid), public.adjust_paid(uuid), public.day_json(public.work_days),
  public.request_json(public.payment_requests), public.catalog_for(uuid)
  from authenticated;

-- ---------- 10. History check for deleting accounts (new tables) -------------------
create or replace function public.account_has_history(p_profile_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.work_days d where d.employee_id = p_profile_id)
      or exists (select 1 from public.payment_requests r
                  where r.employee_id = p_profile_id or r.reviewer_id = p_profile_id
                     or r.adjusted_by = p_profile_id)
      or exists (select 1 from public.output_changes c where c.changed_by = p_profile_id)
      or exists (select 1 from public.operation_rates o where o.created_by = p_profile_id)
$$;
