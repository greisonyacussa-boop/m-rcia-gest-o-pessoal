-- Cloudflare Workers AI (principal gratuito) + Groq (reserva gratuita) no
-- Master. Preserva provedor, modelo e chaves atuais: nada é ativado aqui.
-- O proprietário cola Account ID/token e chave do Groq no Master depois.
-- Rerun-safe: pode rodar mais de uma vez sem erro nem troca de configuração.
-- Sem tabela nova: grants/RLS existentes (deny-all + service role) ficam.

do $$
declare
  constraint_row record;
begin
  if to_regclass('public.ai_provider_config') is not null then
    for constraint_row in
      select conname
      from pg_constraint
      where conrelid = 'public.ai_provider_config'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ~* '\mmode\M'
        and (
          pg_get_constraintdef(oid) ilike '%openrouter%'
          or pg_get_constraintdef(oid) ilike '%cloudflare%'
          or pg_get_constraintdef(oid) ilike '%groq%'
        )
    loop
      execute format(
        'alter table public.ai_provider_config drop constraint %I',
        constraint_row.conname
      );
    end loop;

    alter table public.ai_provider_config
      add constraint ai_provider_config_mode_check
      check (mode in ('cloudflare', 'groq', 'openrouter', 'openai', 'anthropic'));
  else
    raise notice 'ai_provider_config não existe; parte da migration ignorada';
  end if;

  -- Se as tabelas de segredo tiverem check de provider, amplia a lista.
  if to_regclass('public.platform_integration_secret') is not null then
    for constraint_row in
      select conname
      from pg_constraint
      where conrelid = 'public.platform_integration_secret'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%ai_openrouter%'
        and pg_get_constraintdef(oid) not ilike '%ai_cloudflare%'
    loop
      execute format(
        'alter table public.platform_integration_secret drop constraint %I',
        constraint_row.conname
      );
      alter table public.platform_integration_secret
        add constraint platform_integration_secret_provider_check
        check (provider in (
          'evolution', 'google', 'stripe', 'whatsapp_meta',
          'ai_cloudflare', 'ai_groq', 'ai_openrouter', 'ai_openai', 'ai_anthropic'
        ));
    end loop;
  end if;

  if to_regclass('public.platform_integration_status') is not null then
    for constraint_row in
      select conname
      from pg_constraint
      where conrelid = 'public.platform_integration_status'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%ai_openrouter%'
        and pg_get_constraintdef(oid) not ilike '%ai_cloudflare%'
    loop
      execute format(
        'alter table public.platform_integration_status drop constraint %I',
        constraint_row.conname
      );
      alter table public.platform_integration_status
        add constraint platform_integration_status_provider_check
        check (provider in (
          'evolution', 'google', 'stripe', 'whatsapp_meta',
          'ai_cloudflare', 'ai_groq', 'ai_openrouter', 'ai_openai', 'ai_anthropic'
        ));
    end loop;
  end if;
end
$$;
