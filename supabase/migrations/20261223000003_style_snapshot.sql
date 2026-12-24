-- Redesigned Analytics (GPT's draft, 2026-12-23): the Styles list and its
-- pop-up. Every active style of the catalog (and any other style with output
-- in the period), A-Z, with its totals, how many different employees worked
-- on it, and its active operations WITHOUT output in the period.
-- Read only; the operations WITH output already come from analytics_snapshot.

create or replace function public.style_snapshot(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.staff_range_check(p_from, p_to);
  return (
    with f as materialized (select * from public.output_facts(p_from, p_to)),
    t as (
      select o.garment_id, sum(f.pieces) as pieces, sum(f.amount) as amount,
             count(distinct f.employee_id) as workers,
             count(*) filter (where f.rate is null) as unpriced
        from f join public.operations o on o.id = f.operation_id
       group by o.garment_id)
    select coalesce(jsonb_agg(jsonb_build_object(
             'style', g.name, 'pieces', coalesce(t.pieces, 0), 'amount', coalesce(t.amount, 0),
             'workers', coalesce(t.workers, 0), 'unpriced', coalesce(t.unpriced, 0),
             'idle', coalesce((select jsonb_agg(o.name order by lower(o.name), o.name)
                                 from public.operations o
                                where o.garment_id = g.id and o.is_active
                                  and not exists (select 1 from f where f.operation_id = o.id)), '[]'::jsonb))
             order by lower(g.name), g.name), '[]'::jsonb)
      from public.garments g
      left join t on t.garment_id = g.id
     where g.is_active or t.garment_id is not null);
end;
$$;
revoke execute on function public.style_snapshot(date, date) from public, anon;
grant execute on function public.style_snapshot(date, date) to authenticated;
