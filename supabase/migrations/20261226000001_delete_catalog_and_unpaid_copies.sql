-- Ken, 2026-12-26:
--   * A style or operation can be DELETED: at once when nobody ever recorded with
--     it (added by accident), else after it was switched off. It leaves the
--     catalog for good; recorded output, payments, prices and reports keep it.
--   * Unpaid output per employee: every night the system saves a copy per
--     person (kept 30 days), which the Super Admin downloads as Excel.

-- ---------- 1. Delete a style or operation ---------------------------------------------
alter table public.garments add column if not exists deleted_at timestamptz;
alter table public.operations add column if not exists deleted_at timestamptz;

-- A deleted name can be used again.
alter table public.garments drop constraint if exists garments_name_key;
alter table public.operations drop constraint if exists operations_garment_id_name_key;
create unique index if not exists garments_name_live on public.garments (name) where deleted_at is null;
create unique index if not exists operations_name_live on public.operations (garment_id, name) where deleted_at is null;

-- Deleted is for good: no renaming, switching on, new price or new operation.
create or replace function public.deleted_stays_deleted()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.deleted_at is not null then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  elsif tg_table_name = 'operation_rates' then
    if exists (select 1 from public.operations where id = new.operation_id and deleted_at is not null) then
      raise exception 'NOT_FOUND' using errcode = 'P0001';
    end if;
  elsif exists (select 1 from public.garments where id = new.garment_id and deleted_at is not null) then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger garments_deleted before update on public.garments
  for each row execute function public.deleted_stays_deleted();
create trigger operations_deleted before insert or update on public.operations
  for each row execute function public.deleted_stays_deleted();
create trigger operation_rates_deleted before insert on public.operation_rates
  for each row execute function public.deleted_stays_deleted();

-- Unpaid work without a price would never get one after deleting.
create or replace function public.unpaid_without_price(p_operation uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.output_lines l join public.work_days d on d.id = l.work_day_id
                  where l.operation_id = p_operation and l.removed_at is null and d.status <> 'paid'
                    and public.rate_on(l.operation_id, d.work_date) is null)
$$;

create or replace function public.sa_delete_operation(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_op public.operations;
begin
  perform public.sa_check();
  select * into v_op from public.operations where id = p_id and deleted_at is null for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if v_op.is_active and exists (select 1 from public.output_lines where operation_id = p_id) then raise exception 'SWITCH_OFF_FIRST' using errcode = 'P0001'; end if;
  if public.unpaid_without_price(p_id) then raise exception 'UNPAID_NEEDS_PRICE' using errcode = 'P0001'; end if;
  update public.operations set is_active = false, deleted_at = now() where id = p_id;
end;
$$;

create or replace function public.sa_delete_style(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_style public.garments;
begin
  perform public.sa_check();
  select * into v_style from public.garments where id = p_id and deleted_at is null for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if v_style.is_active and exists (select 1 from public.output_lines l join public.operations o on o.id = l.operation_id
                                    where o.garment_id = p_id) then raise exception 'SWITCH_OFF_FIRST' using errcode = 'P0001'; end if;
  if exists (select 1 from public.operations o where o.garment_id = p_id and public.unpaid_without_price(o.id)) then
    raise exception 'UNPAID_NEEDS_PRICE' using errcode = 'P0001';
  end if;
  update public.operations set is_active = false, deleted_at = now() where garment_id = p_id and deleted_at is null;
  update public.garments set is_active = false, deleted_at = now() where id = p_id;
end;
$$;

create or replace function public.sa_save_style(p_id uuid, p_name text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_name text := public.catalog_name(p_name); v_id uuid;
begin
  perform public.sa_check();
  if exists (select 1 from public.garments g
              where lower(g.name) = lower(v_name) and g.id is distinct from p_id and g.deleted_at is null) then
    raise exception 'NAME_TAKEN' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.garments (name) values (v_name) returning id into v_id;
  else
    update public.garments set name = v_name where id = p_id returning id into v_id;
    if v_id is null then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.sa_save_operation(
  p_id uuid, p_style uuid, p_name text, p_job_roles uuid[])
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_name text := public.catalog_name(p_name); v_id uuid; v_style uuid;
begin
  perform public.sa_check();
  if p_id is null then
    if not exists (select 1 from public.garments where id = p_style) then
      raise exception 'NOT_FOUND' using errcode = 'P0001';
    end if;
    v_style := p_style;
  else
    select garment_id into v_style from public.operations where id = p_id;
    if v_style is null then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  end if;
  if exists (select 1 from public.operations o
              where o.garment_id = v_style and lower(o.name) = lower(v_name)
                and o.id is distinct from p_id and o.deleted_at is null) then
    raise exception 'NAME_TAKEN' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.operations (garment_id, name, sequence)
    values (v_style, v_name,
            (select coalesce(max(sequence), 0) + 1 from public.operations where garment_id = v_style))
    returning id into v_id;
  else
    update public.operations set name = v_name where id = p_id;
    v_id := p_id;
  end if;
  -- Job roles: exactly the chosen ones, plus the "every operation" roles.
  delete from public.job_role_operations jro
   using public.job_roles j
   where jro.operation_id = v_id and j.id = jro.job_role_id
     and not j.gets_all_operations
     and not (jro.job_role_id = any (coalesce(p_job_roles, '{}')));
  insert into public.job_role_operations (job_role_id, operation_id)
  select j.id, v_id from public.job_roles j
   where j.gets_all_operations or j.id = any (coalesce(p_job_roles, '{}'))
  on conflict do nothing;
  return v_id;
end;
$$;

create or replace function public.catalog_admin_snapshot()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_today date := public.manila_today();
begin
  if not (public.is_super_admin() or public.is_admin()) then
    raise exception 'NOT_SUPER_ADMIN' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'today', v_today,
    'job_roles', coalesce((select jsonb_agg(jsonb_build_object(
        'id', j.id, 'name', j.name, 'gets_all', j.gets_all_operations) order by j.name)
        from public.job_roles j where j.is_active), '[]'::jsonb),
    'styles', coalesce((select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'active', g.is_active, 'created_at', g.created_at,
        'operations', coalesce((select jsonb_agg(jsonb_build_object(
            'id', o.id, 'name', o.name, 'sequence', o.sequence, 'active', o.is_active,
            'job_role_ids', coalesce((select jsonb_agg(jro.job_role_id)
                                        from public.job_role_operations jro
                                       where jro.operation_id = o.id), '[]'::jsonb),
            'rate', public.rate_on(o.id, v_today),
            'lines', (select count(*) from public.output_lines l where l.operation_id = o.id),
            'rates', coalesce((select jsonb_agg(jsonb_build_object(
                'id', r.id, 'rate', r.rate, 'from', r.effective_from, 'set_at', r.created_at,
                'set_by', p.full_name) order by r.effective_from desc)
                from public.operation_rates r left join public.profiles p on p.id = r.created_by
               where r.operation_id = o.id), '[]'::jsonb))
            order by lower(o.name), o.name)
            from public.operations o where o.garment_id = g.id and o.deleted_at is null), '[]'::jsonb))
        order by lower(g.name), g.name)
        from public.garments g where g.deleted_at is null), '[]'::jsonb));
end;
$$;

-- ---------- 2. Unpaid output per employee ------------------------------------------------
-- Everything not paid yet, with what is needed to pay the person by hand.
create or replace function public.unpaid_data(p_employee uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'made_at', now(), 'name', p.full_name, 'job_role', j.name, 'worker_type', p.worker_type,
    'method', p.payment_pref, 'gcash_no', p.gcash_no, 'mobile', p.mobile_no,
    'days', coalesce((select jsonb_agg(public.day_json(d) order by d.work_date, d.session_no)
                        from public.work_days d where d.employee_id = p.id and d.status <> 'paid'), '[]'::jsonb))
    from public.profiles p left join public.job_roles j on j.id = p.job_role_id
   where p.id = p_employee
$$;

create table if not exists public.unpaid_copies (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles (id) on delete cascade,
  saved_on    date not null,
  saved_at    timestamptz not null default now(),
  data        jsonb not null,
  unique (employee_id, saved_on)
);
alter table public.unpaid_copies enable row level security; -- no policy: functions only
revoke all on public.unpaid_copies from anon, authenticated;

-- One copy per person and night. If one person's data is damaged, the others
-- are still saved, and older copies are never touched.
create or replace function public.save_unpaid_copies()
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_person uuid;
  v_count integer := 0;
begin
  for v_person in select distinct employee_id from public.work_days where status <> 'paid' loop
    begin
      insert into public.unpaid_copies (employee_id, saved_on, data)
      values (v_person, public.manila_today(), public.unpaid_data(v_person))
      on conflict (employee_id, saved_on) do update set data = excluded.data, saved_at = now();
      v_count := v_count + 1;
    exception when others then
      raise warning 'unpaid copy failed: %', sqlerrm;
    end;
  end loop;
  -- Old ones go only when new ones were made, so a broken system keeps them.
  if v_count > 0 then
    delete from public.unpaid_copies where saved_on < public.manila_today() - 30;
  end if;
  return v_count;
end;
$$;

create or replace function public.sa_unpaid(p_employee uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.sa_check();
  return public.unpaid_data(p_employee);
end;
$$;

create or replace function public.sa_unpaid_copies(p_employee uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.sa_check();
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'saved_at', c.saved_at, 'data', c.data)
                                    order by c.saved_on desc)
                     from public.unpaid_copies c where c.employee_id = p_employee), '[]'::jsonb);
end;
$$;

-- Every night at 12:10 AM Manila (16:10 UTC), after the 12:01 AM auto time out.
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'unpaid-copies';
  perform cron.schedule('unpaid-copies', '10 16 * * *', 'select public.save_unpaid_copies()');
exception when others then
  raise notice 'pg_cron not available here: %', sqlerrm;
end;
$$;

create or replace function public.backup_data()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  t text;
  v_rows jsonb;
  v_all jsonb := '{}'::jsonb;
begin
  perform public.sa_check();
  foreach t in array array['job_roles', 'garments', 'operations', 'job_role_operations', 'profiles',
                           'operation_rates', 'registration_requests', 'payment_requests', 'work_days',
                           'output_lines', 'output_changes', 'day_aliases', 'report_archives',
                           'seen_marks', 'audit_logs', 'unpaid_copies'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', t) into v_rows;
    v_all := v_all || jsonb_build_object(t, v_rows);
  end loop;
  return jsonb_build_object('app', 'd-garments', 'version', 1, 'made_at', now(), 'tables', v_all);
end;
$$;

revoke execute on function public.deleted_stays_deleted(), public.unpaid_without_price(uuid),
  public.unpaid_data(uuid), public.save_unpaid_copies() from public, anon, authenticated;
revoke execute on function public.sa_delete_operation(uuid), public.sa_delete_style(uuid),
  public.sa_unpaid(uuid), public.sa_unpaid_copies(uuid) from public, anon;
grant execute on function public.sa_delete_operation(uuid), public.sa_delete_style(uuid),
  public.sa_unpaid(uuid), public.sa_unpaid_copies(uuid) to authenticated;

-- The first copies, now.
select public.save_unpaid_copies();
