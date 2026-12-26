// Turns a backup file of the portal ("Download backup") into SQL that puts
// everything back into an EMPTY project where all migrations were run.
//   node supabase/backup/restore.mjs <backup.json> <restore.sql>
// The SQL file holds personal data: delete it after use, never commit it.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// In this order every row finds what it points to.
const TABLES = ['job_roles', 'garments', 'operations', 'job_role_operations', 'profiles', 'operation_rates',
  'registration_requests', 'payment_requests', 'work_days', 'output_lines', 'output_changes', 'day_aliases',
  'report_archives', 'seen_marks', 'audit_logs', 'unpaid_copies'];
// Added later: a backup from before that has no such list.
const NEWER = ['unpaid_copies'];

export function restoreSql(backup) {
  if (backup?.app !== 'd-garments' || backup.version !== 1 || !backup.tables) throw new Error('This is not a backup of the portal.');
  for (const t of NEWER) backup.tables[t] ??= [];
  for (const t of TABLES) if (!Array.isArray(backup.tables?.[t])) throw new Error(`The backup has no "${t}".`);
  const text = (rows) => {
    const json = JSON.stringify(rows);
    let tag = 'b';
    while (json.includes(`$${tag}$`)) tag += 'b';
    return `$${tag}$${json}$${tag}$`;
  };
  // Deleted people have no sign-in any more.
  const people = backup.tables.profiles.filter((p) => !p.deleted_at).map((p) => ({ id: p.id, email: p.email }));
  return `-- Backup of ${backup.made_at}. Only for an EMPTY project with all migrations.
begin;
do $$ begin
  if (select count(*) from public.profiles) > 0 or (select count(*) from public.work_days) > 0 then
    raise exception 'STOP: this project already has data.';
  end if;
end $$;
-- The sign-in accounts, without a password: everybody uses Google or "Forgot password?" once.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, encrypted_password, confirmation_token, recovery_token,
    email_change, email_change_token_new)
  select '00000000-0000-0000-0000-000000000000', x.id, 'authenticated', 'authenticated', x.email, now(), now(), now(),
         '{"provider":"email","providers":["email"]}', '{}', '', '', '', '', ''
    from jsonb_to_recordset(${text(people)}::jsonb) x(id uuid, email text);
-- As it was: no rules, no log entries and no triggers while filling.
set local session_replication_role = replica;
truncate ${TABLES.map((t) => `public.${t}`).join(', ')};
${TABLES.map((t) => `insert into public.${t} overriding system value select * from jsonb_populate_recordset(null::public.${t}, ${text(backup.tables[t])}::jsonb);`).join('\n')}
update public.profiles set auth_id = id where deleted_at is null and auth_id is null; -- backups from before 2026-12-26
select setval(pg_get_serial_sequence('public.audit_logs', 'id'), greatest(1, (select coalesce(max(id), 0) from public.audit_logs)));
commit;
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , from, to] = process.argv;
  if (!from || !to) throw new Error('Use: node restore.mjs <backup.json> <restore.sql>');
  writeFileSync(to, restoreSql(JSON.parse(readFileSync(from, 'utf8'))));
  console.log(`Ready: ${to}`);
}
