-- Quem mandou a última mensagem da conversa ('in' = cliente, 'out' = empresa).
-- Usado no filtro "Somente não respondidos". Não apaga nem altera nada que já existe.
alter table conversations add column if not exists last_direction text;
