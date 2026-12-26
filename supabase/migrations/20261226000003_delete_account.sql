-- Deleting an account (Ken, 2026-12-26):
--   * Refused while the person has output that is not paid (UNPAID_OUTPUT), and
--     for the only active Admin (LAST_ADMIN): nobody could pay then.
--   * Else everything personal is erased: sign-in, name, Gmail, mobile, address,
--     GCash, sign-up request, notifications, reasons, notes, times and log lines.
--   * The PAID pieces and amounts stay without a name ("Deleted person"), so past
--     totals still match the money really paid. They move to a new, empty person
--     (profiles.deleted_at) with another id; the old id is gone everywhere.
-- All in one step: if anything fails, nothing is deleted.

-- ---------- 1. A person without a sign-in ----------------------------------------------
alter table public.profiles add column if not exists deleted_at timestamptz;
alter table public.profiles alter column email drop not null;
alter table public.profiles add constraint profiles_email_needed check (deleted_at is not null or email is not null);
alter table public.profiles drop constraint profiles_employee_fields;
alter table public.profiles add constraint profiles_employee_fields check (
  deleted_at is not null
  or (role = 'employee' and worker_type is not null and job_role_id is not null)
  or (role <> 'employee' and worker_type is null and job_role_id is null));

-- Every real account still needs its sign-in: auth_id = id, empty when deleted.
alter table public.profiles add column if not exists auth_id uuid;
create or replace function public.profiles_auth_id()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.auth_id := case when new.deleted_at is null then new.id end;
  return new;
end;
$$;
create trigger profiles_auth_id before insert or update on public.profiles
  for each row execute function public.profiles_auth_id();
alter table public.profiles disable trigger user;
update public.profiles set auth_id = id;
alter table public.profiles enable trigger user;
alter table public.profiles drop constraint profiles_id_fkey;
alter table public.profiles add constraint profiles_auth_id_fkey
  foreign key (auth_id) references auth.users (id) on delete restrict;
create index if not exists profiles_auth on public.profiles (auth_id);

-- Nobody sees a deleted person in a list of accounts.
drop policy profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (deleted_at is null and (select public.is_active_user())
         and (id = (select auth.uid()) or (select public.is_staff())));

-- ---------- 2. The locks let the wipe through, and nothing else --------------------------
create or replace function public.write_audit_log()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  -- A wipe writes one line itself, without personal details.
  if current_setting('app.wipe_person', true) = 'on' then return null; end if;
  if tg_op = 'UPDATE' and v_old - 'last_seen_at' - 'updated_at' = v_new - 'last_seen_at' - 'updated_at' then
    return null;
  end if;
  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), lower(tg_op), tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id',
             v_new ->> 'entry_id', v_old ->> 'entry_id',
             v_new ->> 'operation_id', v_old ->> 'operation_id'),
    v_old - 'status_token', v_new - 'status_token');
  return null;  -- AFTER trigger
end;
$$;

create or replace function public.audit_logs_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and 'on' in (current_setting('app.forget_person', true), current_setting('app.wipe_person', true)) then
    return new;
  end if;
  if tg_op = 'DELETE' and current_setting('app.wipe_person', true) = 'on' then return old; end if;
  raise exception 'audit_logs records cannot be changed or deleted.' using errcode = 'P0001';
end;
$$;

create or replace function public.operation_rates_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and (old.effective_from > public.manila_today()
      or (old.effective_from = public.manila_today()
          and current_setting('app.replace_price', true) = 'on')) then
    return old;
  end if;
  -- Only who made the price, never the price.
  if tg_op = 'UPDATE' and current_setting('app.wipe_person', true) = 'on'
     and to_jsonb(new) - 'created_by' = to_jsonb(old) - 'created_by' then
    return new;
  end if;
  raise exception 'PRICE_LOCKED' using errcode = 'P0001';
end;
$$;

-- ---------- 3. The saved 3-week reports ----------------------------------------------------
-- The amounts stay as they were; the name, note, times and reasons go.
create or replace function public.archive_without(p_data jsonb, p_names text[])
returns jsonb language sql immutable set search_path = ''
as $$
  select p_data
    || jsonb_build_object(
      'employees', coalesce((select jsonb_agg(case when x.e ->> 'name' = any (p_names)
          then x.e || '{"name": "Deleted person", "job_role": null, "worker_type": null}' else x.e end order by x.n)
          from jsonb_array_elements(p_data -> 'employees') with ordinality x(e, n)), '[]'),
      'lines', coalesce((select jsonb_agg(case when x.e ->> 'employee' = any (p_names)
          then x.e || '{"employee": "Deleted person"}' else x.e end order by x.n)
          from jsonb_array_elements(p_data -> 'lines') with ordinality x(e, n)), '[]'),
      'days', coalesce((select jsonb_agg(x.e order by x.n)
          from jsonb_array_elements(p_data -> 'days') with ordinality x(e, n)
         where not (x.e ->> 'employee' = any (p_names))), '[]'),
      'payments', coalesce((select jsonb_agg(x.e
          || case when x.e ->> 'employee' = any (p_names) then '{"employee": "Deleted person", "note": null}'::jsonb else '{}' end
          || case when x.e ->> 'reviewer' = any (p_names) then '{"reviewer": "Deleted person"}'::jsonb else '{}' end
          || case when x.e ->> 'adjusted_by' = any (p_names) then '{"adjusted_by": "Deleted person"}'::jsonb else '{}' end
          order by x.n)
          from jsonb_array_elements(p_data -> 'payments') with ordinality x(e, n)), '[]'))
$$;

-- ---------- 4. Delete an account ----------------------------------------------------------
create or replace function public.sa_delete_account(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_person public.profiles;
  v_nobody uuid := gen_random_uuid();
  v_names text[];
  v_fk record;
  v_used boolean := false;
  v_count bigint;
begin
  perform public.sa_check();
  -- Locked first, so no output can come in between the check and the wipe.
  perform 1 from public.profiles where role = 'admin' order by id for update;
  select * into v_person from public.profiles where id = p_id and deleted_at is null for update;
  if not found then raise exception 'ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  if v_person.role = 'super_admin' then raise exception 'CANNOT_DELETE_SUPER_ADMIN' using errcode = 'P0001'; end if;
  perform 1 from public.work_days where employee_id = p_id order by id for update;
  if exists (select 1 from public.work_days d join public.output_lines l on l.work_day_id = d.id
              where d.employee_id = p_id and d.status <> 'paid' and l.removed_at is null) then
    raise exception 'UNPAID_OUTPUT' using errcode = 'P0001';
  end if;
  if v_person.role = 'admin' and v_person.is_active
     and not exists (select 1 from public.profiles where role = 'admin' and is_active and id <> p_id) then
    raise exception 'LAST_ADMIN' using errcode = 'P0001';
  end if;
  perform set_config('app.wipe_person', 'on', true);

  -- The saved reports hold names only: every name this person ever had, except
  -- one that somebody else has now.
  select array_agg(distinct x.name) into v_names from (
    select v_person.full_name as name
    union select a.old_data ->> 'full_name' from public.audit_logs a where a.table_name = 'profiles' and a.record_id = p_id::text
    union select a.new_data ->> 'full_name' from public.audit_logs a where a.table_name = 'profiles' and a.record_id = p_id::text) x
   where x.name is not null and not exists (select 1 from public.profiles p
                                             where p.id <> p_id and p.deleted_at is null and p.full_name = x.name);
  if v_names is not null then
    update public.report_archives r set data = public.archive_without(r.data, v_names)
     where r.data is distinct from public.archive_without(r.data, v_names);
  end if;

  -- The log: their account, sign-up request and recording. What is left of their
  -- payments and of an admin's work points to nobody, without notes.
  delete from public.audit_logs a
   where (a.table_name = 'profiles' and a.record_id = p_id::text)
      or (a.table_name = 'registration_requests' and a.record_id in (
            select r.id::text from public.registration_requests r where r.email = v_person.email or r.profile_id = p_id))
      or (a.table_name = 'work_days' and p_id::text in (a.old_data ->> 'employee_id', a.new_data ->> 'employee_id'))
      or (a.table_name = 'output_lines' and coalesce(a.new_data, a.old_data) ->> 'work_day_id' in (
            select d.id::text from public.work_days d where d.employee_id = p_id));

  -- Their own things, and days without paid output.
  delete from public.registration_requests where email = v_person.email or profile_id = p_id;
  delete from public.output_changes where employee_id = p_id;
  delete from public.seen_marks where user_id = p_id;
  delete from public.unpaid_copies where employee_id = p_id;
  delete from public.portal_attempts where email_key = md5(v_person.email);
  delete from public.portal_tickets where user_id = p_id;
  delete from public.day_aliases a using public.work_days d where d.id = a.work_day_id and d.employee_id = p_id;
  delete from public.output_lines l using public.work_days d
   where d.id = l.work_day_id and d.employee_id = p_id and l.removed_at is not null;
  delete from public.work_days d where d.employee_id = p_id
     and not exists (select 1 from public.output_lines l where l.work_day_id = d.id);
  delete from public.audit_logs a using public.payment_requests r
   where a.table_name = 'payment_requests' and a.record_id = r.id::text and r.employee_id = p_id
     and coalesce(r.paid_amount, 0) = 0 and not exists (select 1 from public.work_days d where d.request_id = r.id);
  delete from public.payment_requests r where r.employee_id = p_id and coalesce(r.paid_amount, 0) = 0
     and not exists (select 1 from public.work_days d where d.request_id = r.id);
  update public.audit_logs a set old_data = a.old_data - 'note', new_data = a.new_data - 'note'
   where a.table_name = 'payment_requests'
     and p_id::text in (a.old_data ->> 'employee_id', a.new_data ->> 'employee_id');

  -- The numbers that stay: pieces, price, amount and date.
  update public.output_lines l
     set original_pieces = null, original_operation_id = null, added_in_review = false,
         created_at = d.work_date::timestamp at time zone 'Asia/Manila'
    from public.work_days d where d.id = l.work_day_id and d.employee_id = p_id;
  update public.work_days d
     set zero_reason = null, auto_timed_out = false, saved_offline = false,
         time_in = d.work_date::timestamp at time zone 'Asia/Manila',
         time_out = d.work_date::timestamp at time zone 'Asia/Manila',
         created_at = d.work_date::timestamp at time zone 'Asia/Manila'
   where d.employee_id = p_id;
  update public.payment_requests set note = null where employee_id = p_id;

  -- Whatever still points to this person now points to nobody. Every link in
  -- the database is found by itself, also ones added later.
  insert into public.profiles (id, username, full_name, role, is_active, deleted_at)
  values (v_nobody, 'deleted-' || v_nobody, 'Deleted person', v_person.role, false, now());
  for v_fk in
    select c.conrelid::regclass as tab, a.attname as col
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.confrelid = 'public.profiles'::regclass and cardinality(c.conkey) = 1
  loop
    execute format('update %s set %I = $1 where %I = $2', v_fk.tab, v_fk.col, v_fk.col) using v_nobody, p_id;
    get diagnostics v_count = row_count;
    v_used := v_used or v_count > 0;
  end loop;
  update public.audit_logs a
     set actor_id = case when a.actor_id = p_id then v_nobody else a.actor_id end,
         old_data = replace(a.old_data::text, p_id::text, v_nobody::text)::jsonb,
         new_data = replace(a.new_data::text, p_id::text, v_nobody::text)::jsonb
   where a.actor_id = p_id or strpos(a.old_data::text, p_id::text) > 0 or strpos(a.new_data::text, p_id::text) > 0;
  get diagnostics v_count = row_count;
  if not v_used and v_count = 0 then delete from public.profiles where id = v_nobody; end if;

  delete from public.profiles where id = p_id;
  delete from auth.users where id = p_id;  -- with their sessions, Google link and codes
  -- Supabase's own sign-in log, where it exists.
  if to_regclass('auth.audit_log_entries') is not null then
    execute 'delete from auth.audit_log_entries where strpos(payload::text, $1) > 0 or strpos(payload::text, $2) > 0'
      using p_id::text, '"' || v_person.email || '"';
  end if;

  insert into public.audit_logs (actor_id, action, table_name, old_data)
  values (auth.uid(), 'delete', 'profiles', jsonb_build_object('role', v_person.role));
  perform set_config('app.wipe_person', 'off', true);
end;
$$;

-- ---------- 5. Dina's lists, advice and reports --------------------------------------------
-- Small changes in long functions; it stops when a text is not found.
do $$
declare
  x record;
  v_src text;
begin
  for x in select * from (values
    -- Dina no longer sees a deleted person or their payments.
    ('public.admin_snapshot()', 'where r.employee_id = p.id', 'where r.employee_id = p.id and p.deleted_at is null'),
    ('public.admin_snapshot()', 'where r.status = ''awaiting'' or r.paid_at >= public.paid_shown_from()), ''[]''::jsonb));',
     'where r.status = ''awaiting'' or (r.paid_at >= public.paid_shown_from()
                             and not exists (select 1 from public.profiles g where g.id = r.employee_id and g.deleted_at is not null))), ''[]''::jsonb));'),
    -- No advice about someone who is gone ("ask Deleted person why ...").
    ('public.analytics_snapshot(date,date)', 'case when e.judged then e.per_day <= e.usual * 0.8 end',
     'case when e.judged and p.deleted_at is null then e.per_day <= e.usual * 0.8 end'),
    -- Their times are erased, so no line in the list of days.
    ('public.report_data(date,date)', 'where d.work_date between p_from and p_to), ''[]''::jsonb),',
     'where d.work_date between p_from and p_to and p.deleted_at is null), ''[]''::jsonb),')
  ) v(fn, old_text, new_text) loop
    v_src := replace(pg_get_functiondef(x.fn::regprocedure), E'\r', '');
    if (length(v_src) - length(replace(v_src, x.old_text, ''))) <> length(x.old_text) then
      raise exception 'Not found exactly once in %: %', x.fn, x.old_text;
    end if;
    execute replace(v_src, x.old_text, x.new_text);
  end loop;
end;
$$;

-- ---------- 6. Rights ------------------------------------------------------------------------
revoke execute on function public.profiles_auth_id(), public.archive_without(jsonb, text[]) from public, anon, authenticated;
revoke execute on function public.sa_delete_account(uuid) from public, anon;
grant execute on function public.sa_delete_account(uuid) to authenticated;
