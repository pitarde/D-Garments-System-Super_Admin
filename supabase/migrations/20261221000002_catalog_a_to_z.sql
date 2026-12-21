-- Ken (M3-17 note, 2026-12-21): no up/down arrows. Styles and operations
-- are listed A–Z (ignoring capitals) everywhere: the portal and the app.
-- operations.sequence stays as an internal number only (no longer shown).

drop function if exists public.sa_move_operation(uuid, boolean);

-- The catalog someone may record from, A–Z by style, then operation.
create or replace function public.catalog_for(p_employee uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'style', g.name, 'operation_id', o.id, 'operation', o.name,
           'rate', public.rate_on(o.id, public.manila_today()))
           order by lower(g.name), g.name, lower(o.name), o.name), '[]'::jsonb)
    from public.profiles p
    join public.job_role_operations j on j.job_role_id = p.job_role_id
    join public.operations o on o.id = j.operation_id and o.is_active
    join public.garments g on g.id = o.garment_id and g.is_active
   where p.id = p_employee
$$;
revoke execute on function public.catalog_for(uuid) from public, anon, authenticated;

-- The portal view, A–Z by style, then operation.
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
            from public.operations o where o.garment_id = g.id), '[]'::jsonb))
        order by lower(g.name), g.name)
        from public.garments g), '[]'::jsonb));
end;
$$;

