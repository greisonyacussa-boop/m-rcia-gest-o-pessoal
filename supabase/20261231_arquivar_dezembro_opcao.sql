-- OPÇÃO SEGURA (NÃO EXECUTAR sem confirmação exata do Gleysson)
-- Objetivo: arquivar dezembro/2026 e começar janeiro zerado, vendo dezembro no banco/extrato.
-- PASSO 1 (só leitura): prévia do que seria arquivado/apagado e do que fica.
select tipo, status, forma_pagamento, count(*) as qtd, sum(valor_cents)/100.0 as total_reais
from public.fin_lancamento
where competencia >= date '2026-12-01' and competencia < date '2027-01-01'
group by tipo, status, forma_pagamento order by tipo, status;
select count(*) as futuros_mantidos from public.fin_lancamento where competencia >= date '2027-01-01';
select count(*) as recorrencias_mantidas from public.fin_recorrencia;
select count(*) as categorias_mantidas from public.fin_categoria;
-- PASSO 2 (só após confirmação exata): backup em tabela de arquivo, depois apagar só dezembro.
-- begin;
-- create table if not exists public.fin_lancamento_arquivo_2026_12 as
--   select * from public.fin_lancamento where false;
-- insert into public.fin_lancamento_arquivo_2026_12
--   select * from public.fin_lancamento
--   where competencia >= date '2026-12-01' and competencia < date '2027-01-01';
-- delete from public.fin_lancamento
--   where competencia >= date '2026-12-01' and competencia < date '2027-01-01';
-- commit;
-- Mantidos: lançamentos de jan/2027 em diante (contas futuras/parcelas), fin_recorrencia,
-- fin_categoria, contas, cartões, metas e o arquivo de dezembro acima para consulta/restauração.
-- Atenção: saldo inicial de janeiro precisa ser conferido/ajustado para o saldo real do banco
-- em 01/01/2027, senão janeiro não bate. Cartão em aberto de dezembro some do app se apagado;
-- se ainda houver fatura a pagar, manter essas compras ou registrar a fatura como conta de janeiro.
