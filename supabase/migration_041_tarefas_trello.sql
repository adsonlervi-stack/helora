-- Tarefas estilo Trello: vários responsáveis, recorrência, capa e arquivo.
alter table public.tasks add column if not exists extra jsonb not null default '{}'::jsonb;
