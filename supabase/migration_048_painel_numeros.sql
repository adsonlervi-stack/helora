-- Migration 048 — Corrige os números do Painel.
-- 1ª resposta e tempo de atendimento passam a ser contados por atendimento (até "Conversa encerrada"),
-- "Resolvidas pelo bot" = encerradas sem ninguém da equipe responder, e "Atendidas por pessoa" = a equipe respondeu.
-- Não apaga nem altera dados: só troca a função que faz a conta.
create or replace function overview_stats(
  p_account_id uuid,
  p_date_from date default null,
  p_date_to date default null,
  p_department_id uuid default null,
  p_agent_id uuid default null,
  p_channel_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_from timestamptz := coalesce(p_date_from::timestamptz, '1970-01-01'::timestamptz);
  v_to timestamptz := coalesce(p_date_to::timestamptz + interval '1 day', now() + interval '1 day');
  v_result jsonb;
begin
  with scoped_conversations as (
    select c.*
    from conversations c
    where c.account_id = p_account_id
      and c.created_at >= v_from
      and c.created_at < v_to
      and (p_department_id is null or c.department_id = p_department_id)
      and (p_agent_id is null or c.assigned_agent_id = p_agent_id)
      and (p_channel_id is null or c.channel_id = p_channel_id)
  ),
  scoped_messages as (
    select m.*
    from messages m
    join scoped_conversations c on c.id = m.conversation_id
  ),
  totals as (
    select
      (select count(*) from scoped_conversations) as conversations,
      (select count(*) from scoped_messages) as messages
  ),
  by_platform as (
    select jsonb_object_agg(platform, cnt) as obj
    from (
      select platform, count(*) as cnt
      from scoped_conversations
      group by platform
    ) t
  ),
  bot_handled as (
    select count(distinct conversation_id) as cnt
    from scoped_messages
    where author = 'bot'
  ),
  human_handled as (
    select distinct conversation_id from scoped_messages where author = 'operator'
  ),
  escalated as (
    select count(*) as cnt from human_handled
  ),
  bot_resolved as (
    select count(*) as cnt
    from scoped_conversations c
    where c.status = 'resolved'
      and exists (select 1 from scoped_messages m where m.conversation_id = c.id and m.author = 'bot')
      and not exists (select 1 from human_handled h where h.conversation_id = c.id)
  ),
  resolved as (
    select count(*) as cnt
    from scoped_conversations
    where status = 'resolved'
  ),
  csat as (
    select avg(cr.rating) as average, count(*) as cnt
    from csat_responses cr
    join scoped_conversations c on c.id = cr.conversation_id
  ),
  -- Um atendimento vai da 1ª mensagem até o "Conversa encerrada". A mesma conversa pode ter vários.
  marks as (
    select conversation_id, "timestamp" as ts, direction, author, text,
      (author = 'system' and extra->>'kind' = 'closed') as is_close
    from scoped_messages
    where author <> 'system' or extra->>'kind' = 'closed'
  ),
  sessions as (
    select *, coalesce(sum(is_close::int) over (
      partition by conversation_id order by ts rows between unbounded preceding and 1 preceding), 0) as n
    from marks
  ),
  starts as (
    -- nota da pesquisa (1 a 5) enviada depois de encerrar não abre atendimento novo
    select conversation_id, n, min(ts) as ts
    from sessions
    where direction = 'in' and not (n > 0 and coalesce(text, '') ~ '^\s*[1-5]\s*$')
    group by conversation_id, n
  ),
  replies as (
    select st.conversation_id, st.n, st.ts as started,
      min(s.ts) filter (where s.author = 'bot') as bot_at,
      min(s.ts) filter (where s.author = 'operator') as human_at,
      min(s.ts) filter (where s.is_close) as closed_at
    from starts st
    join sessions s on s.conversation_id = st.conversation_id and s.n = st.n and s.ts > st.ts
    group by st.conversation_id, st.n, st.ts
  ),
  tmr_bot as (
    select avg(extract(epoch from (bot_at - started)) / 60) as avg_minutes, count(*) as cnt
    from replies where bot_at is not null
  ),
  tmr_human as (
    select avg(extract(epoch from (human_at - started)) / 60) as avg_minutes, count(*) as cnt
    from replies where human_at is not null
  ),
  tma as (
    select avg(extract(epoch from (closed_at - started)) / 60) as avg_minutes, count(*) as cnt
    from replies where closed_at is not null
  ),
  messages_by_day as (
    select jsonb_agg(jsonb_build_object('date', d::date, 'count', coalesce(cnt, 0)) order by d)
    as arr
    from generate_series((now() - interval '6 days')::date, now()::date, interval '1 day') d
    left join (
      select date_trunc('day', "timestamp")::date as day, count(*) as cnt
      from scoped_messages
      group by 1
    ) m on m.day = d::date
  ),
  by_agent as (
    select jsonb_agg(jsonb_build_object('name', label, 'count', cnt) order by cnt desc)
    as arr
    from (
      select coalesce(p.name, 'Sem atendente') as label, count(*) as cnt
      from scoped_conversations c
      left join profiles p on p.id = c.assigned_agent_id
      group by 1
      order by count(*) desc
      limit 8
    ) t
  ),
  by_department as (
    select jsonb_agg(jsonb_build_object('name', label, 'count', cnt) order by cnt desc)
    as arr
    from (
      select coalesce(d.name, 'Sem setor') as label, count(*) as cnt
      from scoped_conversations c
      left join departments d on d.id = c.department_id
      group by 1
      order by count(*) desc
      limit 8
    ) t
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'conversations', (select conversations from totals),
      'messages', (select messages from totals)
    ),
    'byPlatform', coalesce((select obj from by_platform), '{}'::jsonb),
    'funnel', jsonb_build_array(
      jsonb_build_object('key', 'received', 'label', 'Conversas iniciadas', 'value', (select conversations from totals)),
      jsonb_build_object('key', 'bot', 'label', 'Respondidas pelo bot', 'value', (select cnt from bot_handled)),
      jsonb_build_object('key', 'escalated', 'label', 'Atendidas por pessoa', 'value', (select cnt from escalated)),
      jsonb_build_object('key', 'resolved', 'label', 'Resolvidas', 'value', (select cnt from resolved))
    ),
    'botResolved', (select cnt from bot_resolved),
    'csat', jsonb_build_object('average', (select average from csat), 'count', (select cnt from csat)),
    'stageTable', jsonb_build_array(
      jsonb_build_object('stage', 'Bot (1ª resposta)', 'avgMinutes', (select avg_minutes from tmr_bot), 'count', (select cnt from tmr_bot)),
      jsonb_build_object('stage', 'Atendente (1ª resposta)', 'avgMinutes', (select avg_minutes from tmr_human), 'count', (select cnt from tmr_human))
    ),
    'tma', jsonb_build_object('avgMinutes', (select avg_minutes from tma), 'count', (select cnt from tma)),
    'messagesByDay', coalesce((select arr from messages_by_day), '[]'::jsonb),
    'rankingByAgent', coalesce((select arr from by_agent), '[]'::jsonb),
    'rankingByDepartment', coalesce((select arr from by_department), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;
