-- Ken (2026-12-23): an employee can delete notifications (one, several or all).
-- Only the employee's own list loses them. The change itself stays in
-- output_changes, because it is the audit trail of Dina's corrections (the
-- Super Admin's Audit page and the reports read it).

alter table public.output_changes add column if not exists deleted_at timestamptz;
comment on column public.output_changes.deleted_at is
  'The employee deleted this notification from their own list';

create or replace function public.delete_my_notices(p_ids uuid[])
returns void language sql security definer set search_path = ''
as $$
  update public.output_changes
     set deleted_at = now(), read_at = coalesce(read_at, now())
   where employee_id = auth.uid() and id = any(p_ids) and deleted_at is null
$$;
revoke execute on function public.delete_my_notices(uuid[]) from public, anon;
grant execute on function public.delete_my_notices(uuid[]) to authenticated;

-- Same as before, without the deleted notifications.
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
                   where c.employee_id = v_me and c.deleted_at is null), '[]'::jsonb));
end;
$$;
