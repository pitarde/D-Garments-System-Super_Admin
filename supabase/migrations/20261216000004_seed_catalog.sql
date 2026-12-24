-- =====================================================================
-- D-Garments System – Migration 4: starting catalog data (Sprint 0)
-- Job roles named in the requirements and the first garment with its
-- 14 operations in order (SECOND_BRAIN.md, decisions).
-- NO prices yet: Ken adds Polo Straight rates during development (Sprint 2).
-- Pay units: Trim is per dozen because Trimmers are paid per dozen (FR-16);
-- every other operation starts as per piece. [TBC by Ken in Sprint 2:
-- confirm each unit, and which operation Folders record.]
-- Job role -> operation assignments are made by Admin (FR-8), not seeded.
-- Safe to run more than once.
-- =====================================================================

-- Updated 2026-12-19: the job roles are now Sewer, Trimmer/Folder and
-- All Around, all per piece (see migration 20261219000001). This file
-- seeds the new names so running it again never brings Trimmer back.
insert into public.job_roles (name, default_pay_unit) values
  ('Sewer',          'piece'),
  ('Trimmer/Folder', 'piece'),
  ('All Around',     'piece')
on conflict (name) do nothing;

-- Updated 2026-12-19: style is named 'Polo Straight' (migration
-- 20261219000002 renames it on databases seeded before), so running this
-- again never adds a second copy.
insert into public.garments (name) values ('Polo Straight')
on conflict (name) do nothing;

insert into public.operations (garment_id, name, sequence, pay_unit)
select g.id, op.name, op.sequence, op.pay_unit::public.pay_unit
from public.garments g
cross join (values
  ('Collar Prep to Body', 1,  'piece'),
  ('Join Shoulder',       2,  'piece'),
  ('Attach Sleeve',       3,  'piece'),
  ('Side Close',          4,  'piece'),
  ('Prep Sleeve',         5,  'piece'),
  ('Overlock Placket',    6,  'piece'),
  ('Pocket',              7,  'piece'),
  ('Hemming',             8,  'piece'),
  ('Button Hole',         9,  'piece'),
  ('Marking',             10, 'piece'),
  ('Button Sew',          11, 'piece'),
  ('Trim',                12, 'piece'),
  ('Packing',             13, 'piece'),
  ('QC',                  14, 'piece')
) as op (name, sequence, pay_unit)
where g.name = 'Polo Straight'
  -- Updated 2026-12-24: Packing is called Fold now (migration 20261224000001),
  -- so running this again never brings Packing back.
  and not (op.name = 'Packing' and exists (select 1 from public.operations f
             where f.garment_id = g.id and f.name = 'Fold'))
on conflict (garment_id, name) do nothing;
