-- Module 3 – Catalog and Price Management (Ken, 2026-12-21).
-- The Super Admin (portal) adds and edits styles and operations, sets prices
-- with a start date, and decides which job roles may record each operation.
-- Dina and the employees only read the catalog.
--
-- Ken's answers (2026-12-21):
--   * A NEW price for an operation that already has one starts TODAY or LATER
--     (work recorded on earlier days keeps its old price).
--   * The FIRST price of an operation also prices all its work so far
--     ("Rate pending" lines become payable).
--   * Job role assignments are set by the Super Admin (not Dina).
--   * "All Around" automatically gets every new operation.
--   * Styles and operations are switched off, never deleted.
-- All writes go through the sa_* functions below (Super Admin only).

-- ---------- 1. All Around gets every operation ----------------------------------
alter table public.job_roles
  add column if not exists gets_all_operations boolean not null default false;
update public.job_roles set gets_all_operations = true where name = 'All Around';

create or replace function public.give_new_operation_to_all_roles()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.job_role_operations (job_role_id, operation_id)
  select j.id, new.id from public.job_roles j where j.gets_all_operations
  on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists operations_all_roles on public.operations;
create trigger operations_all_roles after insert on public.operations
  for each row execute function public.give_new_operation_to_all_roles();
revoke execute on function public.give_new_operation_to_all_roles() from public, anon, authenticated;

-- Every existing operation is in All Around (repairs any gap).
insert into public.job_role_operations (job_role_id, operation_id)
select j.id, o.id from public.job_roles j cross join public.operations o
 where j.gets_all_operations
on conflict do nothing;

-- ---------- 2. Job role assignments: Super Admin only ---------------------------
drop policy if exists job_role_operations_insert on public.job_role_operations;
drop policy if exists job_role_operations_delete on public.job_role_operations;
create policy job_role_operations_insert on public.job_role_operations
  for insert to authenticated with check ((select public.is_super_admin()));
create policy job_role_operations_delete on public.job_role_operations
  for delete to authenticated using ((select public.is_super_admin()));

-- A switched-off STYLE also stops its operations from being recorded.
create or replace function public.role_has_operation(p_employee uuid, p_operation uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
      join public.job_role_operations j on j.job_role_id = p.job_role_id
      join public.operations o on o.id = j.operation_id and o.is_active
      join public.garments g on g.id = o.garment_id and g.is_active
     where p.id = p_employee and j.operation_id = p_operation)
$$;
revoke execute on function public.role_has_operation(uuid, uuid) from public, anon, authenticated;

-- ---------- 3. Prices: earlier ones are locked; today/future can be fixed --------
-- Replaces the blanket "never change" rule on operation_rates: a price that
-- starts AFTER today can still be cancelled, and a price that starts TODAY
-- can be corrected the same day through sa_set_price. Earlier prices are
-- never edited or deleted.
create or replace function public.operation_rates_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and (old.effective_from > public.manila_today()
      or (old.effective_from = public.manila_today()
          and current_setting('app.replace_price', true) = 'on')) then
    return old;
  end if;
  raise exception 'PRICE_LOCKED' using errcode = 'P0001';
end;
$$;
drop trigger if exists operation_rates_immutable on public.operation_rates;
create trigger operation_rates_immutable before update or delete on public.operation_rates
  for each row execute function public.operation_rates_guard();
revoke execute on function public.operation_rates_guard() from public, anon, authenticated;

-- ---------- 4. Helpers ------------------------------------------------------------------
create or replace function public.sa_check()
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'NOT_SUPER_ADMIN' using errcode = 'P0001';
  end if;
end;
$$;

-- Trims and checks a style / operation name (2–60 characters, like FieldLimits.name).
create or replace function public.catalog_name(p_name text)
returns text language plpgsql immutable set search_path = ''
as $$
declare v text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if length(v) < 2 or length(v) > 60 then
    raise exception 'NAME_INVALID' using errcode = 'P0001';
  end if;
  return v;
end;
$$;

-- ---------- 5. Styles -------------------------------------------------------------------
-- Adds a style (p_id null) or renames one. Names are unique, ignoring case.
create or replace function public.sa_save_style(p_id uuid, p_name text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_name text := public.catalog_name(p_name); v_id uuid;
begin
  perform public.sa_check();
  if exists (select 1 from public.garments g
              where lower(g.name) = lower(v_name) and g.id is distinct from p_id) then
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

create or replace function public.sa_set_style_active(p_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.sa_check();
  update public.garments set is_active = coalesce(p_active, true) where id = p_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
end;
$$;

-- ---------- 6. Operations ---------------------------------------------------------------
-- Adds an operation to a style (p_id null; it goes to the end of the list) or
-- renames one, and sets which job roles may record it. Job roles that get
-- every operation (All Around) are always kept.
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
                and o.id is distinct from p_id) then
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

create or replace function public.sa_set_operation_active(p_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.sa_check();
  update public.operations set is_active = coalesce(p_active, true) where id = p_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
end;
$$;

-- Moves an operation one place up (p_up) or down in its style's list.
create or replace function public.sa_move_operation(p_id uuid, p_up boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_me public.operations; v_other public.operations; v_temp integer;
begin
  perform public.sa_check();
  select * into v_me from public.operations where id = p_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if p_up then
    select * into v_other from public.operations
     where garment_id = v_me.garment_id and sequence < v_me.sequence
     order by sequence desc limit 1;
  else
    select * into v_other from public.operations
     where garment_id = v_me.garment_id and sequence > v_me.sequence
     order by sequence limit 1;
  end if;
  if v_other.id is null then return; end if; -- already first / last
  select max(sequence) + 1 into v_temp from public.operations where garment_id = v_me.garment_id;
  update public.operations set sequence = v_temp where id = v_me.id;
  update public.operations set sequence = v_me.sequence where id = v_other.id;
  update public.operations set sequence = v_other.sequence where id = v_me.id;
end;
$$;

-- ---------- 7. Prices -------------------------------------------------------------------
-- Sets the price of an operation from p_from (today or later, Asia/Manila).
--   * First price ever: it also covers every line already recorded for the
--     operation (they were "Rate pending").
--   * A price on the same start date that is not in effect before today is
--     replaced (fixing a typo the same day, or a planned change).
create or replace function public.sa_set_price(p_operation uuid, p_rate numeric, p_from date)
returns date language plpgsql security definer set search_path = ''
as $$
declare
  v_today date := public.manila_today();
  v_from date := coalesce(p_from, v_today);
  v_first date;
begin
  perform public.sa_check();
  if not exists (select 1 from public.operations where id = p_operation) then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if p_rate is null or p_rate <= 0 or p_rate > 99999.99 or p_rate <> round(p_rate, 2) then
    raise exception 'PRICE_INVALID' using errcode = 'P0001';
  end if;
  if v_from < v_today then
    raise exception 'PRICE_DATE_PAST' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.operation_rates where operation_id = p_operation) then
    select min(d.work_date) into v_first
      from public.output_lines l join public.work_days d on d.id = l.work_day_id
     where l.operation_id = p_operation;
    v_from := least(v_from, coalesce(v_first, v_from));
  elsif exists (select 1 from public.operation_rates
                 where operation_id = p_operation and effective_from = v_from) then
    -- A price starting today can be corrected the same day (only from here:
    -- nobody can delete prices directly, there is no delete policy).
    perform set_config('app.replace_price', 'on', true);
    delete from public.operation_rates where operation_id = p_operation and effective_from = v_from;
    perform set_config('app.replace_price', 'off', true);
  end if;
  insert into public.operation_rates (operation_id, rate, effective_from, created_by)
  values (p_operation, p_rate, v_from, auth.uid());
  return v_from;
end;
$$;

-- Cancels a planned price (one that starts after today).
create or replace function public.sa_cancel_price(p_rate_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.sa_check();
  delete from public.operation_rates where id = p_rate_id; -- the guard refuses prices in effect
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
end;
$$;

-- ---------- 8. What the portal shows ---------------------------------------------------
-- Every style with its operations: order, job roles, price now, the next
-- planned price, the price history and how many lines use it.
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
            order by o.sequence)
            from public.operations o where o.garment_id = g.id), '[]'::jsonb))
        order by g.is_active desc, g.name)
        from public.garments g), '[]'::jsonb));
end;
$$;

revoke execute on function
  public.sa_check(), public.catalog_name(text),
  public.sa_save_style(uuid, text), public.sa_set_style_active(uuid, boolean),
  public.sa_save_operation(uuid, uuid, text, uuid[]), public.sa_set_operation_active(uuid, boolean),
  public.sa_move_operation(uuid, boolean), public.sa_set_price(uuid, numeric, date),
  public.sa_cancel_price(uuid), public.catalog_admin_snapshot()
  from public, anon;
grant execute on function
  public.sa_save_style(uuid, text), public.sa_set_style_active(uuid, boolean),
  public.sa_save_operation(uuid, uuid, text, uuid[]), public.sa_set_operation_active(uuid, boolean),
  public.sa_move_operation(uuid, boolean), public.sa_set_price(uuid, numeric, date),
  public.sa_cancel_price(uuid), public.catalog_admin_snapshot()
  to authenticated;
revoke execute on function public.sa_check(), public.catalog_name(text) from authenticated;

-- ---------- 9. Real time: the apps reload when the catalog changes --------------------
do $$
declare t text;
begin
  foreach t in array array['garments', 'operations', 'operation_rates', 'job_role_operations'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
exception when others then
  raise notice 'realtime publication skipped: %', sqlerrm;
end;
$$;
