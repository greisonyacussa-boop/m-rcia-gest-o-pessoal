import { useMemo, useState, type ReactNode } from "react";
import { ClientOnly, Link } from "@tanstack/react-router";
import { CreditCard, Mic, Sparkles } from "lucide-react";
import { useBrand } from "@/contexts/brand-context";
import { Button } from "@/components/ui/button";
import { LoadingBlocks, PageHeader } from "@/components/marcia/page-kit";
import {
  FinanceCategoryDialog,
  type FinanceCategoryItem,
} from "@/components/finance/finance-category-dialog";
import { FinanceCategoryMergeDialog } from "@/components/finance/finance-category-merge-dialog";
import { categoryMergeBlocker } from "@/lib/finance-category-merge";
import { FinanceOverview, money } from "@/components/finance/finance-overview";
import { TransactionsView } from "@/components/finance/transactions-view";
import { PlannerView } from "@/components/finance/planner-view";
import { MarciaChat } from "@/components/finance/marcia-chat";
import { MarciaChatShell } from "@/components/finance/marcia-chat-shell";
import { financeLinks } from "@/components/finance/finance-links";
import { useDemoMarciaChat } from "@/hooks/use-demo-marcia-chat";
import {
  buildDemoPlanner,
  buildDemoSnapshot,
  buildDemoTransactions,
} from "@/lib/finance-demo-data";
import { resolveFinancePeriod, toIsoDate, type FinancePeriod } from "@/lib/finance-period";
import { makeFinanceSubcategoryName, splitFinanceCategoryName, type FinanceCategoryDraft } from "@/lib/finance-category-rules";

const links = financeLinks("demo");

// As telas da demonstração dependem de "hoje" e do fuso do visitante:
// renderizam só no navegador para não divergir do HTML do servidor.
function DemoClient({ children }: { children: ReactNode }) {
  return <ClientOnly fallback={<LoadingBlocks count={6} />}>{children}</ClientOnly>;
}

function DemoCta({
  cardPendingCents = 0,
  onSimulateCardPayment,
}: {
  cardPendingCents?: number;
  onSimulateCardPayment?: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-[color:var(--brand-soft-strong)] bg-[color:var(--brand-soft)] p-3 text-sm sm:flex-row sm:items-center">
      <Sparkles className="size-4 shrink-0 text-[color:var(--brand-text)]" />
      <span className="flex-1 text-xs font-semibold">
        Dados fictícios da Família Aurora. Crie seu acesso para organizar o seu dinheiro de verdade.
      </span>
      <Button asChild size="sm" className="h-8 rounded-lg bg-[color:var(--brand)]">
        <Link to="/" hash="planos">
          Criar meu acesso
        </Link>
      </Button>
      {cardPendingCents > 0 && onSimulateCardPayment && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 rounded-lg"
          onClick={onSimulateCardPayment}
        >
          Simular pagamento do cartão · {money(cardPendingCents)}
        </Button>
      )}
    </div>
  );
}

function useDemoTransactions() {
  return useMemo(() => buildDemoTransactions(), []);
}

export function DemoOverviewPage() {
  return (
    <DemoClient>
      <DemoOverview />
    </DemoClient>
  );
}

function DemoOverview() {
  const branding = useBrand();
  const baseTransactions = useDemoTransactions();
  const [cardPaid, setCardPaid] = useState(false);
  const paidAt = toIsoDate(new Date());
  const transactions = useMemo(
    () =>
      cardPaid
        ? baseTransactions.map((transaction) =>
            transaction.cardSettlement === "pending"
              ? {
                  ...transaction,
                  cardSettlement: "paid" as const,
                  paidAt,
                  account: "Conta principal",
                }
              : transaction,
          )
        : baseTransactions,
    [baseTransactions, cardPaid, paidAt],
  );
  const cardPendingCents = baseTransactions
    .filter((transaction) => transaction.cardSettlement === "pending")
    .reduce((total, transaction) => total + transaction.amountCents, 0);
  const [period, setPeriod] = useState<FinancePeriod>(() => resolveFinancePeriod("this_month"));
  const data = useMemo(() => buildDemoSnapshot(transactions, period), [transactions, period]);
  return (
    <FinanceOverview
      data={data}
      period={period}
      onPeriodChange={setPeriod}
      links={links}
      assistantName={branding.assistantName}
      banner={
        <DemoCta
          cardPendingCents={cardPaid ? 0 : cardPendingCents}
          onSimulateCardPayment={() => setCardPaid(true)}
        />
      }
    />
  );
}

export function DemoMovementsPage() {
  return (
    <DemoClient>
      <DemoMovements />
    </DemoClient>
  );
}

function DemoMovements() {
  const branding = useBrand();
  const baseTransactions = useDemoTransactions();
  const [cardPaid, setCardPaid] = useState(false);
  const paidAt = toIsoDate(new Date());
  const transactions = useMemo(
    () =>
      cardPaid
        ? baseTransactions.map((transaction) =>
            transaction.cardSettlement === "pending"
              ? {
                  ...transaction,
                  cardSettlement: "paid" as const,
                  paidAt,
                  account: "Conta principal",
                }
              : transaction,
          )
        : baseTransactions,
    [baseTransactions, cardPaid, paidAt],
  );
  const cardPendingCents = baseTransactions
    .filter((transaction) => transaction.cardSettlement === "pending")
    .reduce((total, transaction) => total + transaction.amountCents, 0);
  const [period, setPeriod] = useState<FinancePeriod>(() => resolveFinancePeriod("this_month"));
  const [customCategories, setCustomCategories] = useState<FinanceCategoryItem[]>([]);
  const [editedCategories, setEditedCategories] = useState<Record<string, FinanceCategoryItem>>({});
  const [mergedCategories, setMergedCategories] = useState<Record<string, string>>({});
  const categories = useMemo(() => {
    const byName = new Map<string, FinanceCategoryItem>();
    for (const transaction of transactions) {
      if (!transaction.category) continue;
      byName.set(`${transaction.type}:${transaction.category}`, {
        id: `demo-seed-${transaction.type}-${transaction.category}`,
        name: transaction.category,
        color: transaction.categoryColor || "#94A3B8",
        type: transaction.type,
      });
    }
    return [...byName.values(), ...customCategories].map(category => editedCategories[category.id] || category);
  }, [transactions, customCategories, editedCategories]);
  function resolvedCategory(t: (typeof transactions)[number]) {
    let id = `demo-seed-${t.type}-${t.category}`;
    let remaining = categories.length;
    while (mergedCategories[id] && remaining-- > 0) id = mergedCategories[id];
    return categories.find(c => c.id === id);
  }
  const simulatedTransactions = transactions.map(t => {
    const category = resolvedCategory(t);
    return category ? { ...t, category: category.name, categoryId: category.id, categoryColor: category.color } : t;
  });
  const items = simulatedTransactions.filter(t => t.date >= period.from && t.date <= period.to);
  function previewDemoMerge(sourceId: string, targetId: string) {
    const source = categories.find(c => c.id === sourceId && c.active !== false);
    const target = categories.find(c => c.id === targetId && c.active !== false);
    if (!source || !target || source.type !== target.type || sourceId === targetId) throw new Error("Escolha categorias ativas do mesmo tipo.");
    return {sourceId,targetId,sourceName:source.name,targetName:target.name,
      transactions:simulatedTransactions.filter(t => t.categoryId === sourceId).length,
      recurrences:0,budgets:0,budgetConflicts:0,activeChildren:categories.filter(c => c.active !== false && c.type === source.type && splitFinanceCategoryName(c.name).child && splitFinanceCategoryName(c.name).parent === source.name).length};
  }
  async function saveDemoCategory(draft: FinanceCategoryDraft): Promise<FinanceCategoryItem> {
    const parent = categories.find(category => category.id === draft.parentId);
    const name = parent ? makeFinanceSubcategoryName(parent.name, draft.name) : draft.name;
    const normalizedName = name.toLocaleLowerCase("pt-BR");
    if (
      categories.some(
        (category) =>
          category.name.toLocaleLowerCase("pt-BR") === normalizedName &&
          (category.type === draft.type || category.type === "ambos"),
      )
    ) {
      throw new Error("Já existe uma categoria com esse nome nesta demonstração.");
    }
    const created = { ...draft, name, id: `demo-category-${draft.type}-${Date.now()}` };
    setCustomCategories((current) => [...current, created]);
    return created;
  }
  async function editDemoCategory(categoryId: string, draft: FinanceCategoryDraft) {
    const category = categories.find(item => item.id === categoryId);
    if (!category) throw new Error("Categoria não encontrada.");
    const parent = categories.find(item => item.id === draft.parentId);
    const name = parent ? makeFinanceSubcategoryName(parent.name, draft.name) : draft.name;
    if (category.id.startsWith("demo-seed-") && category.name !== name)
      throw new Error("Na demonstração, edite o nome das categorias que você criou.");
    const children = categories.filter(item => item.type === category.type && splitFinanceCategoryName(item.name).parent === category.name && splitFinanceCategoryName(item.name).child);
    if (children.length && parent) throw new Error("Mova as subcategorias primeiro.");
    const next = [{...category, name, color: draft.color}, ...children.map(child => ({
      ...child, name: makeFinanceSubcategoryName(name, splitFinanceCategoryName(child.name).child!),
    }))];
    if (next.some(item => categories.some(other => other.id !== item.id && other.type === item.type && other.name.toLowerCase() === item.name.toLowerCase())))
      throw new Error("Já existe uma categoria com esse nome.");
    setEditedCategories(current => ({...current, ...Object.fromEntries(next.map(item => [item.id, item]))}));
  }
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Seu extrato"
        title="Movimentações"
        description="Tudo que entrou pelo chat, WhatsApp, foto ou registro manual, com todos os detalhes."
        action={
          <div className="flex flex-wrap gap-2">
            <FinanceCategoryDialog categories={categories} onSave={saveDemoCategory} onEdit={editDemoCategory} />
            <FinanceCategoryMergeDialog categories={categories} onPreview={async (sourceId,targetId) => previewDemoMerge(sourceId,targetId)}
              onMerge={async preview => {
                const current = previewDemoMerge(preview.sourceId,preview.targetId);
                if (categoryMergeBlocker(current) || JSON.stringify(current) !== JSON.stringify(preview)) throw new Error("Confira a prévia novamente.");
                const source = categories.find(c => c.id === preview.sourceId)!;
                setEditedCategories(prev => ({...prev,[source.id]:{...source,active:false}}));
                setMergedCategories(prev => ({...prev,[source.id]:preview.targetId}));
              }} />
            {cardPendingCents > 0 && !cardPaid && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-xl"
                onClick={() => setCardPaid(true)}
              >
                <CreditCard /> Simular pagamento · {money(cardPendingCents)}
              </Button>
            )}
            <Button asChild size="sm" variant="outline" className="rounded-xl">
              <Link to={links.chat}>
                <Mic /> Registrar falando com {branding.assistantName}
              </Link>
            </Button>
          </div>
        }
      />
      <TransactionsView items={items} period={period} onPeriodChange={setPeriod} />
    </div>
  );
}

export function DemoPlannerPage() {
  return (
    <DemoClient>
      <DemoPlanner />
    </DemoClient>
  );
}

function DemoPlanner() {
  const branding = useBrand();
  const transactions = useDemoTransactions();
  const [month, setMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const items = useMemo(() => {
    const first = toIsoDate(new Date(month.getFullYear(), month.getMonth(), -7));
    const last = toIsoDate(new Date(month.getFullYear(), month.getMonth() + 1, 7));
    return buildDemoPlanner(transactions, first, last);
  }, [transactions, month]);
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="O que já aconteceu e o que vem pela frente"
        title="Planejamento e calendário"
        description="Clique em um dia para ver o resumo, a linha do tempo e adicionar lembretes ou contas."
        action={
          <Button asChild size="sm" className="rounded-xl bg-[color:var(--brand)]">
            <Link to={links.chat}>
              <Mic /> Planejar com {branding.assistantName}
            </Link>
          </Button>
        }
      />
      <PlannerView
        items={items}
        month={month}
        onMonthChange={setMonth}
        renderDayComposer={(date) => <DemoDayComposer key={date} date={date} />}
      />
    </div>
  );
}

function DemoDayComposer({ date }: { date: string }) {
  const branding = useBrand();
  const label = new Date(`${date}T12:00:00`).toLocaleDateString("pt-BR");
  const controller = useDemoMarciaChat({ seed: false, dateLabel: label });
  return (
    <MarciaChat
      controller={controller}
      assistantName={branding.assistantName}
      variant="compact"
      placeholder={`Ex.: conta de luz de 180 para ${label}`}
      composeText={(text) => `${text} (data: ${label})`}
    />
  );
}

export function DemoChatPage() {
  return (
    <DemoClient>
      <DemoChat />
    </DemoClient>
  );
}

function DemoChat() {
  const branding = useBrand();
  const controller = useDemoMarciaChat();
  return (
    <MarciaChatShell
      assistantName={branding.assistantName}
      subtitle="Demonstração · respostas simuladas"
    >
      <MarciaChat
        controller={controller}
        assistantName={branding.assistantName}
        suggestions={[
          "Gastei R$ 84,90 no mercado pelo Pix",
          "Recebi R$ 850 do projeto",
          "Conta de água de R$ 96 vence dia 25",
          "Quanto eu gastei este mês?",
        ]}
      />
    </MarciaChatShell>
  );
}
