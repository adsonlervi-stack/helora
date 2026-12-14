-- Uma conversa por cliente EM CADA número (canal) da empresa.
-- Antes: o mesmo cliente falando com dois números caía numa conversa só.
do $$
declare r record;
begin
  for r in
    select con.conname from pg_constraint con
    join pg_class t on t.oid = con.conrelid
    where t.relname = 'conversations' and con.contype = 'u'
      and pg_get_constraintdef(con.oid) ilike '%(account_id, platform, external_id)%'
  loop
    execute format('alter table public.conversations drop constraint %I', r.conname);
  end loop;
end $$;

create unique index if not exists conversations_account_platform_channel_external_uidx
  on public.conversations (account_id, platform, coalesce(channel_id, '00000000-0000-0000-0000-000000000000'::uuid), external_id);
