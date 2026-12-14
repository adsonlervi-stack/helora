-- Motivos de fechamento: o atendente escolhe um motivo ao encerrar (obrigatório quando houver motivos ativos)
create table if not exists close_reasons (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts(id) on delete cascade,
  name text not null,
  active boolean not null default true,
  send_csat boolean not null default true,        -- já vem marcado "enviar pesquisa" ao escolher este motivo
  department_ids uuid[] not null default '{}',     -- vazio = todos os setores
  closing_message text,                            -- mensagem enviada ao cliente ao encerrar (opcional)
  created_at timestamptz not null default now()
);
create index if not exists close_reasons_account_idx on close_reasons(account_id);
alter table close_reasons enable row level security;

alter table conversations add column if not exists close_reason_id uuid references close_reasons(id) on delete set null;
alter table conversations add column if not exists close_note text;
alter table accounts add column if not exists require_close_reason boolean not null default true;
