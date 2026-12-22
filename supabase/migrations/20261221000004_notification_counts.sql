-- Ken's M4-10 note (2026-12-21): red notification counts on ALL pages / tabs
-- for the Super Admin (portal), the Admin and employees (app). A count is
-- the number of new things on that page since the person last opened it;
-- opening the page clears it (mark_seen). Each person's marks are their own.

-- ---------- 1. When each person last opened each page --------------------------------
create table if not exists public.seen_marks (
  user_id  uuid not null references public.profiles (id) on delete cascade,
  page     text not null check (length(page) between 2 and 30),
  seen_at  timestamptz not null default now(),
  primary key (user_id, page)
);
alter table public.seen_marks enable row level security;
drop policy if exists seen_marks_select on public.seen_marks;
create policy seen_marks_select on public.seen_marks
  for select to authenticated using (user_id = (select auth.uid()));
grant select on public.seen_marks to authenticated;
-- Written only through mark_seen / my_badges below.

-- The pages of each role (a count per page).
create or replace function public.badge_pages()
returns text[] language sql stable security definer set search_path = ''
as $$
  select case public.app_role()
    when 'super_admin' then array['overview', 'requests', 'accounts', 'catalog', 'workpay', 'audit']
    when 'admin' then array['home', 'requests', 'employees', 'profile']
    when 'employee' then array['record', 'output', 'history', 'profile']
    else array[]::text[] end
$$;

-- True when an audit_logs row changed something people care about (not only
-- "last seen", timestamps, the internal order or the sign-up device token).
create or replace function public.audit_meaningful(p_old jsonb, p_new jsonb)
returns boolean language sql immutable set search_path = ''
as $$
  select p_old is null or p_new is null or exists (
    select 1 from (select jsonb_object_keys(p_new) k) ks
     where k not in ('last_seen_at', 'updated_at', 'created_at', 'sequence', 'status_token')
       and (p_old->k) is distinct from (p_new->k))
$$;

-- Marks a page as seen now (its count goes back to 0).
create or replace function public.mark_seen(p_page text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not (p_page = any (public.badge_pages())) then
    raise exception 'PAGE_UNKNOWN' using errcode = 'P0001';
  end if;
  insert into public.seen_marks (user_id, page, seen_at) values (auth.uid(), p_page, now())
  on conflict (user_id, page) do update set seen_at = excluded.seen_at;
end;
$$;

-- ---------- 2. The counts ------------------------------------------------------------
-- { page: count } for the signed-in person's role. A page never opened
-- before starts at 0 (its mark is set now), so nobody starts with hundreds.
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
        (select count(*) from public.audit_logs a
          where a.table_name = 'profiles' and a.at > v_seen
            and a.actor_id is distinct from v_me and public.audit_meaningful(a.old_data, a.new_data))
      when v_role = 'super_admin' and v_page = 'catalog' then
        (select count(*) from public.audit_logs a
          where a.table_name in ('garments', 'operations', 'operation_rates', 'job_roles', 'job_role_operations')
            and a.at > v_seen and a.actor_id is distinct from v_me
            and public.audit_meaningful(a.old_data, a.new_data))
      when v_role = 'super_admin' and v_page = 'workpay' then
        (select count(*) from public.payment_requests r where r.requested_at > v_seen)
        + (select count(*) from public.payment_requests r where r.paid_at > v_seen)
        + (select count(*) from public.payment_requests r where r.adjusted_at > v_seen)
      when v_role = 'super_admin' and v_page = 'audit' then
        (select count(*) from public.output_changes c where c.changed_at > v_seen)
        + (select count(*) from public.audit_logs a
            where a.at > v_seen and a.actor_id is distinct from v_me
              and a.table_name in ('profiles', 'registration_requests', 'garments', 'operations',
                                   'operation_rates', 'job_roles', 'job_role_operations', 'payment_requests')
              and public.audit_meaningful(a.old_data, a.new_data))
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
        (select count(*) from public.audit_logs a
          where a.table_name = 'profiles' and a.record_id = v_me::text and a.at > v_seen
            and a.actor_id is distinct from v_me and public.audit_meaningful(a.old_data, a.new_data))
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
        -- Dina's changes not read yet (the bell; read when the bell page opens).
        (select count(*) from public.output_changes c where c.employee_id = v_me and c.read_at is null)
      when v_role = 'employee' and v_page = 'history' then
        (select count(*) from public.payment_requests r where r.employee_id = v_me and r.paid_at > v_seen)
        + (select count(*) from public.payment_requests r where r.employee_id = v_me and r.adjusted_at > v_seen)
      else 0 end;
    v_out := v_out || jsonb_build_object(v_page, coalesce(v_count, 0));
  end loop;
  return v_out;
end;
$$;

revoke execute on function public.badge_pages(), public.audit_meaningful(jsonb, jsonb)
  from public, anon, authenticated;
revoke execute on function public.mark_seen(text), public.my_badges() from public, anon;
grant execute on function public.mark_seen(text), public.my_badges() to authenticated;

-- The marks change when someone opens a page; other devices of the same
-- person follow in real time.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public'
                    and tablename = 'seen_marks') then
    alter publication supabase_realtime add table public.seen_marks;
  end if;
exception when others then
  raise notice 'realtime publication skipped: %', sqlerrm;
end;
$$;
