-- Ken (M2-25, 2026-12-20): Dina sees the employee's ADDRESS on Employee
-- detail. admin_snapshot() is the same as in 20261219000002, plus 'address'.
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
        'address', p.address,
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
