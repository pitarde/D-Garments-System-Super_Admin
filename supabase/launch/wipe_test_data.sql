-- LAUNCH DAY ONLY (Ken's decision, 2026-12-24). CANNOT BE UNDONE.
-- Deletes every admin and employee account (also their sign-in), all sign-up
-- requests, days, output, payment requests, notifications, reports and the
-- whole audit log. STAYS: the Super Admin and his sign-in, job roles, styles,
-- operations and prices.
-- Everything happens in one step: if anything is wrong, nothing is deleted.
-- After real use has started, NEVER run this again.
begin;
set local lock_timeout = '10s';

do $$
begin
  if (select count(*) from public.profiles where role = 'super_admin' and is_active) <> 1 then
    raise exception 'STOP: there must be exactly one active Super Admin.';
  end if;
  if (select count(*) from public.operation_rates) = 0 then
    raise exception 'STOP: no prices found; is this the right database?';
  end if;
end;
$$;

truncate public.output_changes, public.output_lines, public.day_aliases, public.work_days,
         public.payment_requests, public.report_archives, public.registration_requests,
         public.seen_marks, public.signup_attempts, public.portal_attempts, public.portal_tickets;

alter table public.operation_rates disable trigger user;
update public.operation_rates set created_by = null
 where created_by in (select id from public.profiles where role <> 'super_admin');
alter table public.operation_rates enable trigger user;

delete from public.profiles where role <> 'super_admin';
delete from auth.users where id not in (select id from public.profiles);
truncate public.audit_logs restart identity;

do $$
begin
  if (select count(*) from public.profiles) <> 1 or (select count(*) from auth.users) <> 1 then
    raise exception 'STOP: more than the Super Admin is left; nothing was deleted.';
  end if;
end;
$$;
commit;
