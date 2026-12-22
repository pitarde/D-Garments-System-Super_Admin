-- Module 4 – Super Admin Oversight + Ken's new time rule (2026-12-21).
--
-- Ken's answers (2026-12-21, CONFIRMED):
--   * Time in opens at 5:00 AM (Asia/Manila), for everyone (inside and outside).
--   * Forgot to time out -> the day is timed out AUTOMATICALLY at 12:00 AM.
--     A day without output gets the reason "Forgot to time out (auto time out
--     at 12:00 AM)". Such days are marked (auto_timed_out) for everyone.
--   * Portal: "Work & pay" and "Audit trail" (everything), warnings, live updates.
-- The portal only READS here (BR-9: the Super Admin never records, approves
-- or pays).

-- ---------- 0. One clock for the time rules ------------------------------------------
-- now(), except in the local rules test, which creates a table
-- public.test_clock to try 4:30 AM / 8:00 AM at any real time of day. That
-- table never exists in the live database (the apps cannot create tables).
create or replace function public.app_now()
returns timestamptz language plpgsql stable security definer set search_path = ''
as $$
declare v_at timestamptz;
begin
  if to_regclass('public.test_clock') is not null then
    execute 'select max(at) from public.test_clock' into v_at;
  end if;
  return coalesce(v_at, now());
end;
$$;

-- A time from the phone is used only when it is believable (as before).
create or replace function public.phone_time(p_at timestamptz)
returns timestamptz language sql stable set search_path = ''
as $$
  select case when p_at is not null
               and p_at <= public.app_now() + interval '5 minutes'
               and p_at >= public.app_now() - interval '14 days'
              then p_at else public.app_now() end
$$;

-- ---------- 1. Auto time out at 12:00 AM -------------------------------------------
alter table public.work_days add column if not exists auto_timed_out boolean not null default false;

create or replace function public.auto_time_out_reason()
returns text language sql immutable set search_path = ''
as $$ select 'Forgot to time out (auto time out at 12:00 AM)'::text $$;

-- Closes every day still "recording" after its date has ended: time out =
-- 12:00 AM (Manila) of the next day. Runs every hour (pg_cron) and before a
-- Time in; safe to run any number of times. Returns how many days it closed.
create or replace function public.close_forgotten_days()
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  update public.work_days d
     set status = 'recorded',
         time_out = greatest(((d.work_date + 1)::timestamp at time zone 'Asia/Manila'), d.time_in),
         auto_timed_out = true,
         zero_reason = case
           when exists (select 1 from public.output_lines l
                         where l.work_day_id = d.id and l.removed_at is null) then null
           else public.auto_time_out_reason() end
   where d.status = 'recording' and d.work_date < public.manila_today();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Every hour (free pg_cron on Supabase). Skipped where pg_cron is missing
-- (the local rules test); Time in also closes forgotten days first.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'auto-time-out';
  perform cron.schedule('auto-time-out', '1 * * * *', 'select public.close_forgotten_days()');
exception when others then
  raise notice 'pg_cron not available here: %', sqlerrm;
end;
$$;

-- ---------- 2. Time in from 5:00 AM; offline time out after an auto time out ----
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
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  -- Sent before (a retry from the phone): nothing new.
  if p_id is not null then
    select id into v_id from public.work_days where id = p_id and employee_id = v_me;
    if found then return v_id; end if;
  end if;
  -- Ken (2026-12-21): the garments open at 5:00 AM.
  if v_local::time < time '05:00' then
    raise exception 'TIME_IN_TOO_EARLY' using errcode = 'P0001';
  end if;
  perform public.close_forgotten_days();
  select * into v_last from public.work_days
   where employee_id = v_me and work_date = v_date order by session_no desc limit 1;
  if found then
    if v_last.status = 'recording' then return v_last.id; end if;   -- already in: no double
    if not (select allow_time_in_again from public.profiles where id = v_me) then
      raise exception 'ALREADY_TIMED_OUT' using errcode = 'P0001';
    end if;
    update public.profiles set allow_time_in_again = false where id = v_me;
  end if;
  insert into public.work_days (id, employee_id, work_date, session_no, time_in, saved_offline)
  values (coalesce(p_id, gen_random_uuid()), v_me, v_date, coalesce(v_last.session_no, 0) + 1,
          v_at, coalesce(p_offline, false))
  returning id into v_id;
  return v_id;
end;
$$;

-- Like before, plus: a Time out done on the phone (offline) BEFORE midnight
-- that reaches the server after the automatic 12:00 AM time out replaces it.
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
begin
  select * into v_day from public.work_days where id = p_day and employee_id = auth.uid();
  if not found then raise exception 'DAY_NOT_FOUND' using errcode = 'P0001'; end if;
  select count(*) into v_lines from public.output_lines where work_day_id = p_day and removed_at is null;
  if v_day.status = 'recorded' and v_day.auto_timed_out and p_at is not null
     and v_at < v_day.time_out then
    update public.work_days
       set time_out = greatest(v_at, v_day.time_in),
           auto_timed_out = false,
           saved_offline = saved_offline or coalesce(p_offline, false),
           zero_reason = case when v_lines = 0 then coalesce(left(v_reason, 200), zero_reason) end
     where id = p_day;
    return;
  end if;
  if v_day.status <> 'recording' then return; end if;               -- retry: already saved
  if v_lines = 0 and v_reason is null then
    raise exception 'ZERO_REASON_REQUIRED' using errcode = 'P0001';
  end if;
  update public.work_days
     set status = 'recorded',
         time_out = greatest(v_at, v_day.time_in),
         saved_offline = saved_offline or coalesce(p_offline, false),
         zero_reason = case when v_lines = 0 then left(v_reason, 200) end
   where id = p_day;
end;
$$;

-- Lines saved on the phone (offline) for a day that was then auto timed out
-- still arrive, as long as the day is not in a payment request yet.
create or replace function public.save_line(p_id uuid, p_day uuid, p_operation uuid, p_pieces integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.work_days d
                  where d.id = p_day and d.employee_id = v_me
                    and (d.status = 'recording' or (d.status = 'recorded' and d.auto_timed_out)))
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
  -- A line arrived: the day is no longer a zero-output day.
  update public.work_days set zero_reason = null
   where id = p_day and auto_timed_out and zero_reason = public.auto_time_out_reason();
end;
$$;

-- ---------- 3. Days tell the apps about the auto time out --------------------------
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

-- ---------- 4. Portal: Work & pay (read only) ---------------------------------------
-- Every work day from p_from to p_to (Manila dates), the payment requests
-- sent in that period plus every request still waiting, the employees, and
-- the warning counts.
create or replace function public.work_pay_snapshot(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := public.manila_today();
  v_from date := coalesce(p_from, v_today - 6);
  v_to date := coalesce(p_to, v_today);
begin
  perform public.sa_check();
  if v_to < v_from or v_to - v_from > 366 then
    raise exception 'RANGE_INVALID' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'today', v_today, 'from', v_from, 'to', v_to,
    'employees', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'worker_type', p.worker_type,
        'job_role', j.name, 'active', p.is_active) order by lower(p.full_name))
        from public.profiles p left join public.job_roles j on j.id = p.job_role_id
       where p.role = 'employee'), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'employee_id', r.employee_id, 'requested_at', r.requested_at,
        'status', r.status, 'reviewer', (select full_name from public.profiles where id = r.reviewer_id),
        'paid_at', r.paid_at, 'method', r.method, 'note', r.note,
        'paid_amount', r.paid_amount, 'previous_amount', r.previous_amount,
        'adjusted_by', (select full_name from public.profiles where id = r.adjusted_by),
        'adjusted_at', r.adjusted_at,
        'total', public.request_total(r.id), 'unpriced', public.request_unpriced(r.id),
        'day_ids', coalesce((select jsonb_agg(d.id) from public.work_days d where d.request_id = r.id), '[]'::jsonb))
        order by r.requested_at desc)
        from public.payment_requests r
       where r.status = 'awaiting'
          or (r.requested_at at time zone 'Asia/Manila')::date between v_from and v_to
          or (r.paid_at at time zone 'Asia/Manila')::date between v_from and v_to), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(public.day_json(d) order by d.work_date desc, d.session_no desc)
        from public.work_days d
       where d.work_date between v_from and v_to
          or d.request_id in (select r.id from public.payment_requests r
                               where r.status = 'awaiting'
                                  or (r.requested_at at time zone 'Asia/Manila')::date between v_from and v_to
                                  or (r.paid_at at time zone 'Asia/Manila')::date between v_from and v_to)), '[]'::jsonb),
    'warnings', public.oversight_warnings(v_from, v_to));
end;
$$;

-- Warning counts (Ken's list): saved-offline days and forgotten time outs in
-- the period; requests waiting more than 3 days and rate-pending lines NOW.
create or replace function public.oversight_warnings(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'offline_days', (select count(*) from public.work_days d
                      where d.saved_offline and d.work_date between p_from and p_to),
    'forgot_time_out', (select count(*) from public.work_days d
                         where d.work_date between p_from and p_to
                           and (d.auto_timed_out
                                or (d.status = 'recording' and d.work_date < public.manila_today()))),
    'waiting_long', (select count(*) from public.payment_requests r
                      where r.status = 'awaiting' and r.requested_at < now() - interval '3 days'),
    'rate_pending', (select count(*) from public.output_lines l
                      join public.work_days d on d.id = l.work_day_id
                     where l.removed_at is null and d.status <> 'paid'
                       and public.rate_on(l.operation_id, d.work_date) is null))
$$;

-- Overview: this week's warnings (Monday–Sunday) and the counts of now.
create or replace function public.overview_warnings()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := public.manila_today();
  v_monday date := v_today - ((extract(isodow from v_today)::int) - 1);
begin
  perform public.sa_check();
  return public.oversight_warnings(v_monday, v_monday + 6)
         || jsonb_build_object('from', v_monday, 'to', v_monday + 6, 'today', v_today);
end;
$$;

-- ---------- 5. Portal: Audit trail (read only) --------------------------------------
-- One readable list, newest first: Dina's line changes (output_changes) and
-- the automatic log for payments, accounts, sign-up requests, the catalog and
-- prices. Employees' own recording (work_days / output_lines) is left out:
-- that is the work itself, shown in Work & pay. Profile updates that only
-- touch "last seen" are left out too.
create or replace function public.audit_feed(p_from date, p_to date, p_limit integer default 500)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := public.manila_today();
  v_from date := coalesce(p_from, v_today - 29);
  v_to date := coalesce(p_to, v_today);
  v_start timestamptz := v_from::timestamp at time zone 'Asia/Manila';
  v_end timestamptz := (v_to + 1)::timestamp at time zone 'Asia/Manila';
  v_noise text[] := array['last_seen_at', 'updated_at', 'created_at'];
begin
  perform public.sa_check();
  if v_to < v_from or v_to - v_from > 366 then
    raise exception 'RANGE_INVALID' using errcode = 'P0001';
  end if;
  return jsonb_build_object('from', v_from, 'to', v_to, 'items', coalesce((
    select jsonb_agg(x order by (x->>'at')::timestamptz desc)
      from (select x from (
        -- Dina's changes to recorded output.
        select jsonb_build_object(
          'id', c.id, 'at', c.changed_at, 'kind', 'output', 'action', c.kind,
          'actor', (select full_name from public.profiles where id = c.changed_by),
          'actor_role', (select role from public.profiles where id = c.changed_by),
          'subject', (select full_name from public.profiles where id = c.employee_id),
          'work_date', (select work_date from public.work_days where id = c.work_day_id),
          'old', jsonb_build_object(
             'label', (select g.name || ' · ' || o.name from public.operations o
                        join public.garments g on g.id = o.garment_id where o.id = c.old_operation_id),
             'pieces', c.old_pieces),
          'new', jsonb_build_object(
             'label', (select g.name || ' · ' || o.name from public.operations o
                        join public.garments g on g.id = o.garment_id where o.id = c.new_operation_id),
             'pieces', c.new_pieces)) x
          from public.output_changes c
         where c.changed_at >= v_start and c.changed_at < v_end
        union all
        -- The automatic log (accounts, sign-ups, catalog, prices, payments).
        select jsonb_build_object(
          'id', a.id, 'at', a.at,
          'kind', case a.table_name
                    when 'profiles' then 'account'
                    when 'registration_requests' then 'signup'
                    when 'operation_rates' then 'price'
                    when 'payment_requests' then 'payment'
                    else 'catalog' end,
          'table', a.table_name, 'action', a.action,
          'actor', coalesce((select full_name from public.profiles where id = a.actor_id), null),
          'actor_role', (select role from public.profiles where id = a.actor_id),
          'subject', case a.table_name
             when 'profiles' then coalesce(a.new_data, a.old_data)->>'full_name'
             when 'registration_requests' then coalesce(a.new_data, a.old_data)->>'full_name'
             when 'garments' then coalesce(a.new_data, a.old_data)->>'name'
             when 'job_roles' then coalesce(a.new_data, a.old_data)->>'name'
             when 'operations' then (select g.name from public.garments g
                                      where g.id = (coalesce(a.new_data, a.old_data)->>'garment_id')::uuid)
                                    || ' · ' || (coalesce(a.new_data, a.old_data)->>'name')
             when 'operation_rates' then (select g.name || ' · ' || o.name from public.operations o
                                            join public.garments g on g.id = o.garment_id
                                           where o.id = (coalesce(a.new_data, a.old_data)->>'operation_id')::uuid)
             when 'job_role_operations' then
               (select j.name from public.job_roles j
                 where j.id = (coalesce(a.new_data, a.old_data)->>'job_role_id')::uuid)
               || ' – ' || (select g.name || ' · ' || o.name from public.operations o
                             join public.garments g on g.id = o.garment_id
                            where o.id = (coalesce(a.new_data, a.old_data)->>'operation_id')::uuid)
             when 'payment_requests' then (select full_name from public.profiles
                                            where id = (coalesce(a.new_data, a.old_data)->>'employee_id')::uuid)
             else a.record_id end,
          -- Only the fields that changed (all fields for added / deleted rows).
          'changes', coalesce((
             select jsonb_object_agg(k, jsonb_build_object('old', a.old_data->k, 'new', a.new_data->k))
               from (select distinct k from (
                       select jsonb_object_keys(coalesce(a.old_data, '{}'::jsonb)) k
                       union select jsonb_object_keys(coalesce(a.new_data, '{}'::jsonb))) keys) ks
              where not (k = any (v_noise)) and k <> 'id'
                and (a.old_data->k) is distinct from (a.new_data->k)), '{}'::jsonb)) x
          from public.audit_logs a
         where a.at >= v_start and a.at < v_end
           and a.table_name in ('profiles', 'registration_requests', 'garments', 'operations',
                                'operation_rates', 'job_roles', 'job_role_operations', 'payment_requests')
      ) rows
     where x->>'kind' = 'output' or x->'changes' <> '{}'::jsonb
     order by (x->>'at')::timestamptz desc
     limit greatest(1, least(coalesce(p_limit, 500), 2000))) newest), '[]'::jsonb));
end;
$$;

-- ---------- 6. Who may call what -----------------------------------------------------
revoke execute on function public.app_now(), public.phone_time(timestamptz) from public, anon, authenticated;
revoke execute on function public.auto_time_out_reason(), public.close_forgotten_days(),
  public.oversight_warnings(date, date) from public, anon, authenticated;
revoke execute on function public.work_pay_snapshot(date, date), public.overview_warnings(),
  public.audit_feed(date, date, integer) from public, anon;
grant execute on function public.work_pay_snapshot(date, date), public.overview_warnings(),
  public.audit_feed(date, date, integer) to authenticated;
revoke execute on function public.time_in(uuid, timestamptz, boolean),
  public.time_out(uuid, text, timestamptz, boolean),
  public.save_line(uuid, uuid, uuid, integer) from public, anon;
grant execute on function public.time_in(uuid, timestamptz, boolean),
  public.time_out(uuid, text, timestamptz, boolean),
  public.save_line(uuid, uuid, uuid, integer) to authenticated;
revoke execute on function public.day_json(public.work_days) from public, anon, authenticated;

-- ---------- 7. Real time: the portal also sees sign-up requests live ----------------
do $$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public'
                    and tablename = 'registration_requests') then
    alter publication supabase_realtime add table public.registration_requests;
  end if;
exception when others then
  raise notice 'realtime publication skipped: %', sqlerrm;
end;
$$;
