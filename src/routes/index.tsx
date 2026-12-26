import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useEffect, useMemo } from "react";
import { FinanceLanding, type FinancePlan } from "@/components/landing/finance-landing";
import { useBrand } from "@/contexts/brand-context";
import { personalizeAssistantText } from "@/config/brand";
import { CHOOSE_PLAN_MESSAGE } from "@/lib/plan-selection";

export const Route = createFileRoute("/")({
  // ?escolher=plano chega quando alguém tenta se cadastrar sem um plano válido.
  validateSearch: (s: Record<string, unknown>): { escolher?: string } =>
    typeof s.escolher === "string" ? { escolher: s.escolher } : {},
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: LandingRoute,
});

// Oferta única travada pelo dono em 26/12/2026: R$ 19,90/mês no checkout da
// Cakto (total R$ 20,89/mês com a taxa). A landing não lê mais os planos
// antigos (Basic R$ 49 / Pro R$ 69) da tabela `plan`, para a página nunca
// anunciar um preço diferente do checkout.
const SINGLE_PLAN: FinancePlan[] = [
  {
    slug: "marcia",
    name: "MárcIA completa",
    price: "19,90",
    description:
      "Plano único, sem pegadinha: tudo da MárcIA por R$ 19,90/mês. No checkout, o total é R$ 20,89/mês com a taxa de serviço.",
    features: [
      "Conversa com a IA dentro do painel: texto, voz e foto de comprovante",
      "Confirmação antes de salvar — ela pergunta a categoria quando não tem certeza",
      "Dashboard com saldo, entradas, saídas e categorias",
      "Contas a pagar, calendário e lembretes de vencimento",
      "Contas, cartões, metas e recorrências",
      "Aplicativo instalável no celular e no computador",
      "Garantia de 7 dias",
    ],
    featured: true,
  },
];

function LandingRoute() {
  const branding = useBrand();
  const { escolher } = Route.useSearch();
  const navigate = useNavigate();

  useEffect(() => {
    if (escolher !== "plano") return;
    toast.message(CHOOSE_PLAN_MESSAGE, { id: "choose-plan" });
    void navigate({ to: "/", hash: "planos", search: {}, replace: true });
  }, [escolher, navigate]);
  const brandedPlans = useMemo(
    () =>
      SINGLE_PLAN.map((plan) => ({
        ...plan,
        features: plan.features.map((feature) =>
          personalizeAssistantText(feature, branding.assistantName),
        ),
      })),
    [branding.assistantName],
  );

  return (
    <FinanceLanding
      plans={brandedPlans}
      brandName={branding.name}
      assistantName={branding.assistantName}
      tagline={branding.tagline}
      logoUrl={branding.logoUrl || branding.iconUrl}
      avatarUrl={branding.avatarUrl}
      legalName={branding.legalName}
      legalDocument={branding.legalDocument}
      contactEmail={branding.contactEmail}
      contactAddress={branding.contactAddress}
      loginHref="/entrar?modo=login"
      signupHref="/entrar?modo=signup"
    />
  );
}
