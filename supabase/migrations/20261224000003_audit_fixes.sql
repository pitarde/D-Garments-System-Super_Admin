-- Fixes after the audit of 2026-12-24 (Ken's decisions of the same day):
--   * Deactivated employee with unpaid work: Dina still sees and pays it.
--   * Two phones on one day: the output of the second phone joins that day.
--   * A paid line keeps the price it was paid at.
--   * Deleting an account or a sign-up request also removes the person's
--     details from the audit log, at once.
--   * Sign-up requests are limited; the server decides what "Saved offline" is.
--   * The apps only download what their screens show.

-- ---------- 1. A paid line keeps its price ------------------------------------------
alter table public.output_lines add column if not exists paid_rate numeric(12, 2);
comment on column public.output_lines.paid_rate is 'The price this line was paid at (null = not paid yet)';

alter table public.output_lines disable trigger user;
update public.output_lines l set paid_rate = public.rate_on(l.operation_id, d.work_date)
  from public.work_days d
 where d.id = l.work_day_id and d.status = 'paid' and l.removed_at is null and l.paid_rate is null;
alter table public.output_lines enable trigger user;

create or replace function public.request_total(p_request uuid)
returns numeric language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(l.pieces * coalesce(l.paid_rate, public.rate_on(l.operation_id, d.work_date))), 0)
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
   where d.request_id = p_request and coalesce(l.paid_rate, public.rate_on(l.operation_id, d.work_date)) is null
$$;

create or replace function public.output_facts(p_from date, p_to date)
returns table (day_id uuid, employee_id uuid, work_date date, status public.day_status,
               line_id uuid, operation_id uuid, style text, operation text,
               pieces integer, rate numeric, amount numeric)
language sql stable security definer set search_path = ''
as $$
  select d.id, d.employee_id, d.work_date, d.status, l.id, l.operation_id,
         g.name::text, o.name::text, l.pieces, r.rate, coalesce(l.pieces * r.rate, 0)
    from public.work_days d
    join public.output_lines l on l.work_day_id = d.id and l.removed_at is null
    join public.operations o on o.id = l.operation_id
    join public.garments g on g.id = o.garment_id
    left join lateral (select coalesce(l.paid_rate, public.rate_on(l.operation_id, d.work_date)) as rate) r on true
   where d.work_date between p_from and p_to
$$;

create or replace function public.day_json(p_day public.work_days)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_day.id, 'employee_id', p_day.employee_id, 'work_date', p_day.work_date,
    'session_no', p_day.session_no, 'status', p_day.status, 'time_in', p_day.time_in,
    'time_out', p_day.time_out, 'zero_reason', p_day.zero_reason, 'request_id', p_day.request_id,
    'saved_offline', p_day.saved_offline, 'auto_timed_out', p_day.auto_timed_out,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'operation_id', l.operation_id, 'operation', o.name, 'style', g.name,
        'pieces', l.pieces, 'rate', coalesce(l.paid_rate, public.rate_on(l.operation_id, p_day.work_date)),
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

-- Fixes the price of every line of a paid request that has none yet.
create or replace function public.keep_paid_prices(p_request uuid)
returns void language sql security definer set search_path = ''
as $$
  update public.output_lines l set paid_rate = public.rate_on(l.operation_id, d.work_date)
    from public.work_days d
   where d.id = l.work_day_id and d.request_id = p_request
     and l.removed_at is null and l.paid_rate is null
$$;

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
  perform public.keep_paid_prices(p_request);
  update public.payment_requests
     set paid_amount = public.request_total(p_request),
         previous_amount = coalesce(previous_amount, v_req.paid_amount),
         adjusted_by = auth.uid(), adjusted_at = now()
   where id = p_request;
end;
$$;

-- ---------- 2. Deactivated people with unpaid work -----------------------------------
create or replace function public.is_active_role(p_id uuid, p_role public.user_role)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.profiles where id = p_id and is_active and role = p_role) $$;

-- Someone who can't send a payment request any more: their open day is closed
-- and their recorded days go to Dina as one request (after the open one, if any).
create or replace function public.request_for_inactive(p_employee uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  update public.work_days d
     set status = 'recorded', time_out = greatest(public.app_now(), d.time_in),
         zero_reason = case when exists (select 1 from public.output_lines l
                                          where l.work_day_id = d.id and l.removed_at is null)
                            then null else 'Account deactivated' end
   where d.employee_id = p_employee and d.status = 'recording';
  if exists (select 1 from public.payment_requests where employee_id = p_employee and status = 'awaiting')
     or not exists (select 1 from public.work_days d join public.output_lines l on l.work_day_id = d.id
                     where d.employee_id = p_employee and d.status = 'recorded' and l.removed_at is null) then
    return;
  end if;
  insert into public.payment_requests (employee_id) values (p_employee) returning id into v_id;
  update public.work_days set status = 'awaiting', request_id = v_id
   where employee_id = p_employee and status = 'recorded';
end;
$$;

create or replace function public.employee_left()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform public.request_for_inactive(new.id);
  return null;
end;
$$;
drop trigger if exists profiles_employee_left on public.profiles;
create trigger profiles_employee_left after update on public.profiles for each row
  when (old.role = 'employee' and old.is_active and not (new.role = 'employee' and new.is_active))
  execute function public.employee_left();

-- ---------- 3. Reviewer: another admin may take over when the reviewer is gone -------
create or replace function public.admin_take_request(p_request uuid)
returns public.payment_requests language plpgsql security definer set search_path = ''
as $$
declare v_req public.payment_requests;
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = 'P0001'; end if;
  select * into v_req from public.payment_requests where id = p_request for update;
  if not found then raise exception 'REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  if v_req.reviewer_id is not null and v_req.reviewer_id <> auth.uid()
     and not public.is_active_role(v_req.reviewer_id, 'admin') then
    -- The reviewer's account is closed. A paid request keeps who paid it.
    if v_req.status = 'paid' then return v_req; end if;
    v_req.reviewer_id := null;
  end if;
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
   where id = p_request and status = 'awaiting' and (reviewer_id is null or not public.is_active_role(reviewer_id, 'admin'));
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
  if p_pieces is null or p_pieces < 1 or p_pieces > 99999 then
    raise exception 'PIECES_INVALID' using errcode = 'P0001';
  end if;
  select * into v_old from public.output_lines
   where id = p_line and work_day_id = p_day and removed_at is null;
  -- The pieces of a line can always be corrected, also when its operation was
  -- switched off or is no longer in the person's job role.
  if v_old.operation_id is distinct from p_operation
     and not public.role_has_operation(v_req.employee_id, p_operation) then
    raise exception 'OPERATION_NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if v_old.id is not null then
    update public.output_lines
       set operation_id = p_operation, pieces = p_pieces,
           paid_rate = case when operation_id = p_operation then paid_rate end,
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
  perform public.keep_paid_prices(p_request);
  update public.work_days set status = 'paid' where request_id = p_request;
  -- Days that were still left of someone who is deactivated: the next request.
  if not public.is_active_role(v_req.employee_id, 'employee') then
    perform public.request_for_inactive(v_req.employee_id);
  end if;
  return v_total;
end;
$$;

create or replace function public.request_json(p_req public.payment_requests)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_req.id, 'employee_id', p_req.employee_id, 'requested_at', p_req.requested_at,
    'status', p_req.status, 'reviewer', (select full_name from public.profiles where id = p_req.reviewer_id
                    and (p_req.status = 'paid' or (is_active and role = 'admin'))),
    'reviewer_left', p_req.reviewer_id is not null and not public.is_active_role(p_req.reviewer_id, 'admin'),
    'paid_at', p_req.paid_at, 'method', p_req.method, 'note', p_req.note,
    'paid_amount', p_req.paid_amount, 'previous_amount', p_req.previous_amount,
    'adjusted_by', (select full_name from public.profiles where id = p_req.adjusted_by),
    'adjusted_at', p_req.adjusted_at,
    'days', coalesce((select jsonb_agg(public.day_json(d) order by d.work_date desc, d.session_no desc)
                        from public.work_days d where d.request_id = p_req.id), '[]'::jsonb))
$$;

-- ---------- 4. Two phones on one day, and what "offline" means ----------------------
-- The day id a second phone made for a day that already existed.
create table if not exists public.day_aliases (
  alias_id    uuid primary key,
  work_day_id uuid not null references public.work_days (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists day_aliases_day on public.day_aliases (work_day_id);
alter table public.day_aliases enable row level security; -- no policy: functions only
revoke all on public.day_aliases from anon, authenticated;

-- The caller's own day, also by the id a second phone gave it.
create or replace function public.my_day(p_day uuid)
returns public.work_days language sql stable security definer set search_path = ''
as $$
  select d.* from public.work_days d
   where d.employee_id = auth.uid()
     and d.id = coalesce((select a.work_day_id from public.day_aliases a where a.alias_id = p_day), p_day)
$$;

-- Reached the server more than 2 minutes after it happened on the phone.
create or replace function public.sent_late(p_at timestamptz)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(p_at < public.app_now() - interval '2 minutes'
                  and p_at >= public.app_now() - interval '14 days', false)
$$;

create or replace function public.time_in(
  p_id uuid default null, p_at timestamptz default null, p_offline boolean default false)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_at timestamptz := public.phone_time(p_at);
  v_local timestamp := v_at at time zone 'Asia/Manila';
  v_date date := v_local::date;
  v_last public.work_days;
  v_id uuid;
  v_late boolean := coalesce(p_offline, false) or public.sent_late(p_at);
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  -- Sent before (a retry from the phone): nothing new.
  if p_id is not null then
    select id into v_id from public.work_days where id = p_id and employee_id = v_me;
    if found then return v_id; end if;
    select id into v_id from public.my_day(p_id);
    if v_id is not null then return v_id; end if;
  end if;
  -- Ken (2026-12-21): the garments open at 5:00 AM (see time_in_opens).
  if v_local::time < public.time_in_opens() then
    raise exception 'TIME_IN_TOO_EARLY' using errcode = 'P0001';
  end if;
  perform public.close_forgotten_days();
  select * into v_last from public.work_days
   where employee_id = v_me and work_date = v_date order by session_no desc limit 1;
  if found then
    -- Already in, or (offline on a second phone, Ken 2026-12-24) timed out on
    -- the first phone but not requested yet: the same day, never a double.
    if v_last.status = 'recording'
       or (v_last.status = 'recorded' and v_late
           and not (select allow_time_in_again from public.profiles where id = v_me)) then
      if p_id is not null then
        insert into public.day_aliases (alias_id, work_day_id) values (p_id, v_last.id)
        on conflict do nothing;
      end if;
      if v_late then update public.work_days set saved_offline = true where id = v_last.id; end if;
      return v_last.id;
    end if;
    if not (select allow_time_in_again from public.profiles where id = v_me) then
      raise exception 'ALREADY_TIMED_OUT' using errcode = 'P0001';
    end if;
    update public.profiles set allow_time_in_again = false where id = v_me;
  end if;
  insert into public.work_days (id, employee_id, work_date, session_no, time_in, saved_offline)
  values (coalesce(p_id, gen_random_uuid()), v_me, v_date, coalesce(v_last.session_no, 0) + 1,
          v_at, v_late)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.time_out(
  p_day uuid, p_zero_reason text default null, p_at timestamptz default null,
  p_offline boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_day public.work_days;
  v_lines integer;
  v_reason text := nullif(btrim(coalesce(p_zero_reason, '')), '');
  v_at timestamptz := public.phone_time(p_at);
  v_late boolean := coalesce(p_offline, false) or public.sent_late(p_at);
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  select * into v_day from public.my_day(p_day);
  if v_day.id is null then raise exception 'DAY_NOT_FOUND' using errcode = 'P0001'; end if;
  select count(*) into v_lines from public.output_lines where work_day_id = v_day.id and removed_at is null;
  if v_day.status = 'recorded' and v_day.auto_timed_out and p_at is not null
     and v_at < v_day.time_out then
    update public.work_days
       set time_out = greatest(v_at, v_day.time_in),
           auto_timed_out = false,
           saved_offline = saved_offline or v_late,
           zero_reason = case when v_lines = 0 then coalesce(left(v_reason, 200), zero_reason) end
     where id = v_day.id;
    return;
  end if;
  -- The second phone worked longer than the first one.
  if v_day.status = 'recorded' and v_day.id <> p_day and v_late and v_at > v_day.time_out then
    update public.work_days set time_out = v_at where id = v_day.id;
    return;
  end if;
  if v_day.status <> 'recording' then return; end if;               -- retry: already saved
  if v_lines = 0 and v_reason is null then
    raise exception 'ZERO_REASON_REQUIRED' using errcode = 'P0001';
  end if;
  update public.work_days
     set status = 'recorded',
         time_out = greatest(v_at, v_day.time_in),
         saved_offline = saved_offline or v_late,
         zero_reason = case when v_lines = 0 then left(v_reason, 200) end
   where id = v_day.id;
end;
$$;

-- p_at = when it was typed on the phone. A line typed offline still arrives
-- after the day was timed out (automatically, or on another phone), as long as
-- payment was not requested; Dina then sees the Saved offline mark.
drop function if exists public.save_line(uuid, uuid, uuid, integer);
create or replace function public.save_line(
  p_id uuid, p_day uuid, p_operation uuid, p_pieces integer, p_at timestamptz default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_day public.work_days;
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  select * into v_day from public.my_day(p_day);
  if v_day.id is null
     or not (v_day.status = 'recording'
             or (v_day.status = 'recorded' and (v_day.auto_timed_out or public.sent_late(p_at)))) then
    raise exception 'DAY_CLOSED' using errcode = 'P0001';
  end if;
  if not public.role_has_operation(v_me, p_operation) then
    raise exception 'OPERATION_NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_pieces is null or p_pieces < 1 or p_pieces > 99999 then
    raise exception 'PIECES_INVALID' using errcode = 'P0001';
  end if;
  insert into public.output_lines (id, work_day_id, operation_id, pieces)
  values (p_id, v_day.id, p_operation, p_pieces)
  on conflict (id) do update set operation_id = excluded.operation_id, pieces = excluded.pieces
   where public.output_lines.work_day_id = v_day.id;
  -- A line arrived: the day is no longer a zero-output day.
  if v_day.status = 'recorded' then
    update public.work_days set zero_reason = null, saved_offline = true where id = v_day.id;
  end if;
end;
$$;

drop function if exists public.delete_line(uuid);
create or replace function public.delete_line(p_id uuid, p_at timestamptz default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_day public.work_days;
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  select d.* into v_day from public.work_days d join public.output_lines l on l.work_day_id = d.id
   where l.id = p_id and d.employee_id = auth.uid();
  if v_day.id is null then return; end if;                         -- retry: already gone
  if not (v_day.status = 'recording'
          or (v_day.status = 'recorded' and (v_day.auto_timed_out or public.sent_late(p_at)))) then
    raise exception 'DAY_CLOSED' using errcode = 'P0001';
  end if;
  delete from public.output_lines where id = p_id;
  if v_day.status = 'recorded' then
    update public.work_days d
       set saved_offline = true,
           zero_reason = case when exists (select 1 from public.output_lines l where l.work_day_id = d.id)
                              then null else coalesce(d.zero_reason, public.auto_time_out_reason()) end
     where d.id = v_day.id;
  end if;
end;
$$;

create or replace function public.mark_my_notices_read()
returns void language sql security definer set search_path = ''
as $$
  update public.output_changes set read_at = now()
   where employee_id = auth.uid() and read_at is null and public.is_active_user()
$$;

create or replace function public.delete_my_notices(p_ids uuid[])
returns void language sql security definer set search_path = ''
as $$
  update public.output_changes
     set deleted_at = now(), read_at = coalesce(read_at, now())
   where employee_id = auth.uid() and id = any(p_ids) and deleted_at is null and public.is_active_user()
$$;

-- ---------- 5. Only what the screens show --------------------------------------------
-- The paid lists show 10 days (paidHistoryDays in the app). One day more here,
-- so a phone with another time zone never misses one.
create or replace function public.paid_shown_from()
returns timestamptz language sql stable set search_path = ''
as $$ select (public.manila_today() - 10)::timestamp at time zone 'Asia/Manila' $$;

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
                        from public.work_days d where d.employee_id = v_me
                         and (d.status <> 'paid' or d.work_date = public.manila_today()
                              or exists (select 1 from public.payment_requests r
                                          where r.id = d.request_id and r.paid_at >= public.paid_shown_from())
                              or exists (select 1 from public.output_changes c
                                          where c.work_day_id = d.id and c.deleted_at is null))), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', r.id, 'requested_at', r.requested_at, 'status', r.status,
                    'paid_at', r.paid_at, 'method', r.method, 'note', r.note,
                    'paid_amount', r.paid_amount) order by r.requested_at desc)
                    from public.payment_requests r where r.employee_id = v_me
                     and (r.status = 'awaiting' or r.paid_at >= public.paid_shown_from())), '[]'::jsonb),
    'notices', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', c.id, 'kind', c.kind, 'work_date', d.work_date, 'changed_at', c.changed_at,
                    'by', (select full_name from public.profiles where id = c.changed_by),
                    'read', c.read_at is not null) order by c.changed_at desc)
                    from public.output_changes c join public.work_days d on d.id = c.work_day_id
                   where c.employee_id = v_me and c.deleted_at is null), '[]'::jsonb));
end;
$$;

create or replace function public.admin_snapshot()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'today', public.manila_today(),
    'employees', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'worker_type', p.worker_type, 'job_role', j.name,
        'method', p.payment_pref, 'mobile', p.mobile_no, 'gcash_no', p.gcash_no,
        'address', p.address, 'active', p.is_active and p.role = 'employee',
        'allow_time_in_again', p.allow_time_in_again,
        'today', (select case when bool_or(d.status = 'recording') then 'recording'
                              when count(*) > 0 then 'timed_out' else 'not_timed_in' end
                    from public.work_days d where d.employee_id = p.id and d.work_date = public.manila_today()),
        'unrequested_days', coalesce((select jsonb_agg(public.day_json(d) order by d.work_date desc, d.session_no desc)
                                        from public.work_days d where d.employee_id = p.id and d.status = 'recorded'), '[]'::jsonb),
        'catalog', public.catalog_for(p.id))
        order by p.full_name)
        from public.profiles p left join public.job_roles j on j.id = p.job_role_id
       where (p.role = 'employee' and p.is_active)
          -- Also people who left, while there is something to pay or to show.
          or exists (select 1 from public.payment_requests r where r.employee_id = p.id
                      and (r.status = 'awaiting' or r.paid_at >= public.paid_shown_from()))), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(public.request_json(r) order by r.requested_at)
                            from public.payment_requests r
                           where r.status = 'awaiting' or r.paid_at >= public.paid_shown_from()), '[]'::jsonb));
end;
$$;

-- ---------- 6. Sign-up requests have a limit -----------------------------------------
create table if not exists public.signup_attempts (
  id     bigint generated always as identity primary key,
  sender text,                       -- a fingerprint of the internet address, never the address
  at     timestamptz not null default now()
);
create index if not exists signup_attempts_at on public.signup_attempts (at);
alter table public.signup_attempts enable row level security; -- no policy: functions only
revoke all on public.signup_attempts from anon, authenticated;

-- The fingerprints are gone after a day (free pg_cron; missing in the local test).
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'signup-attempts-clean';
  perform cron.schedule('signup-attempts-clean', '30 * * * *',
    $c$delete from public.signup_attempts where at < now() - interval '1 day'$c$);
exception when others then
  raise notice 'pg_cron not available here: %', sqlerrm;
end;
$$;

-- Answers in "problem" instead of an error, so that a refused try counts too.
drop function if exists public.submit_registration_request(text, text, text, text, public.worker_type, uuid);
create or replace function public.submit_registration_request(
  p_full_name text, p_email text, p_mobile_no text, p_address text,
  p_worker_type public.worker_type, p_job_role_id uuid)
returns table (request_id uuid, status_token uuid, problem text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_ip text := coalesce(v_headers ->> 'cf-connecting-ip', btrim(split_part(v_headers ->> 'x-forwarded-for', ',', 1)));
  v_sender text := md5('d-garments:' || nullif(v_ip, ''));
begin
  perform pg_advisory_xact_lock(20261224);
  delete from public.signup_attempts where at < now() - interval '1 day';
  -- 10 tries an hour from one connection, 60 an hour and 100 waiting in all.
  if (select count(*) from public.signup_attempts where sender = v_sender and at > now() - interval '1 hour') >= 10
     or (select count(*) from public.signup_attempts where at > now() - interval '1 hour') >= 60
     or (select count(*) from public.registration_requests where status = 'pending') >= 100 then
    return query select null::uuid, null::uuid, 'TOO_MANY_REQUESTS'::text;
    return;
  end if;
  insert into public.signup_attempts (sender) values (v_sender);

  if exists (select 1 from public.profiles p where p.email = v_email) then
    return query select null::uuid, null::uuid, 'ALREADY_REGISTERED'::text; return;
  end if;
  if exists (select 1 from public.registration_requests r where r.email = v_email and r.status = 'pending') then
    return query select null::uuid, null::uuid, 'REQUEST_PENDING'::text; return;
  end if;
  if exists (select 1 from public.registration_requests r where r.email = v_email and r.status = 'declined') then
    return query select null::uuid, null::uuid, 'REQUEST_DECLINED'::text; return;
  end if;
  if not exists (select 1 from public.job_roles j where j.id = p_job_role_id and j.is_active) then
    raise exception 'INVALID_JOB_ROLE' using errcode = 'P0001';
  end if;

  return query
  insert into public.registration_requests as q
    (full_name, email, mobile_no, address, worker_type, job_role_id)
  values
    (regexp_replace(btrim(p_full_name), '\s+', ' ', 'g'), v_email, btrim(p_mobile_no),
     btrim(p_address), p_worker_type, p_job_role_id)
  returning q.id, q.status_token, null::text;
end;
$$;

-- ---------- 7. Audit log: no personal details of deleted people ----------------------
-- Opening the app ("last used") is not worth a line in the log.
create or replace function public.write_audit_log()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' and v_old - 'last_seen_at' - 'updated_at' = v_new - 'last_seen_at' - 'updated_at' then
    return null;
  end if;
  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), lower(tg_op), tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id',
             v_new ->> 'entry_id', v_old ->> 'entry_id',
             v_new ->> 'operation_id', v_old ->> 'operation_id'),
    v_old - 'status_token', v_new - 'status_token');
  return null;  -- AFTER trigger
end;
$$;

-- The log stays unchangeable, except for removing these details.
create or replace function public.audit_logs_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and current_setting('app.forget_person', true) = 'on' then return new; end if;
  raise exception 'audit_logs records cannot be changed or deleted.' using errcode = 'P0001';
end;
$$;
drop trigger if exists audit_logs_immutable on public.audit_logs;
create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function public.audit_logs_guard();

create or replace function public.forget_person(p_table text, p_record text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_keys text[] := array['full_name', 'username', 'email', 'mobile_no', 'address', 'gcash_no', 'decline_reason', 'status_token'];
begin
  perform set_config('app.forget_person', 'on', true);
  update public.audit_logs set old_data = old_data - v_keys, new_data = new_data - v_keys
   where table_name = p_table and record_id = p_record;
  perform set_config('app.forget_person', 'off', true);
end;
$$;

create or replace function public.person_deleted()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'profiles' then
    delete from public.registration_requests where email = old.email;
  end if;
  perform public.forget_person(tg_table_name, old.id::text);
  return null;
end;
$$;
-- "zz": after the audit trigger wrote the deletion itself.
drop trigger if exists zz_person_deleted on public.profiles;
create trigger zz_person_deleted after delete on public.profiles
  for each row execute function public.person_deleted();
drop trigger if exists zz_person_deleted on public.registration_requests;
create trigger zz_person_deleted after delete on public.registration_requests
  for each row execute function public.person_deleted();

-- People deleted before today.
select public.forget_person(x.table_name, x.record_id)
  from (select distinct a.table_name, a.record_id from public.audit_logs a
         where (a.table_name = 'profiles' and not exists (select 1 from public.profiles p where p.id::text = a.record_id))
            or (a.table_name = 'registration_requests'
                and not exists (select 1 from public.registration_requests r where r.id::text = a.record_id))) x;

-- ---------- 8. Rights and indexes ------------------------------------------------------
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;

create index if not exists job_role_operations_operation on public.job_role_operations (operation_id);
create index if not exists operation_rates_created_by on public.operation_rates (created_by);
create index if not exists output_changes_changed_by on public.output_changes (changed_by);
create index if not exists output_changes_new_operation on public.output_changes (new_operation_id);
create index if not exists output_changes_old_operation on public.output_changes (old_operation_id);
create index if not exists output_changes_day on public.output_changes (work_day_id);
create index if not exists output_lines_operation on public.output_lines (operation_id);
create index if not exists output_lines_original_operation on public.output_lines (original_operation_id);
create index if not exists output_lines_removed_by on public.output_lines (removed_by);
create index if not exists payment_requests_adjusted_by on public.payment_requests (adjusted_by);
create index if not exists payment_requests_reviewer on public.payment_requests (reviewer_id);
create index if not exists profiles_job_role on public.profiles (job_role_id);
create index if not exists registration_requests_job_role on public.registration_requests (job_role_id);
create index if not exists registration_requests_profile on public.registration_requests (profile_id);
create index if not exists registration_requests_reviewed_by on public.registration_requests (reviewed_by);

revoke execute on function
  public.keep_paid_prices(uuid), public.is_active_role(uuid, public.user_role), public.request_for_inactive(uuid),
  public.employee_left(), public.my_day(uuid), public.sent_late(timestamptz), public.paid_shown_from(),
  public.audit_logs_guard(), public.forget_person(text, text), public.person_deleted()
  from public, anon, authenticated;
revoke execute on function public.save_line(uuid, uuid, uuid, integer, timestamptz),
  public.delete_line(uuid, timestamptz) from public, anon;
grant execute on function public.save_line(uuid, uuid, uuid, integer, timestamptz),
  public.delete_line(uuid, timestamptz) to authenticated;
revoke execute on function public.submit_registration_request(text, text, text, text, public.worker_type, uuid) from public;
grant execute on function public.submit_registration_request(text, text, text, text, public.worker_type, uuid) to anon, authenticated;

-- Work of people who were deactivated before today.
select public.request_for_inactive(p.id) from public.profiles p where not (p.is_active and p.role = 'employee');
