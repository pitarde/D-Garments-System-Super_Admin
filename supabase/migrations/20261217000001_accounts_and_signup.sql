-- =====================================================================
-- D-Garments System – Migration 5: accounts, sign-up requests (Sprint 1)
-- Ken's decisions of 2026-12-16 (02-Requirements FR-1..FR-3b):
--   * username = the person's name, spaces allowed, unique;
--   * profiles keep the registered Gmail, mobile number, address, last use;
--   * exactly ONE Super Admin;
--   * new workers send a Sign-up request (no login needed) and can check
--     its status on the same device with a secret token;
--   * the Super Admin approves (server function creates the account) or
--     declines with a reason; a declined request must be deleted before
--     the same Gmail can apply again;
--   * employees edit only: mobile, address, payment method, GCash number,
--     language;
--   * the app records the last use (15-day automatic log-out flag).
-- =====================================================================

-- ---------- Profiles: new fields and username rule ------------------------
alter table public.profiles drop constraint if exists profiles_username_check;
alter table public.profiles add constraint profiles_username_check
  check (username = btrim(username) and length(username) between 2 and 100 and username !~ '\s{2,}');
create unique index profiles_username_ci on public.profiles (lower(username));

alter table public.profiles add column email text not null
  check (email = lower(btrim(email)) and email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$');
alter table public.profiles add constraint profiles_email_key unique (email);
alter table public.profiles add column mobile_no text
  check (mobile_no is null or mobile_no ~ '^\+?[0-9 ()-]{7,20}$');
alter table public.profiles add column address text
  check (address is null or length(btrim(address)) between 3 and 300);
alter table public.profiles add column last_seen_at timestamptz;

-- Exactly one Super Admin.
create unique index profiles_one_super_admin on public.profiles (role) where role = 'super_admin';

-- ---------- Sign-up requests --------------------------------------------------
create type public.request_status as enum ('pending', 'approved', 'declined');

create table public.registration_requests (
  id             uuid primary key default gen_random_uuid(),
  status_token   uuid not null default gen_random_uuid(),  -- secret kept on the sender's device
  full_name      text not null check (full_name = btrim(full_name) and length(full_name) between 2 and 100),
  email          text not null check (email = lower(btrim(email)) and email ~ '^[a-z0-9._%+-]+@(gmail|googlemail)\.com$'),
  mobile_no      text not null check (mobile_no ~ '^\+?[0-9 ()-]{7,20}$'),
  address        text not null check (length(btrim(address)) between 3 and 300),
  worker_type    public.worker_type not null,
  job_role_id    uuid not null references public.job_roles (id),
  status         public.request_status not null default 'pending',
  decline_reason text,
  reviewed_by    uuid references public.profiles (id),
  reviewed_at    timestamptz,
  profile_id     uuid references public.profiles (id),
  created_at     timestamptz not null default now(),
  constraint registration_requests_decline_reason check (
    status <> 'declined' or length(btrim(coalesce(decline_reason, ''))) > 0
  )
);
-- One open (pending or declined) request per Gmail. A declined one blocks a new
-- request until the Super Admin deletes it (Ken's rule).
create unique index registration_requests_one_open on public.registration_requests (email)
  where status in ('pending', 'declined');
create index registration_requests_status on public.registration_requests (status, created_at desc);

alter table public.registration_requests enable row level security;
revoke all on public.registration_requests from anon;

-- Only the Super Admin sees and handles requests. Approval runs in the server
-- function (it also creates the account); here he can decline and delete.
create policy registration_requests_select on public.registration_requests for select to authenticated
  using ((select public.is_super_admin()));
create policy registration_requests_update on public.registration_requests for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
create policy registration_requests_delete on public.registration_requests for delete to authenticated
  using ((select public.is_super_admin()) and status = 'declined');

-- Fill in who reviewed and when.
create or replace function public.registration_requests_review()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.id := old.id;
  new.status_token := old.status_token;
  new.created_at := old.created_at;
  if new.status is distinct from old.status then
    new.reviewed_by := coalesce(auth.uid(), new.reviewed_by);
    new.reviewed_at := now();
  end if;
  if new.status <> 'declined' then
    new.decline_reason := null;
  end if;
  return new;
end;
$$;
create trigger registration_requests_review before update on public.registration_requests
  for each row execute function public.registration_requests_review();

create trigger registration_requests_audit after insert or update or delete on public.registration_requests
  for each row execute function public.write_audit_log();

-- ---------- Functions the signed-out app may call -----------------------------
-- Job roles for the Sign-up form.
create or replace function public.signup_job_roles()
returns table (id uuid, name text)
language sql stable security definer
set search_path = ''
as $$
  select j.id, j.name from public.job_roles j where j.is_active order by j.name
$$;

-- Send a Sign-up request. Returns the request id and the secret token the
-- device keeps to check the status later.
create or replace function public.submit_registration_request(
  p_full_name text, p_email text, p_mobile_no text, p_address text,
  p_worker_type public.worker_type, p_job_role_id uuid)
returns table (request_id uuid, status_token uuid)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
begin
  if exists (select 1 from public.profiles p where p.email = v_email) then
    raise exception 'ALREADY_REGISTERED' using errcode = 'P0001',
      hint = 'This Gmail already has an account. Sign in with Google instead.';
  end if;
  if exists (select 1 from public.registration_requests r
             where r.email = v_email and r.status = 'pending') then
    raise exception 'REQUEST_PENDING' using errcode = 'P0001',
      hint = 'A request for this Gmail is already waiting for review.';
  end if;
  if exists (select 1 from public.registration_requests r
             where r.email = v_email and r.status = 'declined') then
    raise exception 'REQUEST_DECLINED' using errcode = 'P0001',
      hint = 'A declined request for this Gmail must be deleted by the Super Admin first.';
  end if;
  if not exists (select 1 from public.job_roles j where j.id = p_job_role_id and j.is_active) then
    raise exception 'INVALID_JOB_ROLE' using errcode = 'P0001';
  end if;

  return query
  insert into public.registration_requests
    (full_name, email, mobile_no, address, worker_type, job_role_id)
  values
    (regexp_replace(btrim(p_full_name), '\s+', ' ', 'g'), v_email, btrim(p_mobile_no),
     btrim(p_address), p_worker_type, p_job_role_id)
  returning registration_requests.id, registration_requests.status_token;
end;
$$;

-- Check a request's status from the device that sent it.
create or replace function public.get_registration_status(p_request_id uuid, p_status_token uuid)
returns table (status public.request_status, full_name text, email text,
               decline_reason text, created_at timestamptz, reviewed_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select r.status, r.full_name, r.email, r.decline_reason, r.created_at, r.reviewed_at
  from public.registration_requests r
  where r.id = p_request_id and r.status_token = p_status_token
$$;

revoke execute on function public.signup_job_roles(), public.submit_registration_request(text, text, text, text, public.worker_type, uuid),
  public.get_registration_status(uuid, uuid) from public;
grant execute on function public.signup_job_roles(), public.submit_registration_request(text, text, text, text, public.worker_type, uuid),
  public.get_registration_status(uuid, uuid) to anon, authenticated;

-- ---------- Functions for signed-in users --------------------------------------
-- Record that the app was used (15-day automatic log-out flag in the portal).
create or replace function public.touch_last_seen()
returns void
language sql security definer
set search_path = ''
as $$
  update public.profiles set last_seen_at = now()
  where id = auth.uid() and is_active
$$;

-- Employees and Admins edit only their own contact, payment and language fields.
create or replace function public.update_my_profile(
  p_mobile_no text, p_address text, p_payment_pref public.payment_method,
  p_gcash_no text, p_language public.app_language)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_payment_pref = 'gcash' and coalesce(btrim(p_gcash_no), '') = '' then
    raise exception 'GCASH_NUMBER_REQUIRED' using errcode = 'P0001';
  end if;
  update public.profiles set
    mobile_no    = nullif(btrim(p_mobile_no), ''),
    address      = nullif(btrim(p_address), ''),
    payment_pref = p_payment_pref,
    gcash_no     = nullif(btrim(p_gcash_no), ''),
    language     = p_language
  where id = auth.uid() and is_active;
  if not found then
    raise exception 'NO_ACTIVE_PROFILE' using errcode = 'P0001';
  end if;
end;
$$;

revoke execute on function public.touch_last_seen(), public.update_my_profile(text, text, public.payment_method, text, public.app_language) from public, anon;
grant execute on function public.touch_last_seen(), public.update_my_profile(text, text, public.payment_method, text, public.app_language) to authenticated;

-- ---------- Helpers for the server function (service role only) ---------------
-- Finds an existing sign-in account by email (e.g. someone who tried Google
-- sign-in before being registered), so approval can reuse it.
create or replace function public.admin_find_auth_user(p_email text)
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select u.id from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1
$$;

-- True when an account has output, payroll, payout or adjustment history
-- (then it can only be deactivated, never deleted).
create or replace function public.account_has_history(p_profile_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.output_entries e where e.employee_id = p_profile_id
                   or e.entered_by = p_profile_id or e.approved_by = p_profile_id)
      or exists (select 1 from public.payrolls p where p.employee_id = p_profile_id or p.created_by = p_profile_id)
      or exists (select 1 from public.payout_requests r where r.employee_id = p_profile_id or r.handled_by = p_profile_id)
      or exists (select 1 from public.payments m where m.recorded_by = p_profile_id)
      or exists (select 1 from public.adjustments a where a.employee_id = p_profile_id or a.created_by = p_profile_id)
      or exists (select 1 from public.operation_rates o where o.created_by = p_profile_id)
$$;

revoke execute on function public.admin_find_auth_user(text) from public, anon, authenticated;
revoke execute on function public.account_has_history(uuid) from public, anon;
grant execute on function public.account_has_history(uuid) to authenticated;

-- ---------- Deactivated accounts lose ALL access --------------------------------
-- Sprint 0 read rules let a user read their own rows even when deactivated.
-- From now on every read also requires an active account.
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = ''
as $$ select public.app_role() is not null $$;
revoke execute on function public.is_active_user() from public, anon;
grant execute on function public.is_active_user() to authenticated;

drop policy profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using ((select public.is_active_user()) and (id = (select auth.uid()) or (select public.is_staff())));

drop policy job_roles_select on public.job_roles;
create policy job_roles_select on public.job_roles for select to authenticated
  using ((select public.is_active_user()));
drop policy garments_select on public.garments;
create policy garments_select on public.garments for select to authenticated
  using ((select public.is_active_user()));
drop policy operations_select on public.operations;
create policy operations_select on public.operations for select to authenticated
  using ((select public.is_active_user()));
drop policy operation_rates_select on public.operation_rates;
create policy operation_rates_select on public.operation_rates for select to authenticated
  using ((select public.is_active_user()));
drop policy job_role_operations_select on public.job_role_operations;
create policy job_role_operations_select on public.job_role_operations for select to authenticated
  using ((select public.is_active_user()));

drop policy output_entries_select on public.output_entries;
create policy output_entries_select on public.output_entries for select to authenticated
  using ((select public.is_active_user()) and (employee_id = (select auth.uid()) or (select public.is_staff())));
drop policy payout_requests_select on public.payout_requests;
create policy payout_requests_select on public.payout_requests for select to authenticated
  using ((select public.is_active_user()) and (employee_id = (select auth.uid()) or (select public.is_staff())));
drop policy payrolls_select on public.payrolls;
create policy payrolls_select on public.payrolls for select to authenticated
  using ((select public.is_active_user()) and (employee_id = (select auth.uid()) or (select public.is_staff())));
drop policy payroll_items_select on public.payroll_items;
create policy payroll_items_select on public.payroll_items for select to authenticated
  using ((select public.is_active_user()) and (
    (select public.is_staff())
    or exists (select 1 from public.payrolls p where p.id = payroll_id and p.employee_id = (select auth.uid()))));
drop policy payments_select on public.payments;
create policy payments_select on public.payments for select to authenticated
  using ((select public.is_active_user()) and (
    (select public.is_staff())
    or exists (select 1 from public.payrolls p where p.id = payroll_id and p.employee_id = (select auth.uid()))));
drop policy adjustments_select on public.adjustments;
create policy adjustments_select on public.adjustments for select to authenticated
  using ((select public.is_active_user()) and (employee_id = (select auth.uid()) or (select public.is_staff())));

-- ---------- What the app shows right after Google sign-in ------------------------
-- 'active' | 'inactive' | 'not_registered', plus the role for active accounts.
create or replace function public.my_account_state()
returns table (state text, role public.user_role)
language sql stable security definer
set search_path = ''
as $$
  select case when p.id is null then 'not_registered'
              when p.is_active then 'active' else 'inactive' end,
         case when p.is_active then p.role end
  from (select auth.uid() as uid) me
  left join public.profiles p on p.id = me.uid
$$;
revoke execute on function public.my_account_state() from public, anon;
grant execute on function public.my_account_state() to authenticated;
