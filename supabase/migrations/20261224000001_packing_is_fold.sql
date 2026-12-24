-- Ken (2026-12-24): the Trimmer/Folder role records Trim, Fold, QC and Marking.
-- "Packing" is the same work under its new name "Fold": same operation, so its
-- price, its job roles (Trimmer/Folder, All Around) and any recorded output
-- stay as they are. Nothing happens in a style that already has a "Fold".
update public.operations o set name = 'Fold'
 where o.name = 'Packing'
   and not exists (select 1 from public.operations x
                    where x.garment_id = o.garment_id and lower(x.name) = 'fold');
