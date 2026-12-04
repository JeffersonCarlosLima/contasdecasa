export type ExpenseSaveKind =
  | "criada"
  | "parcelada"
  | "recorrente"
  | "editada"
  | "excluida";

const VALID_KINDS = new Set<string>([
  "criada",
  "parcelada",
  "recorrente",
  "editada",
  "excluida",
]);

export function parseExpenseSaveKind(value: unknown): ExpenseSaveKind | null {
  return typeof value === "string" && VALID_KINDS.has(value)
    ? (value as ExpenseSaveKind)
    : null;
}

export function getExpenseSaveMessage(
  kind: ExpenseSaveKind,
  installments?: number
): string {
  switch (kind) {
    case "parcelada":
      if (installments && installments > 1) {
        return `${installments} parcelas lançadas.`;
      }
      return "Despesa lançada.";
    case "recorrente":
      return "Despesa recorrente lançada.";
    case "editada":
      return "Despesa atualizada.";
    case "excluida":
      return "Despesa excluída.";
    case "criada":
    default:
      return "Despesa lançada.";
  }
}

export function buildExpenseSavedRedirect(args: {
  month: string;
  isEdit: boolean;
  isInstallment: boolean;
  installmentTotal: number | "";
  isRecurring: boolean;
}): string {
  const { month, isEdit, isInstallment, installmentTotal, isRecurring } = args;
  const params = new URLSearchParams({ mes: month });

  if (isEdit) {
    params.set("salva", "editada");
  } else if (isInstallment && typeof installmentTotal === "number" && installmentTotal > 1) {
    params.set("salva", "parcelada");
    params.set("parcelas", String(installmentTotal));
  } else if (isRecurring) {
    params.set("salva", "recorrente");
  } else {
    params.set("salva", "criada");
  }

  return `/despesas?${params.toString()}`;
}
