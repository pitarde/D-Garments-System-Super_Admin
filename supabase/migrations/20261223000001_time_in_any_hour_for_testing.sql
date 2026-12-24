-- Ken (2026-12-23): the 5:00 AM rule for Time in is OFF while the app is being
-- developed and tested, so Time in works at any hour.
--
-- BEFORE THE REAL USE, switch it on again with a new migration:
--   create or replace function public.time_in_opens() returns time
--   language sql immutable set search_path = '' as $$ select time '05:00' $$;
-- and set timeInOpensHour back to 5 in the app (output_models.dart).

create or replace function public.time_in_opens() returns time
language sql immutable set search_path = '' as $$ select time '00:00' $$;
revoke execute on function public.time_in_opens() from public, anon, authenticated;

-- Same as before, but the opening hour comes from time_in_opens().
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
  -- Ken (2026-12-21): the garments open at 5:00 AM (see time_in_opens).
  if v_local::time < public.time_in_opens() then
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
