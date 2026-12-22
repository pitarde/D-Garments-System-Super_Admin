-- Ken (2026-12-22), red counts:
--   * App, Profile tab: only when the SUPER ADMIN changed the person's
--     details (not Dina's "Allow time in again", not system updates).
--   * Portal, Accounts: only when a NEW account was created.
--   * Portal, Catalog and Audit trail: no count at all.

create or replace function public.badge_pages()
returns text[] language sql stable security definer set search_path = ''
as $$
  select case public.app_role()
    when 'super_admin' then array['overview', 'requests', 'accounts', 'workpay']
    when 'admin' then array['home', 'requests', 'employees', 'profile']
    when 'employee' then array['record', 'output', 'history', 'profile']
    else array[]::text[] end
$$;
-- (Old 'catalog' / 'audit' rows in seen_marks are simply no longer used.)

-- True when one of the details shown on the person's Profile changed.
create or replace function public.profile_details_changed(p_old jsonb, p_new jsonb)
returns boolean language sql immutable set search_path = ''
as $$
  select exists (
    select 1 from unnest(array['full_name', 'email', 'role', 'worker_type', 'job_role_id',
                               'mobile_no', 'address', 'payment_pref', 'gcash_no', 'is_active']) k
     where (p_old->k) is distinct from (p_new->k))
$$;
revoke execute on function public.profile_details_changed(jsonb, jsonb) from public, anon, authenticated;

create or replace function public.my_badges()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_role text := public.app_role();
  v_page text;
  v_seen timestamptz;
  v_count integer;
  v_job uuid;
  v_out jsonb := '{}'::jsonb;
begin
  if v_me is null or not public.is_active_user() then
    return v_out;
  end if;
  select job_role_id into v_job from public.profiles where id = v_me;
  foreach v_page in array public.badge_pages() loop
    select seen_at into v_seen from public.seen_marks where user_id = v_me and page = v_page;
    if v_seen is null then
      insert into public.seen_marks (user_id, page) values (v_me, v_page) on conflict do nothing;
      v_seen := now();
    end if;
    v_count := case
      -- ---------------- Super Admin (portal) ----------------
      when v_role = 'super_admin' and v_page = 'overview' then
        (select count(*) from public.work_days d where d.auto_timed_out and d.time_out > v_seen)
        + (select count(*) from public.payment_requests r
            where r.status = 'awaiting' and r.requested_at + interval '3 days' > v_seen
              and r.requested_at + interval '3 days' <= now())
        + (select count(*) from public.output_lines l join public.work_days d on d.id = l.work_day_id
            where l.created_at > v_seen and l.removed_at is null and d.status <> 'paid'
              and public.rate_on(l.operation_id, d.work_date) is null)
      when v_role = 'super_admin' and v_page = 'requests' then
        (select count(*) from public.registration_requests q
          where q.status = 'pending' and q.created_at > v_seen)
      when v_role = 'super_admin' and v_page = 'accounts' then
        -- Only NEW accounts (also the ones he approved or created himself).
        (select count(*) from public.audit_logs a
          where a.table_name = 'profiles' and a.action = 'insert' and a.at > v_seen
            and a.record_id is distinct from v_me::text)
      when v_role = 'super_admin' and v_page = 'workpay' then
        (select count(*) from public.payment_requests r where r.requested_at > v_seen)
        + (select count(*) from public.payment_requests r where r.paid_at > v_seen)
        + (select count(*) from public.payment_requests r where r.adjusted_at > v_seen)
      -- ---------------- Admin (Dina, app) ----------------
      when v_role = 'admin' and v_page = 'home' then
        (select count(*) from public.work_days d
          where d.zero_reason is not null and d.time_out > v_seen)
        + (select count(*) from public.output_lines l join public.work_days d on d.id = l.work_day_id
            where l.created_at > v_seen and l.removed_at is null and d.status <> 'paid'
              and public.rate_on(l.operation_id, d.work_date) is null)
      when v_role = 'admin' and v_page = 'requests' then
        (select count(*) from public.payment_requests r where r.requested_at > v_seen)
      when v_role = 'admin' and v_page = 'employees' then
        (select count(*) from public.audit_logs a
          where a.table_name = 'profiles' and a.at > v_seen and a.actor_id is distinct from v_me
            and coalesce(a.new_data, a.old_data)->>'role' = 'employee'
            and public.audit_meaningful(a.old_data, a.new_data))
      when v_role in ('admin', 'employee') and v_page = 'profile' then
        -- Only when the SUPER ADMIN changed this person's details.
        (select count(*) from public.audit_logs a
          where a.table_name = 'profiles' and a.action = 'update'
            and a.record_id = v_me::text and a.at > v_seen
            and exists (select 1 from public.profiles s
                         where s.id = a.actor_id and s.role = 'super_admin')
            and public.profile_details_changed(a.old_data, a.new_data))
      -- ---------------- Employee (app) ----------------
      when v_role = 'employee' and v_page = 'record' then
        -- New or changed styles, operations, prices or job-role lists that
        -- concern this employee's job role.
        (select count(*) from public.audit_logs a
          where a.at > v_seen and public.audit_meaningful(a.old_data, a.new_data)
            and ((a.table_name = 'job_role_operations'
                  and coalesce(a.new_data, a.old_data)->>'job_role_id' = v_job::text)
              or (a.table_name = 'operation_rates'
                  and exists (select 1 from public.job_role_operations j
                               where j.job_role_id = v_job
                                 and j.operation_id::text = coalesce(a.new_data, a.old_data)->>'operation_id'))
              or (a.table_name = 'operations' and a.action = 'update'
                  and exists (select 1 from public.job_role_operations j
                               where j.job_role_id = v_job and j.operation_id::text = a.record_id))))
      when v_role = 'employee' and v_page = 'output' then
        -- Dina's changes since the employee last opened Your Output (Ken: a
        -- count goes away when the page is seen; the bell keeps its own
        -- "unread" count until the notifications page is opened).
        (select count(*) from public.output_changes c where c.employee_id = v_me and c.changed_at > v_seen)
      when v_role = 'employee' and v_page = 'history' then
        (select count(*) from public.payment_requests r where r.employee_id = v_me and r.paid_at > v_seen)
        + (select count(*) from public.payment_requests r where r.employee_id = v_me and r.adjusted_at > v_seen)
      else 0 end;
    v_out := v_out || jsonb_build_object(v_page, coalesce(v_count, 0));
  end loop;
  return v_out;
end;
$$;
