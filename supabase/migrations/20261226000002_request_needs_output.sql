-- Ken, 2026-12-26: no payment request without any output (a request of 0 pesos).
-- One of the waiting days must have at least one recorded line. All waiting days
-- then go along, also those without output, so Dina sees them with their reason.
-- The rule counts output, not pesos: work without a price can still be requested.
create or replace function public.request_payment()
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  if exists (select 1 from public.payment_requests where employee_id = v_me and status = 'awaiting') then
    raise exception 'REQUEST_OPEN' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.work_days d join public.output_lines l on l.work_day_id = d.id
                  where d.employee_id = v_me and d.status = 'recorded' and l.removed_at is null) then
    raise exception 'NOTHING_TO_REQUEST' using errcode = 'P0001';
  end if;
  insert into public.payment_requests (employee_id) values (v_me) returning id into v_id;
  update public.work_days set status = 'awaiting', request_id = v_id
   where employee_id = v_me and status = 'recorded';
  return v_id;
end;
$$;
