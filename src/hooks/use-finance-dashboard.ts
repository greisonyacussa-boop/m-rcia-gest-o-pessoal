import { useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getFinanceDashboard } from "@/lib/finance-dashboard.functions";

export function useFinanceDashboard(
  companyId?: string | null,
  period?: { from: string; to: string } | null,
  scope?: string,
) {
  const getDashboard = useServerFn(getFinanceDashboard);
  const client = useQueryClient();
  const from = period?.from ?? null;
  const to = period?.to ?? null;
  const query = useQuery({
    queryKey: ["finance-dashboard", scope, companyId, from, to],
    enabled: Boolean(companyId && scope),
    queryFn: () => getDashboard({ data: { companyId: companyId!, from, to } }),
    staleTime: 30_000,
    gcTime: 300_000,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
    retry: false,
  });
  const refresh = useCallback(async () => {
    await client.invalidateQueries({ queryKey: ["finance-dashboard", scope, companyId] });
  }, [client, scope, companyId]);
  useEffect(() => {
    const onUpdate = () => void refresh();
    window.addEventListener("marcia:finance-updated", onUpdate);
    return () => window.removeEventListener("marcia:finance-updated", onUpdate);
  }, [refresh]);
  return {
    data: query.data ?? null,
    loading: query.isFetching,
    error: query.error instanceof Error ? query.error.message : query.error ? "Não foi possível carregar seus dados financeiros." : "",
    refresh,
  };
}
