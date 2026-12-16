-- =====================================================================
-- D-Garments System – Migration 2: security rules (Row Level Security)
-- Rules follow 02-Requirements.md (roles) and 05-Security-and-Data.md.
-- They live in the database, so a modified app cannot bypass them.
--   Employee    : own data only; writes own entries while Pending.
--   Admin       : production data; approves, enters output, pays.
--   Super Admin : accounts, catalog and rates; read-only on production.
-- Anonymous (signed-out) users get no access to any table.
-- =====================================================================

-- ---------- Role helpers ----------------------------------------------
-- SECURITY DEFINER so policies can read the caller's profile without
-- recursion. They only ever look at the signed-in user's own row.
create or replace function public.app_role()
returns public.user_role
language sql stable security definer
set search_path = ''
as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.is_active
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(public.app_role() = 'admin', false) $$;

create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(public.app_role() = 'super_admin', false) $$;

create or replace function public.is_staff()  -- Admin or Super Admin
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(public.app_role() in ('admin', 'super_admin'), false) $$;

create or replace function public.is_active_employee()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(public.app_role() = 'employee', false) $$;

revoke execute on function public.app_role(), public.is_admin(), public.is_super_admin(),
  public.is_staff(), public.is_active_employee() from public, anon;
grant execute on function public.app_role(), public.is_admin(), public.is_super_admin(),
  public.is_staff(), public.is_active_employee() to authenticated;

-- ---------- Turn on RLS everywhere ------------------------------------
alter table public.job_roles           enable row level security;
alter table public.profiles            enable row level security;
alter table public.garments            enable row level security;
alter table public.operations          enable row level security;
alter table public.job_role_operations enable row level security;
alter table public.operation_rates     enable row level security;
alter table public.output_entries      enable row level security;
alter table public.payrolls            enable row level security;
alter table public.payroll_items       enable row level security;
alter table public.payout_requests     enable row level security;
alter table public.payments            enable row level security;
alter table public.adjustments         enable row level security;
alter table public.audit_logs          enable row level security;

-- Signed-out users: no table access at all.
revoke all on all tables in schema public from anon;

-- ---------- Profiles ---------------------------------------------------
-- Everyone sees their own profile; Admin and Super Admin see all.
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_staff()));
-- Only the Super Admin creates and edits accounts (FR-1). Deactivate, never delete.
create policy profiles_insert on public.profiles for insert to authenticated
  with check ((select public.is_super_admin()));
create policy profiles_update on public.profiles for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- ---------- Job roles --------------------------------------------------
create policy job_roles_select on public.job_roles for select to authenticated using (true);
create policy job_roles_insert on public.job_roles for insert to authenticated
  with check ((select public.is_super_admin()));
create policy job_roles_update on public.job_roles for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- ---------- Garments, operations, rates (Super Admin edits; others view)
create policy garments_select on public.garments for select to authenticated using (true);
create policy garments_insert on public.garments for insert to authenticated
  with check ((select public.is_super_admin()));
create policy garments_update on public.garments for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

create policy operations_select on public.operations for select to authenticated using (true);
create policy operations_insert on public.operations for insert to authenticated
  with check ((select public.is_super_admin()));
create policy operations_update on public.operations for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- Rates are history: insert-only (a new rate = a new row with a new date).
create policy operation_rates_select on public.operation_rates for select to authenticated using (true);
create policy operation_rates_insert on public.operation_rates for insert to authenticated
  with check ((select public.is_super_admin()) and created_by = (select auth.uid()));

-- Admin decides which operations each job role has (FR-8).
create policy job_role_operations_select on public.job_role_operations for select to authenticated using (true);
create policy job_role_operations_insert on public.job_role_operations for insert to authenticated
  with check ((select public.is_admin()));
create policy job_role_operations_delete on public.job_role_operations for delete to authenticated
  using ((select public.is_admin()));

-- ---------- Output entries --------------------------------------------
create policy output_entries_select on public.output_entries for select to authenticated
  using (employee_id = (select auth.uid()) or (select public.is_staff()));
-- Employee: own entries only. Admin: for any employee (FR-17).
-- The Super Admin cannot enter output (BR-9).
create policy output_entries_insert on public.output_entries for insert to authenticated
  with check (
    ((select public.is_active_employee()) and employee_id = (select auth.uid()))
    or (select public.is_admin())
  );
-- Employee edits own entries only while Pending (FR-12); Admin reviews/corrects.
create policy output_entries_update on public.output_entries for update to authenticated
  using (
    ((select public.is_active_employee()) and employee_id = (select auth.uid()) and status = 'pending')
    or (select public.is_admin())
  )
  with check (
    ((select public.is_active_employee()) and employee_id = (select auth.uid()) and status = 'pending')
    or (select public.is_admin())
  );
create policy output_entries_delete on public.output_entries for delete to authenticated
  using ((select public.is_active_employee()) and employee_id = (select auth.uid()) and status = 'pending');

-- ---------- Payout requests -------------------------------------------
create policy payout_requests_select on public.payout_requests for select to authenticated
  using (employee_id = (select auth.uid()) or (select public.is_staff()));
create policy payout_requests_insert on public.payout_requests for insert to authenticated
  with check ((select public.is_active_employee()) and employee_id = (select auth.uid()) and status = 'pending');
create policy payout_requests_update on public.payout_requests for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ---------- Payrolls, items, payments, adjustments --------------------
-- Employees read their own; Admin manages; Super Admin views (BR-9).
create policy payrolls_select on public.payrolls for select to authenticated
  using (employee_id = (select auth.uid()) or (select public.is_staff()));
create policy payrolls_insert on public.payrolls for insert to authenticated
  with check ((select public.is_admin()));
create policy payrolls_update on public.payrolls for update to authenticated
  using ((select public.is_admin()) and status <> 'paid') with check ((select public.is_admin()));
create policy payrolls_delete on public.payrolls for delete to authenticated
  using ((select public.is_admin()) and status = 'draft');

create policy payroll_items_select on public.payroll_items for select to authenticated
  using (
    (select public.is_staff())
    or exists (select 1 from public.payrolls p
               where p.id = payroll_id and p.employee_id = (select auth.uid()))
  );
create policy payroll_items_insert on public.payroll_items for insert to authenticated
  with check ((select public.is_admin()));
create policy payroll_items_delete on public.payroll_items for delete to authenticated
  using ((select public.is_admin())
         and exists (select 1 from public.payrolls p where p.id = payroll_id and p.status = 'draft'));

-- Payments are a permanent record: insert-only.
create policy payments_select on public.payments for select to authenticated
  using (
    (select public.is_staff())
    or exists (select 1 from public.payrolls p
               where p.id = payroll_id and p.employee_id = (select auth.uid()))
  );
create policy payments_insert on public.payments for insert to authenticated
  with check ((select public.is_admin()) and recorded_by = (select auth.uid()));

create policy adjustments_select on public.adjustments for select to authenticated
  using (employee_id = (select auth.uid()) or (select public.is_staff()));
create policy adjustments_insert on public.adjustments for insert to authenticated
  with check ((select public.is_admin()) and created_by = (select auth.uid()));
create policy adjustments_update on public.adjustments for update to authenticated
  using ((select public.is_admin()) and payroll_id is null) with check ((select public.is_admin()));

-- ---------- Audit log --------------------------------------------------
-- Written only by database triggers (migration 3). Nobody can edit or delete it.
-- Admin sees own actions; Super Admin sees everything.
create policy audit_logs_select on public.audit_logs for select to authenticated
  using ((select public.is_super_admin()) or (actor_id = (select auth.uid()) and (select public.is_admin())));
