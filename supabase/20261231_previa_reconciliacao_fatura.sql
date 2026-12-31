-- Prévia de reconciliação conta x cartão (31/12/2026). SOMENTE LEITURA.
-- Não apaga, não altera e não ajusta saldo. Rode no Supabase da MárcIA e
-- confira: pagamentos de fatura no extrato x compras quitadas ao marcar pago.
-- A correção no app já impede a dupla baixa no cálculo; este SQL só mostra
-- os valores para decidir, com backup e confirmação, qualquer limpeza de dados.

select
  'pagamento_fatura_extrato' as tipo,
  count(*) as qtd,
  coalesce(sum(valor_cents), 0) / 100.0 as total_reais,
  min(pago_em) as primeira_data,
  max(pago_em) as ultima_data
from public.fin_lancamento
where tipo = 'despesa'
  and status = 'pago'
  and coalesce(forma_pagamento, '') <> 'cartao'
  and (
    metadata ->> 'card_bill_payment' = 'true'
    or metadata ->> 'kind' = 'card_bill_payment'
    or lower(descricao) ~ '(pgto|pagamento|pag).*(fat|fatura)'
    or lower(descricao) ~ 'fatura\s+(do\s+)?(cartao|cartão|c6|credito|crédito)'
  )
union all
select
  'compras_cartao_quitadas_marcar_pago',
  count(*),
  coalesce(sum(valor_cents), 0) / 100.0,
  min(pago_em),
  max(pago_em)
from public.fin_lancamento
where tipo = 'despesa'
  and status = 'pago'
  and forma_pagamento = 'cartao'
  and metadata ->> 'card_settlement' = 'paid';

-- Detalhe dos pagamentos de fatura (conferir valor/data contra o banco):
select pago_em, descricao, valor_cents / 100.0 as valor_reais, forma_pagamento
from public.fin_lancamento
where tipo = 'despesa'
  and status = 'pago'
  and coalesce(forma_pagamento, '') <> 'cartao'
  and (
    metadata ->> 'card_bill_payment' = 'true'
    or metadata ->> 'kind' = 'card_bill_payment'
    or lower(descricao) ~ '(pgto|pagamento|pag).*(fat|fatura)'
    or lower(descricao) ~ 'fatura\s+(do\s+)?(cartao|cartão|c6|credito|crédito)'
  )
order by pago_em desc
limit 20;

-- Backup antes de qualquer limpeza (rodar só se for mexer nos dados):
-- create table if not exists public.fin_lancamento_backup_20261231 as
--   select * from public.fin_lancamento;
