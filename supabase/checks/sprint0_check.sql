-- =====================================================================
-- Sprint 0 database check. Run in the Supabase SQL Editor AFTER the four
-- migrations. Read-only: it changes nothing. Every row should say PASS.
-- =====================================================================
with expected_tables(name) as (
  values ('job_roles'), ('profiles'), ('garments'), ('operations'),
         ('job_role_operations'), ('operation_rates'), ('output_entries'),
         ('payrolls'), ('payroll_items'), ('payout_requests'), ('payments'),
         ('adjustments'), ('audit_logs')
),
checks(check_name, ok, detail) as (
  select 'All 13 tables exist',
         count(c.relname) = 13,
         count(c.relname) || ' of 13 found'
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
         count(*) >= 35, count(*) || ' policies'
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
  select 'Job roles seeded (Sewer, Trimmer, Folder)',
         count(*) = 3, count(*) || ' job roles'
  from public.job_roles where name in ('Sewer', 'Trimmer', 'Folder')
  union all
  select 'Polo Straight has 14 operations',
         count(*) = 14, count(*) || ' operations'
  from public.operations o join public.garments g on g.id = o.garment_id
  where g.name = 'Uniform – Polo Straight'
)
select case when ok then 'PASS' else 'FAIL' end as result, check_name, detail
from checks;
