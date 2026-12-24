-- Ken (2026-12-24): while an employee has a payment request waiting to be paid,
-- the Super Admin cannot change that person's role (Employee/Admin) or job
-- role. After Dina pays it, both can be changed again. Everything else on the
-- account (name, mobile, address, payment method ...) can still be edited.
create or replace function public.role_locked_while_waiting()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.payment_requests
              where employee_id = old.id and status = 'awaiting') then
    raise exception 'REQUEST_WAITING' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.role_locked_while_waiting() from public, anon, authenticated;

drop trigger if exists profiles_role_locked on public.profiles;
create trigger profiles_role_locked before update on public.profiles
  for each row
  when (old.role is distinct from new.role or old.job_role_id is distinct from new.job_role_id)
  execute function public.role_locked_while_waiting();
