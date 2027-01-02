-- Only new imports receive the v2 key. Existing entries are neither changed nor deleted.
-- Paid splits intentionally share the original's key and are excluded from uniqueness.
CREATE UNIQUE INDEX IF NOT EXISTS fin_lancamento_import_dedupe_v2
ON public.fin_lancamento (company_id, (metadata->>'import_dedupe_v2'))
WHERE metadata->>'import_dedupe_v2' IS NOT NULL
  AND metadata->>'card_partial_of' IS NULL
  AND status <> 'cancelado';

CREATE INDEX IF NOT EXISTS fin_lancamento_import_key_lookup
ON public.fin_lancamento (company_id, (metadata->>'import_key'))
WHERE status <> 'cancelado';

CREATE INDEX IF NOT EXISTS fin_lancamento_learning_history_idx
ON public.fin_lancamento (company_id, created_by, created_at DESC)
WHERE status <> 'cancelado';

CREATE INDEX IF NOT EXISTS fin_lancamento_category_lookup
ON public.fin_lancamento (company_id, categoria_id);
