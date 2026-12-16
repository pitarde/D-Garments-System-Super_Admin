-- =====================================================================
-- D-Garments System – Migration 1: core schema (Sprint 0)
-- Tables, types and constraints from 03-System-Design.md (data model).
-- Security rules (RLS) are in migration 2; server-side rules in 3.
-- =====================================================================

-- ---------- Types ----------------------------------------------------
create type public.user_role      as enum ('employee', 'admin', 'super_admin');
create type public.worker_type    as enum ('inside', 'outside');
create type public.pay_unit       as enum ('piece', 'dozen');
create type public.payment_method as enum ('cash', 'gcash');
create type public.app_language   as enum ('en', 'fil');
create type public.entry_status   as enum ('pending', 'approved', 'rejected');
create type public.payout_status  as enum ('pending', 'approved', 'declined', 'completed');
create type public.payroll_type   as enum ('weekly', 'early');
create type public.payroll_status as enum ('draft', 'finalized', 'paid');

-- ---------- Shared: keep updated_at current --------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------- Job roles (Sewer, Trimmer, Folder, ...) ------------------
create table public.job_roles (
  id               uuid primary key default gen_random_uuid(),
  name             text not null unique check (length(trim(name)) between 2 and 50),
  default_pay_unit public.pay_unit not null default 'piece',
  is_active        boolean not null default true,
  created_at       timestamptz not null default now()
);

-- ---------- Profiles (one per Supabase Auth user) ---------------------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete restrict,
  username     text not null unique check (username ~ '^[a-z0-9._]{3,30}$'),
  full_name    text not null check (length(trim(full_name)) between 2 and 100),
  role         public.user_role not null default 'employee',
  worker_type  public.worker_type,
  job_role_id  uuid references public.job_roles (id),
  payment_pref public.payment_method not null default 'cash',
  gcash_no     text check (gcash_no is null or length(gcash_no) between 7 and 20),
  language     public.app_language not null default 'en',
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- Employees need a worker type and a job role; Admin/Super Admin have neither.
  constraint profiles_employee_fields check (
    (role = 'employee' and worker_type is not null and job_role_id is not null)
    or (role <> 'employee' and worker_type is null and job_role_id is null)
  )
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------- Garments and operations (price list) ----------------------
create table public.garments (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(trim(name)) between 2 and 100),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.operations (
  id         uuid primary key default gen_random_uuid(),
  garment_id uuid not null references public.garments (id),
  name       text not null check (length(trim(name)) between 2 and 100),
  sequence   integer not null check (sequence > 0),
  pay_unit   public.pay_unit not null default 'piece',
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  unique (garment_id, name),
  unique (garment_id, sequence)
);

-- Which operations each job role may record (set by Admin, FR-8).
create table public.job_role_operations (
  job_role_id  uuid not null references public.job_roles (id),
  operation_id uuid not null references public.operations (id),
  primary key (job_role_id, operation_id)
);

-- Rate history: one standard rate per operation, effective-dated (FR-6, FR-7).
create table public.operation_rates (
  id             uuid primary key default gen_random_uuid(),
  operation_id   uuid not null references public.operations (id),
  rate           numeric(10, 2) not null check (rate >= 0),
  effective_from date not null,
  created_by     uuid references public.profiles (id),
  created_at     timestamptz not null default now(),
  unique (operation_id, effective_from)
);
create index operation_rates_lookup on public.operation_rates (operation_id, effective_from desc);

-- ---------- Output entries --------------------------------------------
-- id is generated on the device (offline-first), so retries never duplicate.
-- Quantities are whole units of the operation's pay unit (pieces or dozens).
create table public.output_entries (
  id            uuid primary key,
  employee_id   uuid not null references public.profiles (id),
  operation_id  uuid not null references public.operations (id),
  work_date     date not null,
  input_qty     integer check (input_qty is null or input_qty >= 0),   -- outside workers: work received
  logged_qty    integer not null check (logged_qty > 0),               -- good pieces/dozens done
  verified_qty  integer check (verified_qty is null or verified_qty >= 0), -- only when Admin corrects a wrong count
  status        public.entry_status not null default 'pending',
  entered_by    uuid references public.profiles (id),
  approved_by   uuid references public.profiles (id),
  approved_at   timestamptz,
  reject_reason text,
  rate_applied  numeric(10, 2),
  amount        numeric(12, 2),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint output_entries_reject_reason check (
    status <> 'rejected' or length(trim(coalesce(reject_reason, ''))) > 0
  ),
  constraint output_entries_priced_when_approved check (
    (status = 'approved' and rate_applied is not null and amount is not null)
    or (status <> 'approved' and rate_applied is null and amount is null)
  )
);
create index output_entries_employee_date on public.output_entries (employee_id, work_date);
create index output_entries_status on public.output_entries (status);
create trigger output_entries_updated_at before update on public.output_entries
  for each row execute function public.set_updated_at();

-- ---------- Payroll, payouts, payments, adjustments -------------------
create table public.payrolls (
  id           uuid primary key default gen_random_uuid(),
  employee_id  uuid not null references public.profiles (id),
  type         public.payroll_type not null,
  period_start date not null,
  period_end   date not null,
  total_amount numeric(12, 2) not null default 0,
  status       public.payroll_status not null default 'draft',
  created_by   uuid references public.profiles (id),
  created_at   timestamptz not null default now(),
  check (period_end >= period_start)
);
create index payrolls_employee on public.payrolls (employee_id, period_start);

-- entry_id UNIQUE guarantees an entry is paid only once (BR-7).
create table public.payroll_items (
  payroll_id uuid not null references public.payrolls (id) on delete cascade,
  entry_id   uuid not null unique references public.output_entries (id),
  amount     numeric(12, 2) not null,
  primary key (payroll_id, entry_id)
);

create table public.payout_requests (
  id             uuid primary key default gen_random_uuid(),
  employee_id    uuid not null references public.profiles (id),
  requested_at   timestamptz not null default now(),
  requested_date date,                 -- the payout date the employee asks for (optional)
  status         public.payout_status not null default 'pending',
  payout_date    date,                 -- set by Admin when approved
  decline_reason text,
  handled_by     uuid references public.profiles (id),
  handled_at     timestamptz,
  payroll_id     uuid references public.payrolls (id)
);
create index payout_requests_employee on public.payout_requests (employee_id, requested_at desc);

create table public.payments (
  id          uuid primary key default gen_random_uuid(),
  payroll_id  uuid not null references public.payrolls (id),
  amount      numeric(12, 2) not null check (amount > 0),
  method      public.payment_method not null,
  paid_at     timestamptz not null default now(),
  reference   text,
  recorded_by uuid references public.profiles (id)
);

-- Corrections to paid (locked) entries, applied in the next payout (FR-25).
create table public.adjustments (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles (id),
  entry_id    uuid references public.output_entries (id),
  amount      numeric(12, 2) not null check (amount <> 0),
  reason      text not null check (length(trim(reason)) > 0),
  payroll_id  uuid references public.payrolls (id),   -- set when applied in a payout
  created_by  uuid references public.profiles (id),
  created_at  timestamptz not null default now()
);

-- ---------- Audit log --------------------------------------------------
create table public.audit_logs (
  id         bigint generated always as identity primary key,
  actor_id   uuid,
  action     text not null,
  table_name text not null,
  record_id  text,
  old_data   jsonb,
  new_data   jsonb,
  at         timestamptz not null default now()
);
create index audit_logs_actor on public.audit_logs (actor_id, at desc);
create index audit_logs_table on public.audit_logs (table_name, at desc);
