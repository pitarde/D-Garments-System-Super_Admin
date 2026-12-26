-- Work done before a style or operation was switched off or deleted (Ken, 2026-12-26):
--   * Output typed before that moment is still accepted when it arrives later
--     (typed offline).
--   * An employee can correct the pieces of a line that is already saved, as long
--     as the day is open.
--   * Dina can add a missing line with it to a day that started before that moment.
-- New output with it stays refused.
--   * Deleting waits until nobody is recording (SOMEONE_RECORDING); switching off
--     is always possible. A forgotten day closes by itself at 12:00 AM.

-- ---------- 1. Since when it is off ------------------------------------------------------
alter table public.garments add column if not exists off_at timestamptz;
alter table public.operations add column if not exists off_at timestamptz;

create or replace function public.remember_off_at()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.is_active then new.off_at := null;
  elsif tg_op = 'INSERT' or old.is_active then new.off_at := public.app_now();
  else new.off_at := old.off_at; -- deleting something that was already off
  end if;
  return new;
end;
$$;
create trigger garments_off_at before insert or update on public.garments
  for each row execute function public.remember_off_at();
create trigger operations_off_at before insert or update on public.operations
  for each row execute function public.remember_off_at();

-- What is off already: the moment is in the log. Not found = off since always.
alter table public.garments disable trigger user;
alter table public.operations disable trigger user;
update public.garments g set off_at = (select max(a.at) from public.audit_logs a
    where a.table_name = 'garments' and a.record_id = g.id::text
      and a.old_data ->> 'is_active' = 'true' and a.new_data ->> 'is_active' = 'false')
 where not g.is_active;
update public.operations o set off_at = (select max(a.at) from public.audit_logs a
    where a.table_name = 'operations' and a.record_id = o.id::text
      and a.old_data ->> 'is_active' = 'true' and a.new_data ->> 'is_active' = 'false')
 where not o.is_active;
alter table public.garments enable trigger user;
alter table public.operations enable trigger user;

-- ---------- 2. Could this employee record it at that moment? -------------------------------
-- Something deleted can never get a price any more, so without a price on the
-- work date it stays refused: the request could not be paid.
create or replace function public.could_record(p_employee uuid, p_operation uuid, p_at timestamptz, p_work_date date)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
      join public.job_role_operations j on j.job_role_id = p.job_role_id
      join public.operations o on o.id = j.operation_id
      join public.garments g on g.id = o.garment_id
     where p.id = p_employee and j.operation_id = p_operation
       and (o.is_active or o.off_at > p_at) and (g.is_active or g.off_at > p_at)
       and ((o.deleted_at is null and g.deleted_at is null) or public.rate_on(o.id, p_work_date) is not null))
$$;

create or replace function public.save_line(
  p_id uuid, p_day uuid, p_operation uuid, p_pieces integer, p_at timestamptz default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_day public.work_days;
begin
  if not public.is_active_employee() then raise exception 'NOT_EMPLOYEE' using errcode = 'P0001'; end if;
  select * into v_day from public.my_day(p_day);
  if v_day.id is null
     or not (v_day.status = 'recording'
             or (v_day.status = 'recorded' and (v_day.auto_timed_out or public.sent_late(p_at)))) then
    raise exception 'DAY_CLOSED' using errcode = 'P0001';
  end if;
  -- A saved line keeps its operation: its pieces can always be corrected.
  if not exists (select 1 from public.output_lines
                  where id = p_id and work_day_id = v_day.id and operation_id = p_operation)
     and not public.could_record(v_me, p_operation, public.phone_time(p_at), v_day.work_date) then
    raise exception 'OPERATION_NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_pieces is null or p_pieces < 1 or p_pieces > 99999 then
    raise exception 'PIECES_INVALID' using errcode = 'P0001';
  end if;
  insert into public.output_lines (id, work_day_id, operation_id, pieces)
  values (p_id, v_day.id, p_operation, p_pieces)
  on conflict (id) do update set operation_id = excluded.operation_id, pieces = excluded.pieces
   where public.output_lines.work_day_id = v_day.id;
  -- A line arrived: the day is no longer a zero-output day.
  if v_day.status = 'recorded' then
    update public.work_days set zero_reason = null, saved_offline = true where id = v_day.id;
  end if;
end;
$$;

-- ---------- 3. Dina: what was switched off, for the days before it -------------------------
-- Only what can matter: off after the start of a day she can still change. When
-- something with the same name is in use, that one is used.
create or replace function public.catalog_off(p_employee uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('style', x.style, 'operation_id', x.id, 'operation', x.operation,
                                               'rate', x.rate, 'off_at', x.off) order by lower(x.style), lower(x.operation)), '[]'::jsonb)
    from (select distinct on (lower(g.name), lower(o.name)) g.name as style, o.id, o.name as operation, t.off,
                 public.rate_on(o.id, (t.off at time zone 'Asia/Manila')::date) as rate
            from public.profiles p
            join public.job_role_operations j on j.job_role_id = p.job_role_id
            join public.operations o on o.id = j.operation_id
            join public.garments g on g.id = o.garment_id
            cross join lateral (select case
              when (not o.is_active and o.off_at is null) or (not g.is_active and g.off_at is null) then null
              else least(o.off_at, g.off_at) end as off) t
           where p.id = p_employee and not (o.is_active and g.is_active) and t.off is not null
             and exists (select 1 from public.work_days d join public.payment_requests r on r.id = d.request_id
                          where d.employee_id = p.id and d.time_in < t.off
                            and (r.status = 'awaiting' or r.paid_at >= public.paid_shown_from())
                            and public.could_record(p.id, o.id, d.time_in, d.work_date))
             and not exists (select 1 from public.job_role_operations j2
                              join public.operations o2 on o2.id = j2.operation_id and o2.is_active
                              join public.garments g2 on g2.id = o2.garment_id and g2.is_active
                             where j2.job_role_id = p.job_role_id
                               and lower(g2.name) = lower(g.name) and lower(o2.name) = lower(o.name))
           order by lower(g.name), lower(o.name), t.off desc) x
$$;

-- Small changes in long functions; it stops when a text is not found.
do $$
declare
  x record;
  v_src text;
begin
  for x in select * from (values
    ('public.admin_snapshot()', '''catalog'', public.catalog_for(p.id))',
     '''catalog'', public.catalog_for(p.id), ''catalog_off'', public.catalog_off(p.id))'),
    ('public.admin_save_line(uuid,uuid,uuid,uuid,integer)', 'not public.role_has_operation(v_req.employee_id, p_operation)',
     'not public.could_record(v_req.employee_id, p_operation, v_day.time_in, v_day.work_date)'),
    ('public.sa_delete_operation(uuid)', 'if public.unpaid_without_price(p_id) then',
     'if exists (select 1 from public.work_days where status = ''recording'') then raise exception ''SOMEONE_RECORDING'' using errcode = ''P0001''; end if;
  if public.unpaid_without_price(p_id) then'),
    ('public.sa_delete_style(uuid)', 'if exists (select 1 from public.operations o where o.garment_id = p_id and public.unpaid_without_price(o.id)) then',
     'if exists (select 1 from public.work_days where status = ''recording'') then raise exception ''SOMEONE_RECORDING'' using errcode = ''P0001''; end if;
  if exists (select 1 from public.operations o where o.garment_id = p_id and public.unpaid_without_price(o.id)) then'),
    -- Technical fields are not for the audit trail.
    ('public.audit_feed(date,date,integer)', '''created_at'']', '''created_at'', ''off_at'', ''auth_id'']')
  ) v(fn, old_text, new_text) loop
    v_src := replace(pg_get_functiondef(x.fn::regprocedure), E'\r', '');
    if (length(v_src) - length(replace(v_src, x.old_text, ''))) <> length(x.old_text) then
      raise exception 'Not found exactly once in %: %', x.fn, x.old_text;
    end if;
    execute replace(v_src, x.old_text, x.new_text);
  end loop;
end;
$$;

revoke execute on function public.remember_off_at(), public.catalog_off(uuid),
  public.could_record(uuid, uuid, timestamptz, date) from public, anon, authenticated;
