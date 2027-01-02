/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  cancelFinanceCommand,
  executeFinanceCommand,
  interpretFinanceCommand,
  listFinanceChatHistory,
  updateFinanceCommandCategory,
} from "@/lib/finance-command.functions";
import { createFinanceCategory, listFinanceCategories } from "@/lib/finance-categories.functions";
import {
  newId,
  type ChatAttachment,
  type ChatMessage,
  type ChatPendingTurn,
  type ChatPhase,
  type FinanceChatCategoryOption,
  type MarciaChatController,
} from "@/components/finance/marcia-chat-types";

const CONFIRM_WORDS = /^(sim|confirmar|confirma|pode fazer|pode|execute|executar|ok)$/;
const CANCEL_WORDS = /^(cancelar|cancela|nao|não)$/;
const CHAT_REQUEST_TIMEOUT_MS = 65_000;

function isTimeoutError(error: unknown) {
  if (!(error instanceof Error)) return false;
  return error.name === "AbortError" || error.name === "TimeoutError";
}

/** Chat real com a MárcIA: usa as mesmas funções de servidor do WhatsApp financeiro. */
export function useMarciaFinanceChat(
  companyId: string | null | undefined,
  options: { loadHistory?: boolean; canManageCategories?: boolean } = {},
): MarciaChatController {
  const loadHistory = options.loadHistory ?? true;
  const interpret = useServerFn(interpretFinanceCommand);
  const execute = useServerFn(executeFinanceCommand);
  const cancelCommand = useServerFn(cancelFinanceCommand);
  const readHistory = useServerFn(listFinanceChatHistory);
  const readCategories = useServerFn(listFinanceCategories);
  const updateCategory = useServerFn(updateFinanceCommandCategory);
  const createCategoryFn = useServerFn(createFinanceCategory);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [phase, setPhase] = useState<ChatPhase>("idle");
  const [failedAttachment, setFailedAttachment] = useState<{ companyId: string; text: string; attachment: ChatAttachment } | null>(null);
  const [pending, setPending] = useState<ChatPendingTurn | null>(null);
  const [historyLoading, setHistoryLoading] = useState(loadHistory);
  const [categories, setCategories] = useState<FinanceChatCategoryOption[]>([]);
  const [categoryType, setCategoryType] = useState<"receita" | "despesa">("despesa");
  const commandIdRef = useRef<string | null>(null);
  const busyRef = useRef(false);

  // O seletor do cartão de confirmação precisa das categorias mesmo quando o
  // pedido veio do histórico; carrega uma vez por empresa.
  useEffect(() => {
    if (!companyId) return;
    let alive = true;
    readCategories({ data: { companyId } })
      .then((rows) => {
        if (alive) setCategories(rows);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [companyId, readCategories]);

  useEffect(() => {
    if (!companyId || !loadHistory) {
      setHistoryLoading(false);
      return;
    }
    let alive = true;
    setHistoryLoading(true);
    readHistory({ data: { companyId } })
      .then((rows) => {
        if (!alive) return;
        setMessages((current) =>
          current.length ? current : rows.map((row) => ({ ...row, kind: "answer" as const })),
        );
      })
      .catch(() => undefined)
      .finally(() => alive && setHistoryLoading(false));
    return () => {
      alive = false;
    };
  }, [companyId, loadHistory, readHistory]);

  const append = useCallback((item: Omit<ChatMessage, "id">) => {
    const id = newId();
    setMessages((current) => [...current, { ...item, id, at: new Date().toISOString() }]);
    return id;
  }, []);

  const confirm = useCallback(async () => {
    const commandId = commandIdRef.current;
    if (!companyId || !commandId || busyRef.current) return;
    busyRef.current = true;
    setPhase("executing");
    try {
      const result: any = await execute({ data: { companyId, commandId } });
      append({
        role: "assistant",
        text: result?.message || "Pronto. Registrei para você.",
        kind: "success",
      });
      commandIdRef.current = null;
      setPending(null);
      window.dispatchEvent(new CustomEvent("marcia:finance-updated"));
    } catch (error: any) {
      const text = error?.message || "Não consegui registrar agora.";
      append({ role: "assistant", text, kind: "error" });
      toast.error(text);
    } finally {
      busyRef.current = false;
      setPhase("idle");
    }
  }, [append, companyId, execute]);

  const cancel = useCallback(async () => {
    const commandId = commandIdRef.current;
    if (!companyId || !commandId) return;
    try {
      await cancelCommand({ data: { companyId, commandId } });
    } catch {
      // Encerrar a conversa na tela é seguro mesmo se o pedido já tiver sido fechado.
    }
    commandIdRef.current = null;
    setPending(null);
    append({ role: "assistant", text: "Tudo bem, cancelei esse pedido.", kind: "answer" });
  }, [append, cancelCommand, companyId]);

  /** Troca a categoria do pedido pendente e atualiza o cartão em tela. */
  const pickCategory = useCallback(
    async (categoryId: string) => {
      const commandId = commandIdRef.current;
      if (!companyId || !commandId || busyRef.current) return;
      busyRef.current = true;
      try {
        const result: any = await updateCategory({ data: { companyId, commandId, categoryId } });
        if (result.categories) setCategories(result.categories);
        const categoryName = result.draft?.categoryName as string | undefined;
        setMessages((current) =>
          current.map((message) =>
            message.id === pending?.messageId && message.preview
              ? {
                  ...message,
                  preview: message.preview.map((row) =>
                    row.label === "Categoria" ? { ...row, value: categoryName || row.value } : row,
                  ),
                }
              : message,
          ),
        );
        if (result.mode === "question") {
          const messageId = append({
            role: "assistant",
            text: result.message,
            kind: "question",
          });
          setPending({ messageId, mode: "question", quickReplies: result.quickReplies || [] });
        }
      } catch (error: any) {
        toast.error(error?.message || "Não consegui trocar a categoria.");
        throw error;
      } finally {
        busyRef.current = false;
      }
    },
    [append, companyId, pending?.messageId, updateCategory],
  );

  /** Cria a categoria pelo fluxo validado no servidor e a devolve para uso imediato. */
  const createCategory = useCallback(
    async (input: { name: string; color: string; parentId?: string }): Promise<FinanceChatCategoryOption> => {
      if (!companyId) throw new Error("Empresa não informada.");
      const created = await createCategoryFn({
        data: { companyId, name: input.name, type: categoryType, color: input.color, parentId: input.parentId },
      });
      const option: FinanceChatCategoryOption = {
        id: created.id,
        name: created.name,
        color: created.color,
        type: created.type,
      };
      setCategories((current) =>
        current.some((row) => row.id === option.id) ? current : [...current, option],
      );
      return option;
    },
    [categoryType, companyId, createCategoryFn],
  );

  const send = useCallback(
    async (raw: string, attachment?: ChatAttachment | null) => {
      const text = raw.trim();
      if (!companyId || busyRef.current || (!text && !attachment)) return;
      const lower = text
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
      if (pending?.mode === "confirm" && !attachment && CONFIRM_WORDS.test(lower)) {
        append({ role: "user", text });
        await confirm();
        return;
      }
      if (commandIdRef.current && !attachment && CANCEL_WORDS.test(lower)) {
        append({ role: "user", text });
        await cancel();
        return;
      }
      // Uma foto nova é um novo comprovante; não herda valor/data de outro
      // rascunho que ainda esteja pendente.
      if (attachment) commandIdRef.current = null;
      setFailedAttachment(null);
      const message = text || "Leia este comprovante e prepare o lançamento.";
      append({
        role: "user",
        text: text || "Enviei um comprovante.",
        attachment: attachment
          ? {
              name: attachment.name,
              size: attachment.size,
              kind: attachment.kind,
              previewUrl: attachment.kind === "image" ? attachment.dataUrl : undefined,
            }
          : undefined,
      });
      busyRef.current = true;
      setPending(null);
      setPhase("understanding");
      try {
        const result = await interpret({
          signal: AbortSignal.timeout(CHAT_REQUEST_TIMEOUT_MS),
          data: {
            companyId,
            message,
            commandId: commandIdRef.current,
            imageDataUrl: attachment?.kind === "image" ? attachment.dataUrl : null,
            fileDataUrl: attachment?.kind === "pdf" ? attachment.dataUrl : null,
            fileName: attachment?.kind === "pdf" ? attachment.name : null,
          },
        });
        if (result.categories) setCategories(result.categories);
        if (result.draft?.type)
          setCategoryType(result.draft.type === "receita" ? "receita" : "despesa");
        const messageId = append({
          role: "assistant",
          text: result.message,
          preview: result.preview,
          kind: result.mode,
        });
        if (result.mode === "answer") {
          commandIdRef.current = null;
          setPending(null);
        } else {
          commandIdRef.current = result.commandId;
          setPending({ messageId, mode: result.mode, quickReplies: result.quickReplies || [] });
        }
      } catch (error: any) {
        const textError = isTimeoutError(error)
          ? "A IA demorou para responder. A tentativa foi encerrada; tente novamente em alguns instantes."
          : error?.message || "Não consegui entender agora. Tente novamente.";
        if (attachment?.kind === "image") setFailedAttachment({ companyId, text, attachment });
        append({ role: "assistant", text: textError, kind: "error" });
        toast.error(textError);
      } finally {
        busyRef.current = false;
        setPhase("idle");
      }
    },
    [append, cancel, companyId, confirm, interpret, pending?.mode],
  );

  const setListening = useCallback((listening: boolean) => {
    setPhase((current) => (listening ? "listening" : current === "listening" ? "idle" : current));
  }, []);

  return {
    messages,
    phase,
    pending,
    historyLoading,
    send,
    retryAttachment: failedAttachment && failedAttachment.companyId === companyId
      ? () => send(failedAttachment.text, failedAttachment.attachment)
      : undefined,
    confirm,
    cancel,
    setListening,
    categories,
    categoryType,
    canManageCategories: options.canManageCategories ?? true,
    pickCategory,
    createCategory,
  };
}
