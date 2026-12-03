import {
  formatFamilyHint,
  formatInstallmentCaption,
  filterAvailablePaymentMethods,
  suggestCardDueDateAndMonth,
  validateExpenseForm,
} from "@/app/(app)/despesas/_form/helpers";
import type {
  CategoryOption,
  CurrentMember,
  MemberOption,
  PaymentMethodOption,
} from "@/app/(app)/despesas/_form/types";
import type {
  DuplicateExpenseWarning,
  ScanSuggestion,
} from "@/app/(app)/escanear/actions";
import type { PersonColor } from "@/components/ui/MemberAvatar";
import { todayISO } from "@/lib/dates";
import type { MatchConfidence, ReceiptMatchResult } from "@/lib/ocr/match";
import {
  LOW_CONFIDENCE_THRESHOLD,
  type ComprovanteMethod,
  type ComprovanteScan,
} from "@/lib/ocr/types";

export type {
  CategoryOption,
  CurrentMember,
  MemberOption,
  PaymentMethodOption,
};

export interface ReceiptReviewMemberInput {
  id: string;
  displayName: string;
  color: PersonColor | string;
  participatesInSplit: boolean;
  status: string;
}

export interface ReceiptReviewSuccessResult {
  month: string;
  kind: "receipt-matched" | "receipt-created";
  duplicateWarning?: string;
}

export interface ReceiptReviewProps {
  scan: ComprovanteScan;
  matches: ReceiptMatchResult[];
  suggestion: ScanSuggestion;
  duplicateExpense: DuplicateExpenseWarning | null;
  currentMember: {
    id: string;
    displayName: string;
    role: "dono" | "admin" | "membro";
  };
  defaultSplitRule: string;
  categories: CategoryOption[];
  paymentMethods: Array<{
    id: string;
    name: string;
    type: string;
    archived: boolean;
    closingDay: number | null;
    dueDay: number | null;
  }>;
  members: ReceiptReviewMemberInput[];
  closedMonths: string[];
  initialMonth: string;
  onChangeDocument: () => void;
  onCancel: () => void;
  onSuccess: (result: ReceiptReviewSuccessResult) => void;
}

export interface ReceiptCreateInitialValues {
  description: string;
  amountCents: number | null;
  dueDate: string;
  paidOn: string;
  referenceMonth: string;
  categoryId: string;
  ownerMemberId: string | null;
  paymentMethodId: string | null;
  isPaid: boolean;
  paidByMemberId: string | null;
  notes: string;
}

const VALID_PERSON_COLORS = new Set<PersonColor>([
  "person-a",
  "person-b",
  "person-c",
  "person-d",
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const METHOD_LABELS: Record<ComprovanteMethod, string> = {
  pix: "Pix",
  ted: "TED",
  boleto: "Boleto",
  cartao: "Cartão",
};

const MATCH_CONFIDENCE_LABELS: Record<MatchConfidence, string> = {
  alta: "Correspondência alta",
  media: "Correspondência média",
  baixa: "Correspondência baixa",
};

export function normalizePersonColor(color: string | null | undefined): PersonColor {
  if (color && VALID_PERSON_COLORS.has(color as PersonColor)) {
    return color as PersonColor;
  }
  return "person-a";
}

export function normalizeReceiptMembers(
  members: ReceiptReviewMemberInput[]
): MemberOption[] {
  return members.map((m) => ({
    ...m,
    color: normalizePersonColor(m.color),
  }));
}

export function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/** "2026-11-12" → "12/11/2026" */
export function formatFullDatePtBr(iso: string | null | undefined): string {
  if (!iso || !ISO_DATE_RE.test(iso)) return "Não identificada";
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** "2026-10" → "10/2026" */
export function formatClosedMonthLabel(monthOrDate: string): string {
  const ym = monthOrDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) return monthOrDate;
  return `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
}

export function formatClosedMonthAlert(monthOrDate: string): string {
  return `O mês ${formatClosedMonthLabel(monthOrDate)} está fechado. Reabra o mês ou ajuste a data antes de salvar.`;
}

export function isDateInClosedMonth(
  dateOrMonth: string | null | undefined,
  closedMonths: string[]
): boolean {
  if (!dateOrMonth || closedMonths.length === 0) return false;
  const ym = dateOrMonth.slice(0, 7);
  return closedMonths.some((m) => m.slice(0, 7) === ym);
}

export function formatReceiptMethod(
  method: ComprovanteMethod | null | undefined
): string | null {
  if (!method) return null;
  return METHOD_LABELS[method] ?? null;
}

export function getMatchConfidenceLabel(confidence: MatchConfidence): string {
  return MATCH_CONFIDENCE_LABELS[confidence];
}

export function hasReceiptConfidenceWarning(scan: ComprovanteScan): boolean {
  if (scan.hasPartialFailure) return true;

  if (
    scan.warnings.some(
      (w) =>
        w.code === "BAIXA_CONFIANCA" ||
        w.code === "PAGINA_COM_ERRO" ||
        w.code === "DATA_AUSENTE" ||
        w.code === "BENEFICIARIO_AUSENTE" ||
        w.code === "VALOR_ZERO"
    )
  ) {
    return true;
  }

  const scores = [
    scan.confidence.amountCents,
    scan.confidence.paidOn,
    scan.confidence.payee,
    scan.confidence.payerName,
    scan.confidence.transactionId,
    scan.confidence.method,
  ];

  return scores.some(
    (score) => typeof score === "number" && score < LOW_CONFIDENCE_THRESHOLD
  );
}

export function canSelectReceiptMatch(
  match: Pick<ReceiptMatchResult, "owner">,
  currentMember: { id: string; role: string }
): boolean {
  if (currentMember.role !== "membro") return true;
  return match.owner === null || match.owner.id === currentMember.id;
}

export function formatReceiptNotes(scan: ComprovanteScan): string {
  const parts: string[] = [];
  const methodLabel = formatReceiptMethod(scan.method);
  if (methodLabel) {
    parts.push(methodLabel);
  }
  if (scan.transactionId) {
    parts.push(`ID ${scan.transactionId}`);
  }
  return parts.join(" · ").slice(0, 500);
}

export function buildReceiptCreateInitialValues(params: {
  scan: ComprovanteScan;
  suggestion: ScanSuggestion;
  categories: CategoryOption[];
  currentMemberId: string;
  today?: string;
}): ReceiptCreateInitialValues {
  const today = params.today ?? todayISO();
  const effectiveDate = params.scan.paidOn ?? today;
  const amountCents =
    params.scan.amountCents !== null && params.scan.amountCents > 0
      ? params.scan.amountCents
      : null;

  return {
    description: params.scan.payee ?? "",
    amountCents,
    dueDate: effectiveDate,
    paidOn: effectiveDate,
    referenceMonth: effectiveDate.slice(0, 7),
    categoryId: params.suggestion.categoryId ?? params.categories[0]?.id ?? "",
    ownerMemberId: params.currentMemberId,
    paymentMethodId: params.suggestion.paymentMethodId ?? null,
    isPaid: true,
    paidByMemberId: params.currentMemberId,
    notes: formatReceiptNotes(params.scan),
  };
}

export interface ValidateReceiptCreateInput {
  description: string;
  amountCents: number | null;
  dueDate: string;
  referenceMonth: string;
  categoryId: string;
  isPaid: boolean;
  paidOn: string;
  isInstallment: boolean;
  installmentCurrent: number | "";
  installmentTotal: number | "";
  closedMonths: string[];
  today?: string;
}

export function validateReceiptCreateForm(
  input: ValidateReceiptCreateInput
): Record<string, string> {
  const errors = validateExpenseForm({
    description: input.description,
    amountCents: input.amountCents,
    dueDate: input.dueDate,
    categoryId: input.categoryId,
    isInstallment: input.isInstallment,
    installmentCurrent: input.installmentCurrent,
    installmentTotal: input.installmentTotal,
  });

  const targetMonth = input.referenceMonth || input.dueDate.slice(0, 7);
  if (targetMonth && isDateInClosedMonth(targetMonth, input.closedMonths)) {
    errors.dueDate = formatClosedMonthAlert(targetMonth);
  }

  if (input.isPaid) {
    const today = input.today ?? todayISO();
    if (!input.paidOn) {
      errors.paidOn = "Informe a data do pagamento.";
    } else if (!isValidIsoCalendarDate(input.paidOn)) {
      errors.paidOn = "Data de pagamento inválida.";
    } else if (input.paidOn > today) {
      errors.paidOn = "A data de pagamento não pode ser futura.";
    } else if (isDateInClosedMonth(input.paidOn, input.closedMonths)) {
      errors.paidOn = formatClosedMonthAlert(input.paidOn);
    }
  }

  return errors;
}

export interface ReceiptMatchFooterState {
  primaryAction: "mark-paid" | "create-paid";
  primaryLabel: string;
  primaryDisabled: boolean;
  showSecondaryCreate: boolean;
}

export function getReceiptMatchFooterState(params: {
  hasMatches: boolean;
  selectedMatchId: string | null;
  isPaidOnClosed: boolean;
  isPending: boolean;
}): ReceiptMatchFooterState {
  if (!params.hasMatches) {
    return {
      primaryAction: "create-paid",
      primaryLabel: "Criar despesa já paga",
      primaryDisabled: params.isPending,
      showSecondaryCreate: false,
    };
  }

  return {
    primaryAction: "mark-paid",
    primaryLabel: params.isPending ? "Salvando…" : "Marcar como paga",
    primaryDisabled:
      !params.selectedMatchId || params.isPaidOnClosed || params.isPending,
    showSecondaryCreate: true,
  };
}

export function getReceiptCreateClosedMonthAlert(params: {
  isPaid: boolean;
  paidOn: string;
  targetMonth: string;
  closedMonths: string[];
}): string | null {
  if (
    params.isPaid &&
    params.paidOn &&
    isDateInClosedMonth(params.paidOn, params.closedMonths)
  ) {
    return formatClosedMonthAlert(params.paidOn);
  }
  if (
    params.targetMonth &&
    isDateInClosedMonth(params.targetMonth, params.closedMonths)
  ) {
    return formatClosedMonthAlert(params.targetMonth);
  }
  return null;
}

export {
  filterAvailablePaymentMethods,
  formatFamilyHint,
  formatInstallmentCaption,
  suggestCardDueDateAndMonth,
};
