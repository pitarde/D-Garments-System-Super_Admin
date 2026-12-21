-- =====================================================================
-- Sprint 0 database check. Run in the Supabase SQL Editor AFTER the four
-- migrations. Read-only: it changes nothing. Every row should say PASS.
-- =====================================================================
with expected_tables(name) as (
  values ('job_roles'), ('profiles'), ('garments'), ('operations'),
         ('job_role_operations'), ('operation_rates'), ('payment_requests'),
         ('work_days'), ('output_lines'), ('output_changes'), ('audit_logs')
),
checks(check_name, ok, detail) as (
  select 'All 11 tables exist',
         count(c.relname) = 11,
         count(c.relname) || ' of 11 found'
  from expected_tables e
  left join pg_class c on c.relname = e.name and c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  union all
  select 'Row Level Security is ON for every table',
         bool_and(c.relrowsecurity),
         string_agg(case when not c.relrowsecurity then c.relname end, ', ')
  from pg_class c join expected_tables e on e.name = c.relname
  where c.relnamespace = 'public'::regnamespace
  union all
  select 'Security rules (policies) exist',
         count(*) >= 20, count(*) || ' policies'
  from pg_policies where schemaname = 'public'
  union all
  select 'Signed-out users cannot read tables',
         not bool_or(has_table_privilege('anon', 'public.' || e.name, 'select')),
         null
  from expected_tables e
  union all
  select 'Server rules are installed (guard + audit triggers)',
         count(*) >= 15, count(*) || ' triggers'
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
  union all
  select 'Active job roles (Sewer, Trimmer/Folder, All Around)',
         count(*) = 3, count(*) || ' job roles'
  from public.job_roles where is_active and name in ('Sewer', 'Trimmer/Folder', 'All Around')
  union all
  select 'Polo Straight has 14 operations',
         count(*) = 14, count(*) || ' operations'
  from public.operations o join public.garments g on g.id = o.garment_id
  where g.name = 'Polo Straight'
)
select case when ok then 'PASS' else 'FAIL' end as result, check_name, detail
from checks;
