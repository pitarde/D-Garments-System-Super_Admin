-- Ready for real use (Ken, 2026-12-24):
--   * Time in opens at 5:00 AM again (it was off for testing since 2026-12-23);
--   * "Allow time in again" (testing only) is gone: one Time in per day;
--   * the data for the portal's Download backup button.

-- ---------- 1. Time in from 5:00 AM --------------------------------------------------
create or replace function public.time_in_opens() returns time
language sql immutable set search_path = '' as $$ select time '05:00' $$;

-- ---------- 2. No second Time in on the same day ---------------------------------------
drop function if exists public.admin_allow_time_in_again(uuid);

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
       or (v_last.status = 'recorded' and v_late) then
      if p_id is not null then
        insert into public.day_aliases (alias_id, work_day_id) values (p_id, v_last.id)
        on conflict do nothing;
      end if;
      if v_late then update public.work_days set saved_offline = true where id = v_last.id; end if;
      return v_last.id;
    end if;
    raise exception 'ALREADY_TIMED_OUT' using errcode = 'P0001';
  end if;
  insert into public.work_days (id, employee_id, work_date, time_in, saved_offline)
  values (coalesce(p_id, gen_random_uuid()), v_me, v_date,
          v_at, v_late)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.employee_snapshot()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_me uuid := auth.uid();
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'today', public.manila_today(),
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

alter table public.profiles drop column if exists allow_time_in_again;

-- ---------- 3. Backup ------------------------------------------------------------------
-- Every record that can't be made again, for the Super Admin only. Left out:
-- the counters of the sign-in and sign-up limits. Passwords are not in it
-- (Supabase keeps them; nobody can read them).
create or replace function public.backup_data()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  t text;
  v_rows jsonb;
  v_all jsonb := '{}'::jsonb;
begin
  perform public.sa_check();
  foreach t in array array['job_roles', 'garments', 'operations', 'job_role_operations', 'profiles',
                           'operation_rates', 'registration_requests', 'payment_requests', 'work_days',
                           'output_lines', 'output_changes', 'day_aliases', 'report_archives',
                           'seen_marks', 'audit_logs'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', t) into v_rows;
    v_all := v_all || jsonb_build_object(t, v_rows);
  end loop;
  return jsonb_build_object('app', 'd-garments', 'version', 1, 'made_at', now(), 'tables', v_all);
end;
$$;
revoke execute on function public.backup_data() from public, anon;
grant execute on function public.backup_data() to authenticated;
