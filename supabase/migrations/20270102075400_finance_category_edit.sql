-- Editing a category retains its ID and every reference. No transaction is reclassified.
CREATE OR REPLACE FUNCTION public.edit_finance_category(
  _company_id uuid, _category_id uuid, _name text, _color text, _parent_id uuid DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  current_row public.fin_categoria%ROWTYPE;
  parent_row public.fin_categoria%ROWTYPE;
  new_name text;
  old_name text;
  has_children boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('marcia:category:' || _company_id::text, 0));
  SELECT * INTO current_row FROM public.fin_categoria
    WHERE company_id = _company_id AND id = _category_id AND ativo FOR UPDATE;
  IF NOT FOUND OR current_row.tipo NOT IN ('receita', 'despesa') THEN
    RAISE EXCEPTION 'Categoria ativa não encontrada.';
  END IF;
  _name := regexp_replace(btrim(coalesce(_name, '')), '\s+', ' ', 'g');
  IF _name = '' OR position('›' in _name) > 0 OR _color IS NULL OR _color !~ '^#[0-9A-Fa-f]{6}$' THEN
    RAISE EXCEPTION 'Nome ou cor inválidos.';
  END IF;
  old_name := regexp_replace(btrim(current_row.nome), '\s+', ' ', 'g');
  new_name := _name;
  IF _parent_id IS NOT NULL THEN
    IF _parent_id = _category_id THEN
      RAISE EXCEPTION 'A categoria não pode ser sua própria categoria principal.';
    END IF;
    SELECT * INTO parent_row FROM public.fin_categoria
      WHERE company_id = _company_id AND id = _parent_id AND ativo FOR UPDATE;
    IF NOT FOUND OR parent_row.tipo <> current_row.tipo OR position('›' in parent_row.nome) > 0 THEN
      RAISE EXCEPTION 'Escolha uma categoria principal ativa do mesmo tipo.';
    END IF;
    new_name := regexp_replace(btrim(parent_row.nome), '\s+', ' ', 'g') || ' › ' || _name;
  END IF;
  IF char_length(new_name) > 60 THEN
    RAISE EXCEPTION 'O nome completo deve ter até 60 caracteres.';
  END IF;

  IF new_name IS DISTINCT FROM old_name THEN
    -- Defaults are seeded on every load, so renaming them would recreate duplicates.
    IF current_row.nome IN ('Salário e receitas', 'Renda extra', 'Moradia', 'Alimentação', 'Transporte', 'Saúde', 'Educação', 'Lazer', 'Assinaturas', 'Outros') THEN
      RAISE EXCEPTION 'Esta categoria padrão pode ter a cor alterada, mas o nome deve permanecer.';
    END IF;
    SELECT EXISTS (
      SELECT 1 FROM public.fin_categoria
       WHERE company_id = _company_id AND tipo = current_row.tipo AND id <> _category_id
       AND left(nome, char_length(old_name) + 3) = old_name || ' › '
    ) INTO has_children;
    IF has_children AND _parent_id IS NOT NULL THEN
      RAISE EXCEPTION 'Mova as subcategorias primeiro; são permitidos apenas dois níveis.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.fin_categoria
       WHERE company_id = _company_id AND tipo = current_row.tipo AND id <> _category_id
         AND lower(regexp_replace(btrim(nome), '\s+', ' ', 'g')) = lower(new_name)) THEN
      RAISE EXCEPTION 'Já existe uma categoria com esse nome.';
    END IF;
    IF has_children THEN
      IF EXISTS (SELECT 1 FROM public.fin_categoria child
          WHERE child.company_id = _company_id AND child.tipo = current_row.tipo
            AND left(child.nome, char_length(old_name) + 3) = old_name || ' › '
            AND (char_length(new_name || substring(child.nome from char_length(old_name) + 1)) > 60
              OR EXISTS (SELECT 1 FROM public.fin_categoria other
                WHERE other.company_id = _company_id AND other.tipo = current_row.tipo
                  AND child.id <> other.id
                  AND lower(regexp_replace(btrim(other.nome), '\s+', ' ', 'g')) =
                      lower(new_name || substring(child.nome from char_length(old_name) + 1))))) THEN
        RAISE EXCEPTION 'O novo nome gera uma subcategoria duplicada ou longa demais.';
      END IF;
      UPDATE public.fin_categoria SET nome = new_name || substring(nome from char_length(old_name) + 1)
       WHERE company_id = _company_id AND tipo = current_row.tipo
         AND left(nome, char_length(old_name) + 3) = old_name || ' › ';
    END IF;
  END IF;
  IF new_name = old_name THEN new_name := current_row.nome; END IF;
  UPDATE public.fin_categoria SET nome = new_name, cor = upper(_color)
    WHERE company_id = _company_id AND id = _category_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.edit_finance_category(uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_finance_category(uuid, uuid, text, text, uuid) TO service_role;
