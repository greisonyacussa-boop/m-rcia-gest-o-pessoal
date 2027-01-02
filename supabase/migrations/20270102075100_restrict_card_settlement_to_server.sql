-- Card settlement is authorized by the authenticated server function, then executed with service_role.
-- Direct client RPC execution bypasses company authorization and must not be permitted.
REVOKE EXECUTE ON FUNCTION public.pay_finance_card_amount(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mark_pending_finance_card_charges_paid(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pay_finance_card_amount(uuid, uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_pending_finance_card_charges_paid(uuid, uuid) TO service_role;
