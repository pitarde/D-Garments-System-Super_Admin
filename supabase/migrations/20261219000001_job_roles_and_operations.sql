-- =====================================================================
-- D-Garments System – Migration 9: job roles and their operations (Module 2)
-- Ken's decisions, 2026-12-19 (SECOND_BRAIN.md):
--   * Trimmer and Folder become one job role: "Trimmer/Folder".
--   * New job role "All Around": can record every operation.
--   * Everything is counted and paid per piece (no per-dozen).
--   * Sewer records every Polo Straight operation except Marking, Trim,
--     Packing and QC; Trimmer/Folder records only those four.
-- No account or request used Trimmer or Folder when this was written,
-- so nobody's job role changes. "Folder" is switched off (not deleted)
-- so it stays in the history but no longer shows in any list.
-- Safe to run more than once.
-- =====================================================================

-- 1. Job roles.
update public.job_roles set name = 'Trimmer/Folder'
 where name = 'Trimmer'
   and not exists (select 1 from public.job_roles where name = 'Trimmer/Folder');

update public.job_roles set is_active = false where name = 'Folder';

insert into public.job_roles (name, default_pay_unit) values ('All Around', 'piece')
on conflict (name) do nothing;

-- 2. Per piece everywhere.
update public.job_roles  set default_pay_unit = 'piece' where default_pay_unit <> 'piece';
update public.operations set pay_unit = 'piece'         where pay_unit <> 'piece';

-- 3. Which operations each job role can record (Polo Straight).
insert into public.job_role_operations (job_role_id, operation_id)
select jr.id, o.id
  from public.job_roles jr
  join public.operations o on o.is_active
  join public.garments g on g.id = o.garment_id and g.name = 'Uniform – Polo Straight'
 where (jr.name = 'Sewer'          and o.name not in ('Marking', 'Trim', 'Packing', 'QC'))
    or (jr.name = 'Trimmer/Folder' and o.name in ('Marking', 'Trim', 'Packing', 'QC'))
    or  jr.name = 'All Around'
on conflict do nothing;
