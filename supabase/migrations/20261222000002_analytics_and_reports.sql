-- Module 5 (Analytics) and Module 6 (Reports and 3-weekly archive), 2026-12-22.
--
-- Ken's answers (2026-12-22, CONFIRMED):
--   * LOW OUTPUT = 20% or more below the employee's OWN usual, measured as the
--     peso value of the work per day worked; usual = the 4 weeks before.
--   * PREDICTION for next week = average of the last 4 full weeks (Mon-Sun);
--     "Not enough data yet" until there are at least 2 full weeks.
--   * ARCHIVE = every 3 full weeks (Mon-Sun), only the records of those weeks.
-- Everything here only READS the work and payments; nothing is recorded,
-- approved or paid (BR-9). The rules live here once, so Dina's app and Ken's
-- portal always show the same numbers. Employees cannot open any of it.

-- ---------- 1. Building blocks (not callable by the apps) ---------------------------
-- Every counted output line (not removed by Dina) with its price on that day.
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
    left join lateral (select public.rate_on(l.operation_id, d.work_date) as rate) r on true
   where d.work_date between p_from and p_to
$$;

-- One row per employee with work days in the period. "Finished" leaves out a
-- day that is still being recorded, so today never makes someone look low.
create or replace function public.worker_stats(p_from date, p_to date)
returns table (employee_id uuid, days integer, finished_days integer, zero_days integer,
               auto_days integer, pieces bigint, amount numeric, finished_amount numeric,
               unpriced integer)
language sql stable security definer set search_path = ''
as $$
  with d as (
    select w.employee_id,
           count(distinct w.work_date)::int as days,
           (count(distinct w.work_date) filter (where w.status <> 'recording'))::int as finished_days,
           (count(*) filter (where w.status <> 'recording' and not exists (
              select 1 from public.output_lines l
               where l.work_day_id = w.id and l.removed_at is null)))::int as zero_days,
           (count(*) filter (where w.auto_timed_out))::int as auto_days
      from public.work_days w
     where w.work_date between p_from and p_to
     group by w.employee_id),
  f as (
    select x.employee_id, sum(x.pieces) as pieces, sum(x.amount) as amount,
           coalesce(sum(x.amount) filter (where x.status <> 'recording'), 0) as finished_amount,
           (count(*) filter (where x.rate is null))::int as unpriced
      from public.output_facts(p_from, p_to) x
     group by x.employee_id)
  select d.employee_id, d.days, d.finished_days, d.zero_days, d.auto_days,
         coalesce(f.pieces, 0), coalesce(f.amount, 0), coalesce(f.finished_amount, 0),
         coalesce(f.unpriced, 0)
    from d left join f on f.employee_id = d.employee_id
$$;

create or replace function public.staff_range_check(p_from date, p_to date)
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'NOT_STAFF' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'RANGE_INVALID' using errcode = 'P0001';
  end if;
end;
$$;

-- ---------- 2. Analytics (Dina and Ken) ---------------------------------------------
create or replace function public.analytics_snapshot(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := public.manila_today();
  v_len integer;
  v_prev_from date;
  v_prev_to date;
  v_monday date := v_today - (extract(isodow from v_today)::int - 1);
  v_first date;
  v_first_full date;       -- first Monday fully covered by the records
  v_weeks integer;
  v_now jsonb;
  v_prev jsonb;
  v_series jsonb;
  v_employees jsonb;
  v_operations jsonb;
  v_forecast jsonb;
  v_suggest jsonb;
  v_result jsonb;
begin
  perform public.staff_range_check(p_from, p_to);
  -- Compared with the same number of days just before. A period that is not
  -- over yet is compared with the same part of the one before (Mon-Tue with
  -- last week's Mon-Tue).
  v_len := p_to - p_from + 1;
  v_prev_from := p_from - v_len;
  v_prev_to := greatest(least(p_to, v_today) - v_len, v_prev_from);

  -- Descriptive: the totals, now and before.
  select jsonb_build_object('pieces', coalesce(sum(s.pieces), 0), 'amount', coalesce(sum(s.amount), 0),
           'worker_days', coalesce(sum(s.days), 0), 'workers', count(*),
           'zero_days', coalesce(sum(s.zero_days), 0), 'unpriced', coalesce(sum(s.unpriced), 0))
    into v_now from public.worker_stats(p_from, p_to) s;
  select jsonb_build_object('from', v_prev_from, 'to', v_prev_to,
           'pieces', coalesce(sum(s.pieces), 0), 'amount', coalesce(sum(s.amount), 0),
           'worker_days', coalesce(sum(s.days), 0), 'workers', count(*))
    into v_prev from public.worker_stats(v_prev_from, v_prev_to) s;

  select coalesce(jsonb_agg(jsonb_build_object('date', g.d::date, 'pieces', coalesce(x.pieces, 0),
           'amount', coalesce(x.amount, 0)) order by g.d), '[]'::jsonb)
    into v_series
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(d)
    left join (select f.work_date, sum(f.pieces) as pieces, sum(f.amount) as amount
                 from public.output_facts(p_from, p_to) f group by f.work_date) x
      on x.work_date = g.d::date;

  -- Diagnostic: each employee against their own usual. Not judged ("low" is
  -- null) with fewer than 3 days in the 4 weeks before, or when a price is
  -- missing (the value would look too small).
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.employee_id, 'name', p.full_name, 'worker_type', p.worker_type, 'job_role', j.name,
           'days', e.days, 'zero_days', e.zero_days, 'pieces', e.pieces, 'amount', e.amount,
           'unpriced', e.unpriced, 'per_day', round(e.per_day, 2), 'usual', round(e.usual, 2),
           'change_pct', case when e.judged then round((e.per_day / e.usual - 1) * 100) end,
           'low', case when e.judged then e.per_day <= e.usual * 0.8 end)
           order by e.amount desc, lower(p.full_name)), '[]'::jsonb)
    into v_employees
    from (select s.*, q.per_day, q.usual,
                 (q.per_day is not null and q.usual > 0 and s.unpriced = 0) as judged
            from public.worker_stats(p_from, p_to) s
            left join public.worker_stats(p_from - 28, p_from - 1) b on b.employee_id = s.employee_id
            cross join lateral (select
              s.finished_amount / nullif(s.finished_days, 0) as per_day,
              case when b.finished_days >= 3 then b.finished_amount / b.finished_days end as usual) q
         ) e
    join public.profiles p on p.id = e.employee_id
    left join public.job_roles j on j.id = p.job_role_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', o.operation_id, 'style', o.style, 'operation', o.operation, 'pieces', o.pieces,
           'amount', o.amount, 'workers', o.workers, 'unpriced', o.unpriced,
           'previous', coalesce(b.pieces, 0),
           'behind', o.ops >= 3 and o.pieces <= o.middle * 0.5, 'middle', round(o.middle::numeric))
           order by o.pieces desc, lower(o.style), lower(o.operation)), '[]'::jsonb)
    into v_operations
    from (select y.*, m.middle, m.ops
            from (select f.operation_id, f.style, f.operation, sum(f.pieces) as pieces,
                         sum(f.amount) as amount, count(distinct f.employee_id) as workers,
                         count(*) filter (where f.rate is null) as unpriced
                    from public.output_facts(p_from, p_to) f
                   group by f.operation_id, f.style, f.operation) y
            join (select z.style, count(*) as ops,
                         percentile_cont(0.5) within group (order by z.pieces) as middle
                    from (select f.style, f.operation_id, sum(f.pieces)::double precision as pieces
                            from public.output_facts(p_from, p_to) f
                           group by f.style, f.operation_id) z
                   group by z.style) m on m.style = y.style) o
    left join (select f.operation_id, sum(f.pieces) as pieces
                 from public.output_facts(v_prev_from, v_prev_to) f group by f.operation_id) b
      on b.operation_id = o.operation_id;

  -- Predictive: average of the last 4 full weeks (at least 2 needed).
  select min(work_date) into v_first from public.work_days;
  v_first_full := v_first + ((8 - extract(isodow from v_first)::int) % 7);
  v_weeks := case when v_first is null then 0
                  else greatest(0, least(4, (v_monday - v_first_full) / 7)) end;
  if v_weeks >= 2 then
    select jsonb_build_object('enough', true, 'weeks', v_weeks,
             'from', v_monday + 7, 'to', v_monday + 13,
             'pieces', round(coalesce(sum(f.pieces), 0)::numeric / v_weeks),
             'amount', round(coalesce(sum(f.amount), 0) / v_weeks, 2),
             'history', (select jsonb_agg(jsonb_build_object('from', w.m, 'pieces', w.pieces, 'amount', w.amount)
                                          order by w.m)
                from (select v_monday - 7 * n as m,
                             coalesce(sum(h.pieces), 0) as pieces, coalesce(sum(h.amount), 0) as amount
                        from generate_series(1, v_weeks) n
                        left join public.output_facts(v_monday - 7 * v_weeks, v_monday - 1) h
                          on h.work_date between v_monday - 7 * n and v_monday - 7 * n + 6
                       group by n) w))
      into v_forecast
      from public.output_facts(v_monday - 7 * v_weeks, v_monday - 1) f;
  else
    v_forecast := jsonb_build_object('enough', false, 'weeks', v_weeks,
                                     'from', v_monday + 7, 'to', v_monday + 13);
  end if;

  -- Prescriptive: what to do next, as codes; the app and portal have the texts.
  select coalesce(jsonb_agg(s.x order by s.n, s.k), '[]'::jsonb) into v_suggest from (
    -- 1. Work that cannot be paid because its price is missing.
    select 1 as n, lower(f.style || f.operation) as k,
           jsonb_build_object('code', 'price_missing', 'style', f.style, 'operation', f.operation,
                              'count', count(*)) as x
      from public.work_days d
      join lateral (select l.id, g.name as style, o.name as operation
                      from public.output_lines l
                      join public.operations o on o.id = l.operation_id
                      join public.garments g on g.id = o.garment_id
                     where l.work_day_id = d.id and l.removed_at is null
                       and public.rate_on(l.operation_id, d.work_date) is null) f on true
     where d.status <> 'paid'
     group by f.style, f.operation
    union all
    -- 2. Requests waiting for more than 3 days (same rule as the warnings).
    select 2, lower(p.full_name),
           jsonb_build_object('code', 'request_waiting', 'name', p.full_name,
             'days', floor(extract(epoch from now() - r.requested_at) / 86400)::int)
      from public.payment_requests r join public.profiles p on p.id = r.employee_id
     where r.status = 'awaiting' and r.requested_at < now() - interval '3 days'
    union all
    -- 3. Low against their own usual.
    select 3, lower(e->>'name'),
           jsonb_build_object('code', 'low_output', 'name', e->>'name',
             'percent', abs((e->>'change_pct')::numeric), 'zero_days', (e->>'zero_days')::int)
      from jsonb_array_elements(v_employees) e where (e->>'low')::boolean
    union all
    -- 4. An operation far behind the others of its style (half the middle or less).
    select 4, lower((o->>'style') || (o->>'operation')),
           jsonb_build_object('code', 'operation_behind', 'style', o->>'style',
             'operation', o->>'operation', 'pieces', (o->>'pieces')::int, 'middle', (o->>'middle')::int)
      from jsonb_array_elements(v_operations) o where (o->>'behind')::boolean
    union all
    -- 5. Forgot to time out twice or more in this period.
    select 5, lower(p.full_name),
           jsonb_build_object('code', 'forgot_time_out', 'name', p.full_name, 'count', w.auto_days)
      from public.worker_stats(p_from, p_to) w join public.profiles p on p.id = w.employee_id
     where w.auto_days >= 2) s;

  v_result := jsonb_build_object(
    'today', v_today, 'from', p_from, 'to', p_to,
    'now', v_now, 'previous', v_prev, 'series', v_series,
    'employees', v_employees, 'operations', v_operations,
    'forecast', v_forecast, 'suggestions', v_suggest,
    'unpaid_now', (select coalesce(sum(l.pieces * public.rate_on(l.operation_id, d.work_date)), 0)
                     from public.work_days d
                     join public.output_lines l on l.work_day_id = d.id and l.removed_at is null
                    where d.status <> 'paid'),
    'paid', (select coalesce(sum(r.paid_amount), 0) from public.payment_requests r
              where r.status = 'paid' and (r.paid_at at time zone 'Asia/Manila')::date between p_from and p_to));

  -- Ken's oversight numbers: only for the Super Admin.
  if public.is_super_admin() then
    v_result := v_result || jsonb_build_object('oversight', jsonb_build_object(
      'auto_time_outs', (select count(*) from public.work_days d
                          where d.auto_timed_out and d.work_date between p_from and p_to),
      'zero_days', v_now->'zero_days',
      'corrections', (select count(*) from public.output_changes c
                       where (c.changed_at at time zone 'Asia/Manila')::date between p_from and p_to),
      'requests_paid', (select count(*) from public.payment_requests r
                         where r.status = 'paid'
                           and (r.paid_at at time zone 'Asia/Manila')::date between p_from and p_to),
      'days_to_pay', (select round((avg(extract(epoch from r.paid_at - r.requested_at)) / 86400)::numeric, 1)
                        from public.payment_requests r
                       where r.status = 'paid'
                         and (r.paid_at at time zone 'Asia/Manila')::date between p_from and p_to),
      'adjusted', (select count(*) from public.payment_requests r
                    where r.adjusted_at is not null
                      and (r.adjusted_at at time zone 'Asia/Manila')::date between p_from and p_to)));
  end if;
  return v_result;
end;
$$;

-- ---------- 3. Reports: every record of a period ------------------------------------
create or replace function public.report_data(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with facts as materialized (select * from public.output_facts(p_from, p_to)),
  paid as materialized (
    select r.*, p.full_name as employee from public.payment_requests r
      join public.profiles p on p.id = r.employee_id
     where r.status = 'paid' and (r.paid_at at time zone 'Asia/Manila')::date between p_from and p_to)
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'made_at', now(),
    'summary', jsonb_build_object(
      'workers', (select count(distinct employee_id) from public.work_days where work_date between p_from and p_to),
      'worker_days', (select count(distinct (employee_id, work_date)) from public.work_days
                       where work_date between p_from and p_to),
      'pieces', (select coalesce(sum(pieces), 0) from facts),
      'amount', (select coalesce(sum(amount), 0) from facts),
      'unpriced', (select count(*) from facts where rate is null),
      'paid', (select coalesce(sum(paid_amount), 0) from paid),
      'payments', (select count(*) from paid)),
    'employees', coalesce((select jsonb_agg(jsonb_build_object(
        'name', p.full_name, 'job_role', j.name, 'worker_type', p.worker_type, 'days', s.days,
        'pieces', s.pieces, 'amount', s.amount, 'unpriced', s.unpriced,
        'paid', (select coalesce(sum(x.paid_amount), 0) from paid x where x.employee_id = s.employee_id))
        order by lower(p.full_name))
        from public.worker_stats(p_from, p_to) s
        join public.profiles p on p.id = s.employee_id
        left join public.job_roles j on j.id = p.job_role_id), '[]'::jsonb),
    'operations', coalesce((select jsonb_agg(jsonb_build_object(
        'style', o.style, 'operation', o.operation, 'pieces', o.pieces, 'amount', o.amount,
        'workers', o.workers, 'unpriced', o.unpriced) order by lower(o.style), lower(o.operation))
        from (select style, operation, sum(pieces) as pieces, sum(amount) as amount,
                     count(distinct employee_id) as workers, count(*) filter (where rate is null) as unpriced
                from facts group by operation_id, style, operation) o), '[]'::jsonb),
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'date', f.work_date, 'employee', p.full_name, 'style', f.style, 'operation', f.operation,
        'pieces', f.pieces, 'rate', f.rate, 'amount', case when f.rate is not null then f.amount end,
        'status', f.status) order by f.work_date, lower(p.full_name), lower(f.style), lower(f.operation))
        from facts f join public.profiles p on p.id = f.employee_id), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object(
        'date', d.work_date, 'employee', p.full_name, 'time_in', d.time_in, 'time_out', d.time_out,
        'status', d.status, 'auto_timed_out', d.auto_timed_out, 'zero_reason', d.zero_reason)
        order by d.work_date, lower(p.full_name), d.session_no)
        from public.work_days d join public.profiles p on p.id = d.employee_id
       where d.work_date between p_from and p_to), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
        'employee', x.employee, 'requested_at', x.requested_at, 'paid_at', x.paid_at,
        'amount', x.paid_amount, 'method', x.method, 'note', x.note,
        'reviewer', (select full_name from public.profiles where id = x.reviewer_id),
        'previous_amount', x.previous_amount,
        'adjusted_by', (select full_name from public.profiles where id = x.adjusted_by))
        order by x.paid_at) from paid x), '[]'::jsonb))
$$;

create or replace function public.report_snapshot(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.staff_range_check(p_from, p_to);
  return public.report_data(p_from, p_to);
end;
$$;

-- ---------- 4. The automatic 3-weekly archive -----------------------------------------
-- The full report is saved as it was on that day and never changes again; the
-- PDF and Excel files are made from it. The records themselves always stay.
create table public.report_archives (
  id          uuid primary key default gen_random_uuid(),
  period_from date not null unique,
  period_to   date not null,
  created_at  timestamptz not null default now(),
  data        jsonb not null,
  constraint report_archives_three_weeks check (
    period_to = period_from + 20 and extract(isodow from period_from) = 1)
);
alter table public.report_archives enable row level security;
create policy report_archives_select on public.report_archives for select to authenticated
  using ((select public.is_active_user()) and (select public.is_staff()));
-- Read only for the apps: nobody can add, change or delete an archive.
revoke all on public.report_archives from anon;
revoke insert, update, delete on public.report_archives from authenticated;

-- Saves every 3-week period that is over and not saved yet. The first one
-- starts on the Monday of the first work day; the next ones follow without a
-- gap. Safe to run any number of times. Returns how many it saved.
create or replace function public.create_due_archives(p_today date default null)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, public.manila_today());
  v_from date;
  v_count integer := 0;
begin
  select max(period_to) + 1 into v_from from public.report_archives;
  if v_from is null then
    select min(work_date) - (extract(isodow from min(work_date))::int - 1) into v_from from public.work_days;
  end if;
  while v_from is not null and v_from + 20 < v_today loop
    insert into public.report_archives (period_from, period_to, data)
    values (v_from, v_from + 20, public.report_data(v_from, v_from + 20))
    on conflict (period_from) do nothing;
    v_from := v_from + 21;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- The list (newest first) with the dates of the next one, without the big data.
create or replace function public.archive_list()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_next date;
begin
  if not public.is_staff() then raise exception 'NOT_STAFF' using errcode = 'P0001'; end if;
  select max(period_to) + 1 into v_next from public.report_archives;
  if v_next is null then
    select min(work_date) - (extract(isodow from min(work_date))::int - 1) into v_next from public.work_days;
  end if;
  return jsonb_build_object(
    'next_from', v_next, 'next_to', v_next + 20,
    'archives', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'from', a.period_from, 'to', a.period_to, 'created_at', a.created_at,
        'summary', a.data->'summary') order by a.period_from desc)
        from public.report_archives a), '[]'::jsonb));
end;
$$;

create or replace function public.archive_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_data jsonb;
begin
  if not public.is_staff() then raise exception 'NOT_STAFF' using errcode = 'P0001'; end if;
  select data into v_data from public.report_archives where id = p_id;
  if v_data is null then raise exception 'ARCHIVE_NOT_FOUND' using errcode = 'P0001'; end if;
  return v_data;
end;
$$;

-- Every day at 12:20 AM Manila (16:20 UTC), after the 12:01 AM auto time out.
-- Free pg_cron; skipped where it is missing (the local rules test).
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'three-week-archive';
  perform cron.schedule('three-week-archive', '20 16 * * *', 'select public.create_due_archives()');
exception when others then
  raise notice 'pg_cron not available here: %', sqlerrm;
end;
$$;

-- ---------- 5. Who may call what --------------------------------------------------------
revoke execute on function public.output_facts(date, date), public.worker_stats(date, date),
  public.staff_range_check(date, date), public.report_data(date, date),
  public.create_due_archives(date) from public, anon, authenticated;
revoke execute on function public.analytics_snapshot(date, date), public.report_snapshot(date, date),
  public.archive_list(), public.archive_get(uuid) from public, anon;
grant execute on function public.analytics_snapshot(date, date), public.report_snapshot(date, date),
  public.archive_list(), public.archive_get(uuid) to authenticated;
