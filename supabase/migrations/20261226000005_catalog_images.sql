-- One optional image per style and operation (Ken, 2026-12-26). The Super Admin
-- adds, changes and removes it in the portal; employees and the Admin open it
-- in the app (View). The files are private: only signed-in, active accounts can
-- read them, there is no public link.

-- ---------- 1. Where the image is ---------------------------------------------------------
-- "<id of the style or operation>/<random>.jpg"; another image = another path, so
-- phones know that they must get it again.
alter table public.garments add column if not exists image_path text;
alter table public.operations add column if not exists image_path text;
alter table public.garments add constraint garments_image_path
  check (image_path ~ ('^' || id || '/[0-9a-f-]{36}\.jpg$'));
alter table public.operations add constraint operations_image_path
  check (image_path ~ ('^' || id || '/[0-9a-f-]{36}\.jpg$'));

-- Deleted for good: its image goes too (the portal deletes the file).
create or replace function public.deleted_without_image()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.deleted_at is not null then new.image_path := null; end if;
  return new;
end;
$$;
create trigger garments_no_image before update on public.garments
  for each row execute function public.deleted_without_image();
create trigger operations_no_image before update on public.operations
  for each row execute function public.deleted_without_image();

-- p_path null = remove. Returns the path before, so that file can be deleted.
create or replace function public.sa_set_image(p_kind text, p_id uuid, p_path text)
returns text language plpgsql security definer set search_path = ''
as $$
declare v_old text;
begin
  perform public.sa_check();
  if p_path is not null and p_path !~ ('^' || p_id || '/[0-9a-f-]{36}\.jpg$') then
    raise exception 'IMAGE_INVALID' using errcode = 'P0001';
  end if;
  if p_kind = 'style' then
    select image_path into v_old from public.garments where id = p_id and deleted_at is null for update;
    if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
    update public.garments set image_path = p_path where id = p_id;
  elsif p_kind = 'operation' then
    select image_path into v_old from public.operations where id = p_id and deleted_at is null for update;
    if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
    update public.operations set image_path = p_path where id = p_id;
  else
    raise exception 'IMAGE_INVALID' using errcode = 'P0001';
  end if;
  return v_old;
end;
$$;
revoke execute on function public.sa_set_image(text, uuid, text) from public, anon;
grant execute on function public.sa_set_image(text, uuid, text) to authenticated;
revoke execute on function public.deleted_without_image() from public, anon, authenticated;

-- ---------- 2. The apps and the portal get the path ------------------------------------------
-- Small changes in long functions; it stops when a text is not found.
do $$
declare
  x record;
  v_src text;
begin
  for x in select * from (values
    ('public.catalog_for(uuid)', '''style'', g.name,', '''style'', g.name, ''style_image'', g.image_path, ''image'', o.image_path,'),
    ('public.catalog_off(uuid)', '''off_at'', x.off)', '''off_at'', x.off, ''style_image'', x.style_image, ''image'', x.image)'),
    ('public.catalog_off(uuid)', 'g.name as style, o.id,', 'g.name as style, g.image_path as style_image, o.image_path as image, o.id,'),
    ('public.catalog_admin_snapshot()', '''created_at'', g.created_at,', '''created_at'', g.created_at, ''image'', g.image_path,'),
    ('public.catalog_admin_snapshot()', '''sequence'', o.sequence,', '''sequence'', o.sequence, ''image'', o.image_path,'),
    -- An image is no news for the count beside a page.
    ('public.audit_meaningful(jsonb,jsonb)', '''status_token'')', '''status_token'', ''image_path'', ''off_at'')')
  ) v(fn, old_text, new_text) loop
    v_src := replace(pg_get_functiondef(x.fn::regprocedure), E'\r', '');
    if (length(v_src) - length(replace(v_src, x.old_text, ''))) <> length(x.old_text) then
      raise exception 'Not found exactly once in %: %', x.fn, x.old_text;
    end if;
    -- A half-changed function is allowed for a moment (catalog_off has two changes).
    set local check_function_bodies = off;
    execute replace(v_src, x.old_text, x.new_text);
  end loop;
end;
$$;

-- ---------- 3. The files (Supabase Storage; missing in the backup test) -----------------------
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'Storage is not available here.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('catalog-images', 'catalog-images', false, 1048576, array['image/jpeg'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                                 allowed_mime_types = excluded.allowed_mime_types;
  create policy catalog_images_read on storage.objects for select to authenticated
    using (bucket_id = 'catalog-images' and (select public.is_active_user()));
  create policy catalog_images_add on storage.objects for insert to authenticated
    with check (bucket_id = 'catalog-images' and (select public.is_super_admin()));
  create policy catalog_images_delete on storage.objects for delete to authenticated
    using (bucket_id = 'catalog-images' and (select public.is_super_admin()));
end;
$$;
