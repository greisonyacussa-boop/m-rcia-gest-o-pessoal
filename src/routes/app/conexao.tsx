import { createFileRoute } from "@tanstack/react-router";
import { TelegramConnectionCard } from "@/components/finance/telegram-connection-card";
import { brandedRouteHead } from "@/config/brand";

export const Route = createFileRoute("/app/conexao")({
  head: brandedRouteHead("Telegram"),
  component: ConexaoPage,
});

function ConexaoPage() {
  const ctx = Route.useRouteContext();
  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-10">
      <header className="rounded-[28px] border border-violet-200 bg-gradient-to-br from-white via-violet-50 to-fuchsia-50 p-6 text-foreground shadow-[var(--shadow-card)] dark:border-violet-500/30 dark:from-[#251b36] dark:via-[#1c1529] dark:to-[#2b1045] sm:p-8">
        <h1 className="font-display text-3xl font-black tracking-[-.04em] sm:text-4xl">
          Telegram e aplicativo
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
          Use a assistente pelo aplicativo ou pelo Telegram para consultar e organizar suas finanças.
        </p>
      </header>
      <TelegramConnectionCard companyId={ctx.company?.id} />
    </div>
  );
}
