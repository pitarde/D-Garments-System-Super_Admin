-- =====================================================================
-- D-Garments System – Migration 11: real-time updates and offline sync
-- (Ken's decisions 2026-12-20, SECOND_BRAIN.md):
--   * The apps hear about changes as they happen (Supabase Realtime) for:
--     work days, output lines, payment requests, Dina's changes (notices)
--     and profiles. Realtime follows the read rules (RLS): an employee only
--     hears about their own rows; staff hear about all.
--   * Employees can record while OFFLINE; the phone syncs later. Time in /
--     Time out then use the PHONE's time (Ken), and the day is marked
--     "saved offline" so Dina can see it (a phone clock can be changed).
--     The phone makes the day id itself, so a retry never adds a day twice.
-- =====================================================================

-- ---------- 1. Realtime -----------------------------------------------------
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['work_days', 'output_lines', 'payment_requests', 'output_changes', 'profiles'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
exception when others then
  -- Local test databases without replication: realtime is a Supabase feature.
  raise notice 'realtime publication skipped: %', sqlerrm;
end;
$$;

-- ---------- 2. "Saved offline" mark ------------------------------------------
alter table public.work_days add column if not exists saved_offline boolean not null default false;

-- A time from the phone is used only when it is believable: not in the
-- future (5 minutes of clock drift allowed) and not older than 14 days.
create or replace function public.phone_time(p_at timestamptz)
returns timestamptz language sql stable set search_path = ''
as $$
  select case when p_at is not null
               and p_at <= now() + interval '5 minutes'
               and p_at >= now() - interval '14 days'
              then p_at else now() end
$$;

-- ---------- 3. Time in / Time out with the phone's day id and time ------------
drop function if exists public.time_in();
drop function if exists public.time_out(uuid, text);

create or replace function public.time_in(
  p_id uuid default null, p_at timestamptz default null, p_offline boolean default false)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_at timestamptz := public.phone_time(p_at);
  v_date date := (v_at at time zone 'Asia/Manila')::date;
  v_last public.work_days;
  v_id uuid;
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  -- Sent before (a retry from the phone): nothing new.
  if p_id is not null then
    select id into v_id from public.work_days where id = p_id and employee_id = v_me;
    if found then return v_id; end if;
  end if;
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
  if v_day.status <> 'recording' then return; end if;               -- retry: already saved
  select count(*) into v_lines from public.output_lines where work_day_id = p_day;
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

-- ---------- 4. Days tell the apps whether they were saved offline ---------------
create or replace function public.day_json(p_day public.work_days)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_day.id, 'employee_id', p_day.employee_id, 'work_date', p_day.work_date,
    'session_no', p_day.session_no, 'status', p_day.status, 'time_in', p_day.time_in,
    'time_out', p_day.time_out, 'zero_reason', p_day.zero_reason, 'request_id', p_day.request_id,
    'saved_offline', p_day.saved_offline,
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

-- ---------- 5. Who may call what -------------------------------------------------
revoke execute on function public.phone_time(timestamptz) from public, anon, authenticated;
revoke execute on function public.time_in(uuid, timestamptz, boolean),
  public.time_out(uuid, text, timestamptz, boolean) from public, anon;
grant execute on function public.time_in(uuid, timestamptz, boolean),
  public.time_out(uuid, text, timestamptz, boolean) to authenticated;
revoke execute on function public.day_json(public.work_days) from public, anon, authenticated;
