export type ScanSuccessKind =
  | "boleto"
  | "boletos"
  | "receipt-matched"
  | "receipt-created";

export function getScanSuccessMessage(
  kind: ScanSuccessKind,
  count?: number
): string {
  if (kind === "boletos") {
    const safeCount = count && count > 1 ? count : 1;
    if (safeCount > 1) {
      return `${safeCount} despesas lançadas a partir dos boletos.`;
    }
    return "Despesa lançada a partir do boleto.";
  }
  if (kind === "boleto") {
    return "Despesa lançada a partir do boleto.";
  }
  if (kind === "receipt-matched") {
    return "Despesa marcada como paga a partir do comprovante.";
  }
  return "Despesa lançada como paga a partir do comprovante.";
}
