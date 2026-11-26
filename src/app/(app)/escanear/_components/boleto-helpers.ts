import {
  formatFamilyHint,
  formatInstallmentCaption,
  validateExpenseForm,
} from "@/app/(app)/despesas/_form/helpers";
import type {
  CategoryOption,
  CurrentMember,
  MemberOption,
  PaymentMethodOption,
} from "@/app/(app)/despesas/_form/types";
import type {
  BoletoItemMeta,
  ConfirmScannedExpenseInput,
  DuplicateExpenseWarning,
} from "@/app/(app)/escanear/actions";
import { currentMonth, monthLabel } from "@/lib/dates";
import type { BoletoScan, OcrWarning } from "@/lib/ocr/types";

export interface BoletoDraftItem {
  id: string;
  pageIndex: number;
  selected: boolean;
  description: string;
  amountCents: number | null;
  dueDate: string;
  referenceMonth: string;
  categoryId: string;
  ownerMemberId: string | null;
  paymentMethodId: string | null;
  isPaid: boolean;
  paidByMemberId: string | null;
  isInstallment: boolean;
  installmentCurrent: number | "";
  installmentTotal: number | "";
  isRecurring: boolean;
  notes: string;
  digitableLine: string | null;
  barcode: string | null;
  warnings: OcrWarning[];
  hasLowConfidence: boolean;
  hasDivergence: boolean;
  hasNeedsReview: boolean;
  hasPartialFailure: boolean;
  duplicateExpense: DuplicateExpenseWarning | null;
  duplicateWarning: string | null;
}

export interface BuildBoletoDraftsParams {
  items: BoletoScan[];
  itemMetaById: Record<string, BoletoItemMeta>;
  defaultOwnerMemberId: string;
  defaultCategoryId: string;
  fallbackMonth?: string;
}

export interface BulkBoletoPatch {
  categoryId?: string;
  ownerMemberId?: string | null;
  paymentMethodId?: string | null;
  isPaid?: boolean;
}

const REVIEW_WARNING_CODES = new Set<OcrWarning["code"]>([
  "BAIXA_CONFIANCA",
  "VALOR_DIVERGENTE",
  "VENCIMENTO_DIVERGENTE",
  "VALOR_ZERO",
  "VENCIMENTO_AUSENTE",
  "BENEFICIARIO_AUSENTE",
  "DV_INVALIDO",
  "PAGINA_COM_ERRO",
]);

export function buildBoletoDrafts({
  items,
  itemMetaById,
  defaultOwnerMemberId,
  defaultCategoryId,
  fallbackMonth,
}: BuildBoletoDraftsParams): BoletoDraftItem[] {
  const baseMonth = fallbackMonth || currentMonth();

  return items.map((item) => {
    const meta = itemMetaById[item.id];
    const hasDuplicate = Boolean(meta?.duplicateExpense || meta?.duplicateWarning);
    const dueDate = item.dueDate ?? "";
    const referenceMonth = dueDate ? dueDate.slice(0, 7) : baseMonth;
    const amountCents =
      item.amountCents !== null && item.amountCents > 0 ? item.amountCents : null;

    const hasLowConfidence = item.warnings.some((w) => w.code === "BAIXA_CONFIANCA");
    const hasDivergence = item.warnings.some(
      (w) => w.code === "VALOR_DIVERGENTE" || w.code === "VENCIMENTO_DIVERGENTE"
    );
    const hasNeedsReview =
      item.warnings.some((w) => REVIEW_WARNING_CODES.has(w.code)) ||
      amountCents === null ||
      !dueDate ||
      !item.payee;

    return {
      id: item.id,
      pageIndex: item.pageIndex,
      selected: !hasDuplicate,
      description: item.payee ?? "",
      amountCents,
      dueDate,
      referenceMonth,
      categoryId: meta?.suggestion.categoryId ?? defaultCategoryId,
      ownerMemberId: meta?.suggestion.ownerMemberId ?? defaultOwnerMemberId,
      paymentMethodId: meta?.suggestion.paymentMethodId ?? null,
      isPaid: false,
      paidByMemberId: null,
      isInstallment: false,
      installmentCurrent: 1,
      installmentTotal: 2,
      isRecurring: false,
      notes: item.digitableLine ? `Linha digitável: ${item.digitableLine}` : "",
      digitableLine: item.digitableLine,
      barcode: item.barcode,
      warnings: item.warnings,
      hasLowConfidence,
      hasDivergence,
      hasNeedsReview,
      hasPartialFailure: item.hasPartialFailure,
      duplicateExpense: meta?.duplicateExpense ?? null,
      duplicateWarning: meta?.duplicateWarning ?? null,
    };
  });
}

export function applyBulkPatchToDrafts(
  drafts: BoletoDraftItem[],
  patch: BulkBoletoPatch,
  currentMember: Pick<CurrentMember, "id" | "role">
): BoletoDraftItem[] {
  return drafts.map((draft) => {
    let nextOwner = draft.ownerMemberId;
    if ("ownerMemberId" in patch) {
      const requested = patch.ownerMemberId ?? null;
      if (
        currentMember.role === "membro" &&
        requested !== null &&
        requested !== currentMember.id
      ) {
        nextOwner = currentMember.id;
      } else {
        nextOwner = requested;
      }
    }

    const nextIsPaid = patch.isPaid !== undefined ? patch.isPaid : draft.isPaid;
    const nextPaidBy =
      patch.isPaid !== undefined
        ? patch.isPaid
          ? draft.paidByMemberId ?? currentMember.id
          : null
        : draft.paidByMemberId;

    return {
      ...draft,
      ...(patch.categoryId !== undefined ? { categoryId: patch.categoryId } : {}),
      ownerMemberId: nextOwner,
      ...("paymentMethodId" in patch
        ? { paymentMethodId: patch.paymentMethodId ?? null }
        : {}),
      isPaid: nextIsPaid,
      paidByMemberId: nextPaidBy,
    };
  });
}

export function validateBoletoDraft(
  draft: BoletoDraftItem,
  closedMonths: ReadonlySet<string>
): Record<string, string> {
  const errors = validateExpenseForm({
    description: draft.description,
    amountCents: draft.amountCents,
    dueDate: draft.dueDate,
    categoryId: draft.categoryId,
    isInstallment: draft.isInstallment,
    installmentCurrent: draft.installmentCurrent,
    installmentTotal: draft.installmentTotal,
  });

  const targetMonth = draft.referenceMonth || draft.dueDate.slice(0, 7);
  if (targetMonth && closedMonths.has(targetMonth)) {
    errors.closedMonth = `O mês ${monthLabel(targetMonth)} está fechado.`;
  }

  return errors;
}

export function summarizeBoletoDrafts(
  drafts: BoletoDraftItem[],
  closedMonths: ReadonlySet<string>
) {
  let selectedCount = 0;
  let totalAmountCents = 0;
  let invalidSelectedCount = 0;

  for (const draft of drafts) {
    if (!draft.selected) continue;
    selectedCount += 1;
    totalAmountCents += draft.amountCents ?? 0;
    if (Object.keys(validateBoletoDraft(draft, closedMonths)).length > 0) {
      invalidSelectedCount += 1;
    }
  }

  let disabledReason: string | null = null;
  if (selectedCount === 0) {
    disabledReason = "Selecione ao menos um boleto para lançar.";
  } else if (invalidSelectedCount > 0) {
    disabledReason =
      invalidSelectedCount === 1
        ? "1 boleto selecionado precisa de revisão nos campos obrigatórios."
        : `${invalidSelectedCount} boletos selecionados precisam de revisão nos campos obrigatórios.`;
  }

  return {
    totalCount: drafts.length,
    selectedCount,
    totalAmountCents,
    invalidSelectedCount,
    canSubmit: selectedCount > 0 && invalidSelectedCount === 0,
    disabledReason,
  };
}

export function toConfirmScannedExpenseInput(
  draft: BoletoDraftItem,
  currentMemberId: string
): ConfirmScannedExpenseInput {
  const month = draft.referenceMonth || draft.dueDate.slice(0, 7);
  return {
    month,
    description: draft.description.trim(),
    amountCents: draft.amountCents ?? 0,
    categoryId: draft.categoryId,
    ownerMemberId: draft.ownerMemberId,
    paymentMethodId: draft.paymentMethodId || null,
    dueDate: draft.dueDate,
    paid: draft.isPaid,
    paidByMemberId: draft.isPaid ? (draft.paidByMemberId || currentMemberId) : null,
    installment: draft.isInstallment
      ? {
          current: Number(draft.installmentCurrent),
          total: Number(draft.installmentTotal),
        }
      : null,
    recurring: draft.isRecurring,
    notes: draft.notes.trim() || null,
    sourceKind: "boleto",
    digitableLine: draft.digitableLine,
    barcode: draft.barcode,
  };
}

export function buildOwnerHint(args: {
  ownerMemberId: string | null;
  members: MemberOption[];
  defaultSplitRule: string;
  currentMemberName: string;
}): string {
  if (args.ownerMemberId === null) {
    const splitMembers = args.members.filter(
      (m) => m.participatesInSplit && m.status === "ativo"
    );
    return formatFamilyHint({
      splitMembers,
      defaultSplitRule: args.defaultSplitRule,
      currentUserName: args.currentMemberName,
    });
  }

  const ownerName =
    args.members.find((m) => m.id === args.ownerMemberId)?.displayName ?? "membro";
  return `Despesa individual de ${ownerName}. Lançado por ${args.currentMemberName}.`;
}

export type AbortableResult<T> =
  | { aborted: true }
  | { aborted: false; value: T };

/**
 * Permite cancelar a espera de uma Server Action no cliente via AbortSignal
 * sem travar a UI caso o leitor demore.
 */
export function runWithAbort<T>(
  operation: () => Promise<T>,
  signal: AbortSignal
): Promise<AbortableResult<T>> {
  if (signal.aborted) {
    return Promise.resolve({ aborted: true });
  }

  return new Promise<AbortableResult<T>>((resolve, reject) => {
    const onAbort = () => {
      resolve({ aborted: true });
    };

    signal.addEventListener("abort", onAbort, { once: true });

    operation().then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) {
          resolve({ aborted: true });
        } else {
          resolve({ aborted: false, value });
        }
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) {
          resolve({ aborted: true });
        } else {
          reject(err);
        }
      }
    );
  });
}

export function getBoletoInstallmentCaption(draft: BoletoDraftItem): string {
  if (!draft.isInstallment) return "";
  const curr = typeof draft.installmentCurrent === "number" ? draft.installmentCurrent : 0;
  const tot = typeof draft.installmentTotal === "number" ? draft.installmentTotal : 0;
  return formatInstallmentCaption({
    dueDate: draft.dueDate,
    current: curr,
    total: tot,
    amountCents: draft.amountCents,
  });
}

export interface BoletoReviewSharedProps {
  currentMember: CurrentMember;
  defaultSplitRule: string;
  categories: CategoryOption[];
  paymentMethods: PaymentMethodOption[];
  members: MemberOption[];
  closedMonths: string[];
  initialMonth: string;
  onChangeDocument: () => void;
  onCancel: () => void;
  onSuccess: (result: {
    month: string;
    kind: "boleto" | "boletos";
    count: number;
    hasDuplicateWarning: boolean;
  }) => void;
}
