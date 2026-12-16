-- =====================================================================
-- D-Garments System – Migration 3: server-side business rules
-- Rules that must never depend on the app:
--   * the rate and amount are set by the server at approval (never trusted
--     from the device), using the rate valid on the work date (FR-7);
--   * employees cannot approve, price or re-assign entries;
--   * employees may only record operations of their job role (FR-8);
--   * Admin-entered output is auto-approved (FR-17, BR-8);
--   * entries in a payroll are locked; fix with an adjustment (FR-25);
--   * every change to important tables is written to the audit log.
-- Calls with no signed-in user (Supabase SQL Editor, server functions using
-- the service role) are trusted maintenance and skip the role rules.
-- =====================================================================

-- ---------- Rate lookup -------------------------------------------------
create or replace function public.rate_on(p_operation_id uuid, p_work_date date)
returns numeric
language sql stable
set search_path = ''
as $$
  select r.rate from public.operation_rates r
  where r.operation_id = p_operation_id and r.effective_from <= p_work_date
  order by r.effective_from desc
  limit 1
$$;

-- ---------- Output entry guard ------------------------------------------
create or replace function public.output_entries_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_rate numeric;
begin
  -- Locked once in a payroll (paid-once rule; corrections use adjustments).
  if tg_op in ('UPDATE', 'DELETE')
     and exists (select 1 from public.payroll_items i where i.entry_id = old.id) then
    raise exception 'This entry is already in a payroll and is locked. Use an adjustment instead.'
      using errcode = 'P0001';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  if tg_op = 'UPDATE' then
    new.id          := old.id;
    new.employee_id := old.employee_id;   -- an entry never changes owner
    new.created_at  := old.created_at;
  end if;

  if v_uid is not null then
    if public.is_admin() then
      -- Admin: entries Admin creates are auto-approved (FR-17).
      if tg_op = 'INSERT' then
        new.entered_by := v_uid;
        new.status     := 'approved';
      else
        new.entered_by := old.entered_by;
      end if;
    else
      -- Employee: always Pending, never priced or approved by the device.
      new.status        := 'pending';
      new.verified_qty  := null;
      new.approved_by   := null;
      new.approved_at   := null;
      new.reject_reason := null;
      new.entered_by    := case when tg_op = 'INSERT' then v_uid else old.entered_by end;

      if not exists (
        select 1
        from public.profiles p
        join public.job_role_operations jro on jro.job_role_id = p.job_role_id
        where p.id = new.employee_id and jro.operation_id = new.operation_id
      ) then
        raise exception 'This operation is not assigned to your job role.' using errcode = 'P0001';
      end if;
    end if;
  end if;

  -- Approval bookkeeping and server-side pricing.
  if new.status = 'approved' then
    if tg_op = 'INSERT' or old.status <> 'approved' then
      new.approved_by := coalesce(v_uid, new.approved_by);
      new.approved_at := now();
    end if;
    v_rate := public.rate_on(new.operation_id, new.work_date);
    if v_rate is null then
      raise exception 'No rate is set for this operation on %. Ask the Super Admin to set the price first.',
        new.work_date using errcode = 'P0001';
    end if;
    new.rate_applied := v_rate;
    new.amount       := round(coalesce(new.verified_qty, new.logged_qty) * v_rate, 2);
  else
    new.rate_applied := null;
    new.amount       := null;
    if new.status = 'pending' then
      new.approved_by := null;
      new.approved_at := null;
    end if;
  end if;

  return new;
end;
$$;

create trigger output_entries_guard
  before insert or update or delete on public.output_entries
  for each row execute function public.output_entries_guard();

-- ---------- Payment records stay as recorded -----------------------------
create or replace function public.block_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% records cannot be changed or deleted.', tg_table_name using errcode = 'P0001';
end;
$$;

create trigger payments_immutable before update or delete on public.payments
  for each row execute function public.block_change();
create trigger operation_rates_immutable before update or delete on public.operation_rates
  for each row execute function public.block_change();
create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function public.block_change();

-- ---------- Audit trail ----------------------------------------------------
create or replace function public.write_audit_log()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id',
             v_new ->> 'entry_id', v_old ->> 'entry_id',
             v_new ->> 'operation_id', v_old ->> 'operation_id'),
    v_old,
    v_new
  );
  return null;  -- AFTER trigger
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'job_roles', 'garments', 'operations', 'job_role_operations',
    'operation_rates', 'output_entries', 'payout_requests', 'payrolls',
    'payroll_items', 'payments', 'adjustments'
  ] loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I
         for each row execute function public.write_audit_log()',
      t || '_audit', t);
  end loop;
end;
$$;

-- Trigger functions are not meant to be called directly.
revoke execute on function public.output_entries_guard(), public.block_change(),
  public.write_audit_log() from public, anon, authenticated;
