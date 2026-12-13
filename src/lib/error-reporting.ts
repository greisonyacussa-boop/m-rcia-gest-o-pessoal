type ErrorReportOptions = {
  mechanism?: "manual" | "onerror" | "unhandledrejection" | "react_error_boundary";
  handled?: boolean;
  severity?: "error" | "warning" | "info";
};

/**
 * Registro neutro de erros capturados pelos error boundaries.
 * Sem provedor externo: escreve no console do navegador (visível nos logs do
 * cliente) com rota e contexto, sem enviar dados para terceiros.
 */
export function reportError(
  error: unknown,
  context: Record<string, unknown> = {},
  options: ErrorReportOptions = {},
) {
  if (typeof window === "undefined") return;
  console.error("[MárcIA] erro capturado", {
    source: "react_error_boundary",
    route: window.location.pathname,
    mechanism: options.mechanism ?? "react_error_boundary",
    handled: options.handled ?? false,
    severity: options.severity ?? "error",
    ...context,
    error,
  });
}
