CREATE TABLE IF NOT EXISTS public.marcia_push_test_rate (
  company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  last_attempt_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(company_id,user_id)
);
ALTER TABLE public.marcia_push_test_rate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marcia_push_test_rate FROM PUBLIC,anon,authenticated;
GRANT SELECT, INSERT, UPDATE ON public.marcia_push_test_rate TO service_role;
CREATE OR REPLACE FUNCTION public.claim_finance_push_test(_company_id uuid, _user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE claimed boolean;
BEGIN
  INSERT INTO public.marcia_push_test_rate(company_id,user_id,last_attempt_at)
    VALUES(_company_id,_user_id,now())
    ON CONFLICT(company_id,user_id) DO UPDATE SET last_attempt_at=now()
    WHERE marcia_push_test_rate.last_attempt_at <= now() - interval '1 minute'
    RETURNING true INTO claimed;
  RETURN coalesce(claimed,false);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.claim_finance_push_test(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_finance_push_test(uuid,uuid) TO service_role;
