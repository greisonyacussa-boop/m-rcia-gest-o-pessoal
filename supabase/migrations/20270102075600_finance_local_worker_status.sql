-- Private health signal only: no messages, phone numbers, credentials or payment data.
CREATE TABLE IF NOT EXISTS public.fin_local_worker_status (
  company_id uuid PRIMARY KEY REFERENCES public.company(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.fin_local_worker_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fin_local_worker_status FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.fin_local_worker_status TO service_role;
