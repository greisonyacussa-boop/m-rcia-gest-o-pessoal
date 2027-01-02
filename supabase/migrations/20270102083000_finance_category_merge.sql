-- Tenant-scoped, transactional consolidation. Source is archived, not deleted.
-- The preview is rechecked under locks; conflicting budgets and child categories are not silently merged.
CREATE TABLE IF NOT EXISTS public.fin_category_merge_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
  source_id uuid NOT NULL,
  target_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  preview jsonb NOT NULL,
  moved_ids jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.fin_category_merge_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fin_category_merge_history FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.fin_category_merge_history TO service_role;

CREATE OR REPLACE FUNCTION public.preview_finance_category_merge(_company_id uuid, _source_id uuid, _target_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  src public.fin_categoria%ROWTYPE;
  dst public.fin_categoria%ROWTYPE;
  child_count bigint;
  conflict_count bigint;
BEGIN
  IF _source_id = _target_id THEN RAISE EXCEPTION 'Escolha categorias diferentes.'; END IF;
  SELECT * INTO src FROM public.fin_categoria WHERE company_id = _company_id AND id = _source_id AND ativo;
  IF NOT FOUND THEN RAISE EXCEPTION 'Categoria de origem não está ativa.'; END IF;
  SELECT * INTO dst FROM public.fin_categoria WHERE company_id = _company_id AND id = _target_id AND ativo;
  IF NOT FOUND THEN RAISE EXCEPTION 'Categoria de destino não está ativa.'; END IF;
  IF src.tipo <> dst.tipo THEN RAISE EXCEPTION 'Só é possível unir categorias do mesmo tipo.'; END IF;

  SELECT count(*) INTO child_count FROM public.fin_categoria
    WHERE company_id = _company_id AND tipo = src.tipo AND ativo
      AND left(nome, char_length(regexp_replace(btrim(src.nome), '[[:space:]]+', ' ', 'g')) + 3) = regexp_replace(btrim(src.nome), '[[:space:]]+', ' ', 'g') || ' › ';
  SELECT count(*) INTO conflict_count FROM public.fin_orcamento a
    JOIN public.fin_orcamento b ON b.company_id = a.company_id AND b.competencia = a.competencia
    WHERE a.company_id = _company_id AND a.categoria_id = _source_id AND b.categoria_id = _target_id;

  RETURN jsonb_build_object(
    'sourceId', src.id, 'sourceName', src.nome, 'targetId', dst.id, 'targetName', dst.nome,
    'transactions', (SELECT count(*) FROM public.fin_lancamento WHERE company_id = _company_id AND categoria_id = _source_id),
    'recurrences', (SELECT count(*) FROM public.fin_recorrencia WHERE company_id = _company_id AND categoria_id = _source_id),
    'budgets', (SELECT count(*) FROM public.fin_orcamento WHERE company_id = _company_id AND categoria_id = _source_id),
    'activeChildren', child_count, 'budgetConflicts', conflict_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.merge_finance_categories(
  _company_id uuid, _source_id uuid, _target_id uuid, _actor_id uuid, _expected jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  actual jsonb;
  tx_ids jsonb;
  rec_ids jsonb;
  budget_ids jsonb;
  history_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('marcia:category:' || _company_id::text, 0));
  -- Same lock order for all merge attempts. The reference guard below prevents
  -- a concurrent new entry from silently using the just-archived source.
  PERFORM 1 FROM public.fin_categoria WHERE company_id = _company_id
    AND id IN (_source_id, _target_id) ORDER BY id FOR UPDATE;
  actual := public.preview_finance_category_merge(_company_id, _source_id, _target_id);
  IF actual IS DISTINCT FROM _expected THEN RAISE EXCEPTION 'A prévia mudou. Confira novamente antes de confirmar.'; END IF;
  IF (actual->>'activeChildren')::bigint <> 0 THEN RAISE EXCEPTION 'Mova as subcategorias ativas antes de unir a categoria principal.'; END IF;
  IF (actual->>'budgetConflicts')::bigint <> 0 THEN RAISE EXCEPTION 'Existem orçamentos no mesmo mês. Ajuste-os primeiro; nenhum limite será somado automaticamente.'; END IF;

  WITH moved AS (
    UPDATE public.fin_lancamento SET categoria_id = _target_id
    WHERE company_id = _company_id AND categoria_id = _source_id RETURNING id
  ) SELECT coalesce(jsonb_agg(id ORDER BY id), '[]'::jsonb) INTO tx_ids FROM moved;
  WITH moved AS (
    UPDATE public.fin_recorrencia SET categoria_id = _target_id
    WHERE company_id = _company_id AND categoria_id = _source_id RETURNING id
  ) SELECT coalesce(jsonb_agg(id ORDER BY id), '[]'::jsonb) INTO rec_ids FROM moved;
  WITH moved AS (
    UPDATE public.fin_orcamento SET categoria_id = _target_id
    WHERE company_id = _company_id AND categoria_id = _source_id RETURNING id
  ) SELECT coalesce(jsonb_agg(id ORDER BY id), '[]'::jsonb) INTO budget_ids FROM moved;

  -- Counts can change if another transaction was already modifying a reference.
  -- Throwing rolls back the entire merge, not just part of it.
  IF jsonb_array_length(tx_ids) <> (actual->>'transactions')::bigint
    OR jsonb_array_length(rec_ids) <> (actual->>'recurrences')::bigint
    OR jsonb_array_length(budget_ids) <> (actual->>'budgets')::bigint THEN
    RAISE EXCEPTION 'Os registros mudaram durante a fusão. Confira a prévia novamente.';
  END IF;
  UPDATE public.fin_categoria SET ativo = false WHERE company_id = _company_id AND id = _source_id;
  INSERT INTO public.fin_category_merge_history(company_id,source_id,target_id,actor_id,preview,moved_ids)
    VALUES (_company_id,_source_id,_target_id,_actor_id,actual,
      jsonb_build_object('transactions',tx_ids,'recurrences',rec_ids,'budgets',budget_ids)) RETURNING id INTO history_id;
  RETURN actual || jsonb_build_object('historyId',history_id);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.preview_finance_category_merge(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.merge_finance_categories(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.preview_finance_category_merge(uuid,uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.merge_finance_categories(uuid,uuid,uuid,uuid,jsonb) TO service_role;

-- A category-only ledger update does not fire the balance trigger. Reject
-- new assignments to archived categories while still allowing edits to old
-- entries that keep their previous category.
CREATE OR REPLACE FUNCTION public.guard_active_finance_category_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE active_category boolean;
BEGIN
  IF NEW.categoria_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.categoria_id IS NOT DISTINCT FROM OLD.categoria_id AND NEW.company_id IS NOT DISTINCT FROM OLD.company_id THEN RETURN NEW; END IF;
  END IF;
  SELECT ativo INTO active_category FROM public.fin_categoria
    WHERE company_id = NEW.company_id AND id = NEW.categoria_id FOR KEY SHARE;
  IF active_category IS DISTINCT FROM true THEN RAISE EXCEPTION 'Categoria inativa ou inválida. Atualize o catálogo e escolha outra categoria.'; END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_active_finance_category_reference() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.guard_active_finance_category_reference() TO service_role;

CREATE TRIGGER guard_active_finance_category_reference BEFORE INSERT OR UPDATE OF categoria_id,company_id
  ON public.fin_lancamento FOR EACH ROW EXECUTE FUNCTION public.guard_active_finance_category_reference();
CREATE TRIGGER guard_active_finance_category_reference BEFORE INSERT OR UPDATE OF categoria_id,company_id
  ON public.fin_recorrencia FOR EACH ROW EXECUTE FUNCTION public.guard_active_finance_category_reference();
CREATE TRIGGER guard_active_finance_category_reference BEFORE INSERT OR UPDATE OF categoria_id,company_id
  ON public.fin_orcamento FOR EACH ROW EXECUTE FUNCTION public.guard_active_finance_category_reference();

-- Serialize creation of a child with root consolidation (both use the tenant lock).
CREATE OR REPLACE FUNCTION public.guard_finance_child_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.ativo AND position(' › ' in NEW.nome) > 0 THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('marcia:category:' || NEW.company_id::text, 0));
    PERFORM 1 FROM public.fin_categoria
      WHERE company_id = NEW.company_id AND tipo = NEW.tipo AND ativo
        AND regexp_replace(btrim(nome), '[[:space:]]+', ' ', 'g') = split_part(NEW.nome, ' › ', 1)
        AND position(' › ' in nome) = 0;
    IF NOT FOUND THEN RAISE EXCEPTION 'Categoria principal inativa ou inválida.'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_finance_child_insert() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.guard_finance_child_insert() TO service_role;
CREATE TRIGGER guard_finance_child_insert BEFORE INSERT ON public.fin_categoria
  FOR EACH ROW EXECUTE FUNCTION public.guard_finance_child_insert();
