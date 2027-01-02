-- Indexed counterpart key mirrors the existing conservative JS matcher.
-- No separate copy of the user's financial history or external AI is needed.
CREATE OR REPLACE FUNCTION public.finance_counterparty_key(_value text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT btrim(regexp_replace(
    regexp_replace(
      btrim(regexp_replace(regexp_replace(lower(normalize(coalesce(_value, ''), NFD)), '[̀-ͯ]', '', 'g'), '[^a-z0-9]+', ' ', 'g')),
      '^(comprovante (de )?)?(pix|transferencia|pagamento)( (enviado|recebido|realizado|efetuado))? (para|de|a) ', ''
    ), '^(destinatario|favorecido|remetente|estabelecimento|para) ', ''
  ))
$$;

CREATE INDEX IF NOT EXISTS fin_lancamento_counterparty_history_idx
ON public.fin_lancamento (company_id, created_by, tipo, public.finance_counterparty_key(descricao), created_at DESC)
WHERE status <> 'cancelado';

CREATE OR REPLACE FUNCTION public.find_finance_learning_history(_company_id uuid, _user_id uuid, _kind text, _key text)
RETURNS TABLE (id uuid, created_at timestamptz, descricao text, categoria_id uuid, tipo text, forma_pagamento text, status text)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
  SELECT l.id, l.created_at, l.descricao::text, l.categoria_id,
    l.tipo::text, l.forma_pagamento::text, l.status::text
  FROM public.fin_lancamento l
  WHERE l.company_id = _company_id AND l.created_by = _user_id
    AND ((_kind = 'receita' AND l.tipo = 'receita') OR (_kind = 'despesa' AND l.tipo = 'despesa'))
    AND l.status <> 'cancelado' AND char_length(_key) >= 3
    AND public.finance_counterparty_key(l.descricao) = _key
  ORDER BY l.created_at DESC, l.id DESC LIMIT 500
$$;
REVOKE EXECUTE ON FUNCTION public.find_finance_learning_history(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_finance_learning_history(uuid, uuid, text, text) TO service_role;
