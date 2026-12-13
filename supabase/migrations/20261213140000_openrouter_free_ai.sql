-- Troca a IA padrão da MárcIA para o Muse Ember 1.1 gratuito no OpenRouter.
-- Não aplicar automaticamente: o proprietário cola a chave gratuita no Master
-- depois desta migration. Nenhum fallback pago é configurado.

do $$
declare
  constraint_row record;
begin
  if to_regclass('public.ai_provider_config') is null then
    raise notice 'ai_provider_config não existe; migration de IA ignorada';
    return;
  end if;

  -- Remove qualquer check antigo que restrinja mode, sem assumir o nome.
  for constraint_row in
    select conname
    from pg_constraint
    where conrelid = 'public.ai_provider_config'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ~* '\mmode\M'
      and (
        pg_get_constraintdef(oid) ilike '%lovable%'
        or pg_get_constraintdef(oid) ilike '%openrouter%'
        or pg_get_constraintdef(oid) ilike '%openai%'
        or pg_get_constraintdef(oid) ilike '%anthropic%'
        or pg_get_constraintdef(oid) ilike '%meta%'
      )
  loop
    execute format(
      'alter table public.ai_provider_config drop constraint %I',
      constraint_row.conname
    );
  end loop;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.ai_provider_config'::regclass
      and conname = 'ai_provider_config_mode_check'
  ) then
    alter table public.ai_provider_config
      add constraint ai_provider_config_mode_check
      check (mode in ('openrouter', 'openai', 'anthropic'));
  end if;
end
$$;

alter table public.ai_provider_config
  alter column mode set default 'openrouter';

update public.ai_provider_config
set
  mode = 'openrouter',
  model = 'meta/muse-ember-1.1:free',
  test_ok = false,
  tested_at = null,
  last_error = 'Cole a chave gratuita do OpenRouter em Master → IA e créditos para ativar o Muse Ember.'
where mode in ('lovable', 'meta')
   or (mode = 'openrouter' and coalesce(model, '') <> 'meta/muse-ember-1.1:free');
