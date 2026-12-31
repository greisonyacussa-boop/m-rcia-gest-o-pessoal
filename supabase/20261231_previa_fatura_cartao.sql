-- PRÉVIA (não apaga nada): pagamentos de fatura que duplicavam categoria.
-- Rode primeiro, confira quantidades/valores. Backup: exporte CSV no app
-- e, se for limpar, crie cópia antes (ex.: create table backup_fin_lancamento_20261231 as select * from fin_lancamento;)
select count(*) as qtd, coalesce(sum(valor_cents),0)/100.0 as total_reais
from fin_lancamento
where tipo='despesa' and coalesce(forma_pagamento,'') <> 'cartao'
  and lower(descricao) ~ '(pgto|pagamento|pag).*(fat|fatura)';
select id, competencia, descricao, valor_cents/100.0 as reais, forma_pagamento, metadata
from fin_lancamento
where tipo='despesa' and coalesce(forma_pagamento,'') <> 'cartao'
  and lower(descricao) ~ '(pgto|pagamento|pag).*(fat|fatura)'
order by competencia desc;
-- LIMPEZA só após backup + confirmação dele (marca, não apaga):
-- update fin_lancamento set metadata = coalesce(metadata,'{}'::jsonb) || '{"card_bill_payment":true}'::jsonb
-- where tipo='despesa' and coalesce(forma_pagamento,'') <> 'cartao'
--   and lower(descricao) ~ '(pgto|pagamento|pag).*(fat|fatura)';
