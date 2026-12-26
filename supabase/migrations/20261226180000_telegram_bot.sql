-- Bot de Telegram da MárcIA (v1, 2026-12-26)
-- Vínculo chat do Telegram <-> usuário/empresa por código de uso único
-- gerado no painel logado. O código nunca é guardado em texto puro: só o
-- hash SHA-256. Token do bot e secret do webhook ficam só nas variáveis
-- do servidor (Vercel), nunca no banco nem no código.
--
-- Matriz de permissões: anon e authenticated não têm acesso direto a
-- nenhuma das duas tabelas (RLS ligada, sem policies). Quem lê/escreve é
-- só o servidor com service_role (webhook e server functions do painel),
-- que confere vínculo, validade e plano antes de qualquer lançamento.

CREATE TABLE IF NOT EXISTS public.fin_telegram_pairing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fin_telegram_pairing_company_user_key UNIQUE (company_id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS fin_telegram_pairing_code_hash_idx
  ON public.fin_telegram_pairing (code_hash);

CREATE TABLE IF NOT EXISTS public.fin_telegram_identity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  chat_id bigint NOT NULL,
  username text,
  display_name text,
  active boolean NOT NULL DEFAULT true,
  verified_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fin_telegram_identity_company_user_key UNIQUE (company_id, user_id),
  CONSTRAINT fin_telegram_identity_chat_key UNIQUE (chat_id)
);

ALTER TABLE public.fin_telegram_pairing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fin_telegram_identity ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.fin_telegram_pairing FROM anon, authenticated;
REVOKE ALL ON public.fin_telegram_identity FROM anon, authenticated;
GRANT ALL ON public.fin_telegram_pairing TO service_role;
GRANT ALL ON public.fin_telegram_identity TO service_role;
