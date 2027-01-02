-- Migration 049 — Atendimentos com código próprio.
-- Cada vez que uma conversa é aberta e encerrada vira um registro (atendimento) com código, atendente, setor, canal e motivo.
-- Não apaga nem altera conversas e mensagens: só cria a tabela nova e preenche com o histórico que já existe.
create sequence if not exists attendance_code_seq start 10001;

create table if not exists attendances (
  id uuid primary key default gen_random_uuid(),
  code bigint not null default nextval('attendance_code_seq'),
  account_id uuid not null references accounts(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,                                              -- vazio = em aberto
  closed_by uuid references profiles(id) on delete set null,          -- quem encerrou
  closed_by_name text,
  agent_id uuid references profiles(id) on delete set null,           -- com quem estava ao encerrar
  department_id uuid references departments(id) on delete set null,
  channel_id uuid references channels(id) on delete set null,
  reason text,
  note text,
  last_preview text
);
create unique index if not exists attendances_code_idx on attendances (code);
create unique index if not exists attendances_open_idx on attendances (conversation_id) where closed_at is null;
create index if not exists attendances_closed_idx on attendances (account_id, closed_at desc);
create index if not exists attendances_conv_idx on attendances (conversation_id, opened_at);
alter table attendances enable row level security;

-- 1) Histórico: um atendimento para cada "Conversa encerrada" já registrada
with ev as (
  select m.conversation_id, m."timestamp" as closed_at, m.sender_name, m.text
  from messages m join conversations c on c.id = m.conversation_id
  where m.author = 'system' and m.extra->>'kind' = 'closed' and not coalesce(c.is_group, false)
),
lst as (select conversation_id, max(closed_at) as last_at from ev group by conversation_id),
allc as (
  select * from ev
  union all
  -- encerradas sem esse registro (antigas ou importadas): entram com a data que a conversa tem
  select c.id, coalesce(c.resolved_at, c.last_message_at, c.created_at), null, null
  from conversations c left join lst l on l.conversation_id = c.id
  where c.status = 'resolved' and not coalesce(c.is_group, false)
    and (l.last_at is null or c.resolved_at > l.last_at + interval '2 minutes')
),
ord as (
  select a.*, lag(a.closed_at) over w as prev_at, lead(a.closed_at) over w is null as is_last
  from allc a window w as (partition by a.conversation_id order by a.closed_at)
)
insert into attendances (account_id, conversation_id, opened_at, closed_at, closed_by, closed_by_name, agent_id, department_id, channel_id, reason, note, last_preview)
select c.account_id, c.id,
  coalesce(st.first_at, o.prev_at, least(c.created_at, o.closed_at)), o.closed_at,
  who.id, coalesce(o.sender_name, who.name),
  case when o.is_last and c.status = 'resolved' then coalesce(c.assigned_agent_id, who.id) else who.id end,
  case when o.is_last and c.status = 'resolved' then c.department_id end,
  c.channel_id,
  nullif(trim(substring(o.text from 'Motivo: ([^·]+)')), ''),
  nullif(trim(substring(o.text from 'Motivo: [^·]+ · (.*)$')), ''),
  pv.preview
from ord o
join conversations c on c.id = o.conversation_id
left join lateral (
  select min(m."timestamp") as first_at from messages m
  where m.conversation_id = c.id and m."timestamp" <= o.closed_at and m.author <> 'system'
    and (o.prev_at is null or (m."timestamp" > o.prev_at and (m.direction = 'in' or m.author = 'operator')
         and not (m.direction = 'in' and coalesce(m.text, '') ~ '^\s*\d\s*$')))   -- nota da pesquisa é do atendimento anterior
) st on true
left join lateral (
  select left(coalesce(nullif(m.text, ''), case m.media_type when 'image' then 'Foto' when 'audio' then 'Áudio' when 'video' then 'Vídeo' when 'document' then 'Documento' when 'sticker' then 'Figurinha' end), 120) as preview
  from messages m where m.conversation_id = c.id and m."timestamp" <= o.closed_at and m.author <> 'system'
  order by m."timestamp" desc limit 1
) pv on true
left join lateral (
  select p.id, p.name from profiles p
  where (o.sender_name is not null and p.account_id = c.account_id and lower(trim(p.name)) = lower(trim(o.sender_name)))
     or (o.sender_name is null and p.id::text = c.flow_vars->>'__closedBy')
  limit 1
) who on true
where not exists (select 1 from attendances)
order by o.closed_at;

-- 2) Conversas abertas agora: atendimento em aberto
insert into attendances (account_id, conversation_id, opened_at, channel_id)
select c.account_id, c.id,
  coalesce((select min(m."timestamp") from messages m where m.conversation_id = c.id and m.author <> 'system'
              and m."timestamp" > coalesce((select max(a.closed_at) from attendances a where a.conversation_id = c.id), '-infinity'::timestamptz)
              and (m.direction = 'in' or m.author = 'operator')), c.created_at, now()),
  c.channel_id
from conversations c
where c.status = 'open' and not coalesce(c.is_group, false)
order by c.last_message_at
on conflict do nothing;

-- 3) Daqui para a frente: abre e fecha o atendimento sozinho quando a conversa abre ou encerra
create or replace function track_attendance() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_closer uuid; v_closer_name text; v_prev timestamptz; v_start timestamptz;
begin
  if coalesce(new.is_group, false) then return null; end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  begin
    if new.status = 'open' then
      select max(closed_at) into v_prev from attendances where conversation_id = new.id;
      -- a mensagem do cliente que reabriu a conversa faz parte do atendimento novo
      select coalesce(min("timestamp") filter (where "timestamp" > now() - interval '1 minute'), max("timestamp")) into v_start
      from messages where conversation_id = new.id and direction = 'in'
        and "timestamp" > greatest(coalesce(v_prev, '-infinity'::timestamptz), now() - interval '15 minutes') and "timestamp" <= now();
      insert into attendances (account_id, conversation_id, opened_at, channel_id)
      values (new.account_id, new.id, coalesce(v_start, now()), new.channel_id)
      on conflict do nothing;
    elsif new.status = 'resolved' and tg_op = 'UPDATE' then
      select id, name into v_closer, v_closer_name from profiles where id::text = new.flow_vars->>'__closedBy';
      update attendances set closed_at = now(), closed_by = v_closer, closed_by_name = v_closer_name, agent_id = new.assigned_agent_id,
        department_id = new.department_id, channel_id = new.channel_id, last_preview = left(new.last_message_preview, 120)
      where conversation_id = new.id and closed_at is null;
      if not found then
        select max(closed_at) into v_prev from attendances where conversation_id = new.id;
        insert into attendances (account_id, conversation_id, opened_at, closed_at, closed_by, closed_by_name, agent_id, department_id, channel_id, last_preview)
        values (new.account_id, new.id, coalesce(v_prev, new.created_at, now()), now(), v_closer, v_closer_name, new.assigned_agent_id, new.department_id, new.channel_id, left(new.last_message_preview, 120));
      end if;
    end if;
  exception when others then
    raise warning 'track_attendance: %', sqlerrm;  -- nunca impede a conversa de abrir ou encerrar
  end;
  return null;
end $$;

drop trigger if exists conversations_attendance_ins on conversations;
create trigger conversations_attendance_ins after insert on conversations for each row execute function track_attendance();
drop trigger if exists conversations_attendance_upd on conversations;
create trigger conversations_attendance_upd after update of status on conversations for each row
  when (old.status is distinct from new.status) execute function track_attendance();

-- 4) Conversa que encerrou enquanto este script rodava
update attendances a set closed_at = coalesce(c.resolved_at, now()), agent_id = c.assigned_agent_id, department_id = c.department_id, last_preview = left(c.last_message_preview, 120)
from conversations c where c.id = a.conversation_id and a.closed_at is null and c.status = 'resolved';

notify pgrst, 'reload schema';

select count(*) filter (where closed_at is not null) as fechados, count(*) filter (where closed_at is null) as em_aberto from attendances;
