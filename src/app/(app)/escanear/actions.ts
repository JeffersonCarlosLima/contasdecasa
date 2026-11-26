"use server";

import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { expenses, importRules } from "@/db/schema";
import { deleteExpense, markPaid, saveExpense } from "@/app/(app)/despesas/actions";
import { todayISO } from "@/lib/dates";
import { isOcrEnabled } from "@/lib/env";
import { applyRules } from "@/lib/import/classify";
import { fingerprint } from "@/lib/import/fingerprint";
import { normalizeDescription } from "@/lib/import/normalize";
import type { ClassificationRule, ParsedRow } from "@/lib/import/types";
import { scanDocument } from "@/lib/ocr/client";
import {
  OcrSemaphoreError,
  checkOcrRateLimit,
  withOcrSemaphore,
} from "@/lib/ocr/limits";
import { findMatchingExpenses, type ReceiptMatchResult } from "@/lib/ocr/match";
import { parseBoleto } from "@/lib/ocr/parse-boleto";
import { parseComprovante } from "@/lib/ocr/parse-comprovante";
import {
  OCR_ERROR_MESSAGES,
  isOcrError,
  ocrDocumentKindSchema,
  type BoletoScan,
  type ComprovanteScan,
  type OcrDocumentKind,
  type OcrErrorCode,
  type ScanResult,
} from "@/lib/ocr/types";
import { assertMonthOpen, toMonthDate } from "@/lib/period";
import { requireMember } from "@/lib/session";
import { saveExpenseSchema, type SaveExpenseInput } from "@/lib/validators/despesas";

const MAX_SCAN_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type AllowedMimeType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/tiff"
  | "application/pdf";

export interface DuplicateExpenseWarning {
  id: string;
  description: string;
  amountCents: number;
  dueDate: string;
  referenceMonth: string;
}

export interface ScanSuggestion {
  categoryId: string | null;
  ownerMemberId: string | null;
  paymentMethodId: string | null;
}

export type ScanDocumentActionResult =
  | {
      ok: true;
      scan: ScanResult;
      detectedMime: AllowedMimeType;
      matches: ReceiptMatchResult[];
      suggestion: ScanSuggestion;
      duplicateExpense: DuplicateExpenseWarning | null;
    }
  | {
      ok: false;
      error: string;
      code?: OcrErrorCode | "RATE_LIMITED" | "VALIDATION_ERROR";
    };

export interface ConfirmScannedExpenseInput extends SaveExpenseInput {
  sourceKind?: "boleto" | "comprovante";
  digitableLine?: string | null;
  barcode?: string | null;
  transactionId?: string | null;
  paidOn?: string | null;
}

export type ConfirmScannedExpenseResult =
  | {
      ok: true;
      id: string;
      duplicateWarning?: string;
      duplicateExpenseId?: string;
    }
  | { ok: false; error: string };

export interface ConfirmReceiptMatchInput {
  expenseId: string;
  paidOn?: string | null;
}

export type ConfirmReceiptMatchResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function getMaxUploadBytes(): number {
  const raw = process.env.OCR_MAX_FILE_BYTES;
  if (!raw) return MAX_SCAN_FILE_BYTES;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed > 0 && parsed <= 50 * 1024 * 1024) {
    return parsed;
  }
  return MAX_SCAN_FILE_BYTES;
}

function startsWithBytes(bytes: Uint8Array, prefix: number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

function isHeicMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  // ISO Base Media File Format: size(4) + "ftyp"(4) + major_brand(4)
  if (!startsWithBytes(bytes, [0x66, 0x74, 0x79, 0x70], 4)) return false;
  const brand = String.fromCharCode(
    bytes[8] ?? 0,
    bytes[9] ?? 0,
    bytes[10] ?? 0,
    bytes[11] ?? 0
  );
  return (
    brand === "heic" ||
    brand === "heix" ||
    brand === "hevc" ||
    brand === "hevx" ||
    brand === "mif1" ||
    brand === "msf1"
  );
}

function detectMimeByMagicBytes(bytes: Uint8Array): AllowedMimeType | "heic" | null {
  // PDF: "%PDF-"
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return "application/pdf";
  }
  // JPEG: FF D8 FF
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
    startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "image/webp";
  }
  // TIFF little-endian ("II*\0") or big-endian ("MM\0*")
  if (
    startsWithBytes(bytes, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(bytes, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return "image/tiff";
  }
  if (isHeicMagicBytes(bytes)) {
    return "heic";
  }
  return null;
}

function chooseAutoScan(
  boleto: BoletoScan,
  comprovante: ComprovanteScan
): ScanResult {
  if (boleto.digitableLine || boleto.barcode || boleto.boletoType) {
    return boleto;
  }
  if (comprovante.transactionId || comprovante.method || comprovante.paidOn) {
    return comprovante;
  }
  if (boleto.dueDate !== null || boleto.amountCents !== null) {
    return boleto;
  }
  return comprovante;
}

function buildOcrFingerprint(params: {
  familyId: string;
  amountCents: number | null | undefined;
  date: string | null | undefined;
  payee: string | null | undefined;
  externalId: string | null | undefined;
}): string | null {
  if (!params.amountCents || params.amountCents <= 0) return null;
  const date = (params.date ?? "").trim();
  const descriptionNormalized = normalizeDescription(params.payee ?? "");
  const externalId = (params.externalId ?? "").trim();

  if (!externalId && (!date || !descriptionNormalized)) {
    return null;
  }

  return fingerprint({
    familyId: params.familyId,
    paymentMethodId: null,
    date,
    amountCents: params.amountCents,
    descriptionNormalized,
    externalId: externalId || null,
  });
}

async function findExistingByFingerprint(
  familyId: string,
  fp: string | null
): Promise<DuplicateExpenseWarning | null> {
  if (!fp) return null;
  const [existing] = await db
    .select({
      id: expenses.id,
      description: expenses.description,
      amountCents: expenses.amountCents,
      dueDate: expenses.dueDate,
      referenceMonth: expenses.referenceMonth,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.familyId, familyId),
        eq(expenses.fingerprint, fp),
        isNull(expenses.deletedAt)
      )
    )
    .limit(1);

  return existing ?? null;
}

async function suggestFromImportRules(params: {
  familyId: string;
  description: string | null;
  amountCents: number | null;
  date: string | null;
  defaultOwnerMemberId: string;
}): Promise<ScanSuggestion> {
  if (!params.description) {
    return {
      categoryId: null,
      ownerMemberId: params.defaultOwnerMemberId,
      paymentMethodId: null,
    };
  }

  const ruleRows = await db
    .select()
    .from(importRules)
    .where(eq(importRules.familyId, params.familyId))
    .orderBy(desc(importRules.priority));

  const rules: ClassificationRule[] = ruleRows.map((r) => ({
    matchType: r.matchType,
    pattern: r.pattern,
    categoryId: r.categoryId,
    ownerId: r.ownerMemberId,
    paymentMethodId: r.paymentMethodId,
    priority: r.priority,
  }));

  const row: ParsedRow = {
    lineNo: 1,
    date: params.date ?? todayISO(),
    descriptionOriginal: params.description,
    descriptionNormalized: normalizeDescription(params.description),
    amountCents: -(params.amountCents ?? 0),
  };

  const matched = applyRules(row, rules);
  return {
    categoryId: matched?.categoryId ?? null,
    ownerMemberId: params.defaultOwnerMemberId,
    paymentMethodId: matched?.paymentMethodId ?? null,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (code === "23505") return true;
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    return (cause as { code?: unknown }).code === "23505";
  }
  return false;
}

const confirmScannedExpenseSchema = saveExpenseSchema.extend({
  sourceKind: z.enum(["boleto", "comprovante"]).optional(),
  digitableLine: z
    .preprocess(
      (v) => (v === "" || v === null || v === undefined ? null : String(v).trim()),
      z.string().regex(/^\d{47}$|^\d{48}$/, "Linha digitável inválida.").nullable().optional()
    ),
  barcode: z
    .preprocess(
      (v) => (v === "" || v === null || v === undefined ? null : String(v).trim()),
      z.string().regex(/^\d{44}$/, "Código de barras inválido.").nullable().optional()
    ),
  transactionId: z
    .preprocess(
      (v) => (v === "" || v === null || v === undefined ? null : String(v).trim()),
      z.string().max(120).nullable().optional()
    ),
  paidOn: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z
      .string({ message: "Data de pagamento inválida." })
      .refine(isValidIsoCalendarDate, "Data de pagamento inválida.")
      .refine((val) => val <= todayISO(), "A data de pagamento não pode ser futura.")
      .optional()
  ),
});

const confirmReceiptMatchSchema = z.object({
  expenseId: z.string({ message: "ID é obrigatório" }).uuid("ID inválido"),
  paidOn: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z
      .string({ message: "Data de pagamento inválida." })
      .refine(isValidIsoCalendarDate, "Data de pagamento inválida.")
      .refine((val) => val <= todayISO(), "A data de pagamento não pode ser futura.")
      .optional()
  ),
});

/**
 * Recebe arquivo via FormData, valida autenticação, rate limit, tamanho (10 MB)
 * e MIME real por magic bytes, envia ao Indra OCR dentro do semáforo global
 * e devolve a sugestão extraída (nunca salva nada automaticamente).
 */
export async function scanDocumentAction(
  formData: FormData
): Promise<ScanDocumentActionResult> {
  const { user, member, familyId, role } = await requireMember();

  if (!isOcrEnabled()) {
    return {
      ok: false,
      error: OCR_ERROR_MESSAGES.NOT_CONFIGURED,
      code: "NOT_CONFIGURED",
    };
  }

  const rate = checkOcrRateLimit(user.id);
  if (!rate.allowed) {
    return {
      ok: false,
      error: "Muitas tentativas de leitura em sequência. Aguarde alguns segundos e tente novamente.",
      code: "RATE_LIMITED",
    };
  }

  const rawKind = formData.get("kind");
  const kindParsed = ocrDocumentKindSchema.safeParse(
    typeof rawKind === "string" && rawKind.trim() !== "" ? rawKind.trim() : "auto"
  );
  if (!kindParsed.success) {
    return {
      ok: false,
      error: "Tipo de documento inválido.",
      code: "VALIDATION_ERROR",
    };
  }
  const kind: OcrDocumentKind = kindParsed.data;

  const rawFile = formData.get("file");
  if (!rawFile || !(rawFile instanceof Blob)) {
    return {
      ok: false,
      error: "Selecione um arquivo de imagem ou PDF para enviar.",
      code: "VALIDATION_ERROR",
    };
  }

  const maxBytes = getMaxUploadBytes();
  if (rawFile.size <= 0) {
    return {
      ok: false,
      error: "O arquivo está vazio.",
      code: "INVALID_FILE",
    };
  }
  if (rawFile.size > maxBytes) {
    return {
      ok: false,
      error: "O arquivo ultrapassa o limite de 10 MB.",
      code: "FILE_TOO_LARGE",
    };
  }

  const bytes = new Uint8Array(await rawFile.arrayBuffer());
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      error: "O arquivo está vazio.",
      code: "INVALID_FILE",
    };
  }
  if (bytes.byteLength > maxBytes) {
    return {
      ok: false,
      error: "O arquivo ultrapassa o limite de 10 MB.",
      code: "FILE_TOO_LARGE",
    };
  }

  const detectedMime = detectMimeByMagicBytes(bytes);
  if (detectedMime === "heic") {
    return {
      ok: false,
      error: "Formato HEIC não é aceito diretamente. Converta para JPEG antes de enviar.",
      code: "INVALID_FILE",
    };
  }
  if (!detectedMime) {
    return {
      ok: false,
      error: "Formato não suportado. Envie uma imagem JPEG, PNG, WebP, TIFF ou um PDF.",
      code: "INVALID_FILE",
    };
  }

  let ocrResult;
  try {
    ocrResult = await withOcrSemaphore(() => scanDocument(bytes, kind));
  } catch (err) {
    if (isOcrError(err)) {
      return {
        ok: false,
        error: err.message,
        code: err.code,
      };
    }
    if (err instanceof OcrSemaphoreError) {
      return {
        ok: false,
        error: err.message,
        code: "UNAVAILABLE",
      };
    }
    return {
      ok: false,
      error: OCR_ERROR_MESSAGES.UNAVAILABLE,
      code: "UNAVAILABLE",
    };
  }

  let scan: ScanResult;
  if (kind === "boleto") {
    scan = parseBoleto(ocrResult);
  } else if (kind === "comprovante") {
    scan = parseComprovante(ocrResult);
  } else {
    scan = chooseAutoScan(parseBoleto(ocrResult), parseComprovante(ocrResult));
  }

  if (scan.kind === "boleto") {
    const fp = buildOcrFingerprint({
      familyId,
      amountCents: scan.amountCents,
      date: scan.dueDate,
      payee: scan.payee,
      externalId: scan.digitableLine ?? scan.barcode,
    });

    try {
      const [duplicateExpense, suggestion] = await Promise.all([
        findExistingByFingerprint(familyId, fp),
        suggestFromImportRules({
          familyId,
          description: scan.payee,
          amountCents: scan.amountCents,
          date: scan.dueDate,
          defaultOwnerMemberId: member.id,
        }),
      ]);

      return {
        ok: true,
        scan,
        detectedMime,
        matches: [],
        suggestion,
        duplicateExpense,
      };
    } catch (err) {
      console.error("Erro ao consultar dados para revisão de boleto:", err);
      return {
        ok: false,
        error: "Ocorreu um erro ao consultar os dados da família. Tente novamente.",
        code: "UNAVAILABLE",
      };
    }
  }

  const fp = buildOcrFingerprint({
    familyId,
    amountCents: scan.amountCents,
    date: scan.paidOn,
    payee: scan.payee,
    externalId: scan.transactionId,
  });

  try {
    const [matches, duplicateExpense, suggestion] = await Promise.all([
      scan.amountCents && scan.amountCents > 0
        ? findMatchingExpenses({
            familyId,
            receipt: {
              amountCents: scan.amountCents,
              paidOn: scan.paidOn,
              payee: scan.payee,
            },
            memberId: member.id,
            role,
          })
        : Promise.resolve([]),
      findExistingByFingerprint(familyId, fp),
      suggestFromImportRules({
        familyId,
        description: scan.payee,
        amountCents: scan.amountCents,
        date: scan.paidOn,
        defaultOwnerMemberId: member.id,
      }),
    ]);

    return {
      ok: true,
      scan,
      detectedMime,
      matches,
      suggestion,
      duplicateExpense,
    };
  } catch (err) {
    console.error("Erro ao consultar dados para revisão de comprovante:", err);
    return {
      ok: false,
      error: "Ocorreu um erro ao consultar os dados da família. Tente novamente.",
      code: "UNAVAILABLE",
    };
  }
}

/**
 * Efetiva a criação de uma despesa a partir de boleto ou comprovante revisado,
 * reutilizando saveExpense e markPaid e avisando em caso de duplicidade por fingerprint.
 */
export async function confirmScannedExpenseAction(
  input: ConfirmScannedExpenseInput
): Promise<ConfirmScannedExpenseResult> {
  const { member, familyId } = await requireMember();

  const parsed = confirmScannedExpenseSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Dados inválidos para confirmação.",
    };
  }

  const {
    digitableLine,
    barcode,
    transactionId,
    paidOn,
    ...restParsed
  } = parsed.data;
  const { sourceKind: _ignoredSourceKind, ...expenseInput } = restParsed;
  void _ignoredSourceKind;

  // Se vier paidOn (comprovante já pago), valide o mês do pagamento antes de criar a despesa
  if (expenseInput.paid && paidOn) {
    try {
      const expenseMonthDate = toMonthDate(expenseInput.month);
      const paidMonthDate = toMonthDate(paidOn);
      if (paidMonthDate !== expenseMonthDate) {
        await assertMonthOpen(familyId, paidOn);
      }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "O mês do pagamento está fechado.",
      };
    }
  }

  // Checagem defensiva de permissão caso membro tente lançar em nome de outro antes de criar
  if (member.role === "membro") {
    if (expenseInput.ownerMemberId !== null && expenseInput.ownerMemberId !== member.id) {
      return {
        ok: false,
        error: "Você só pode lançar ou alterar despesas próprias ou da Família.",
      };
    }
  }

  const fp = buildOcrFingerprint({
    familyId,
    amountCents: expenseInput.amountCents,
    date: paidOn ?? expenseInput.dueDate,
    payee: expenseInput.description,
    externalId: digitableLine ?? barcode ?? transactionId ?? null,
  });

  let existingDuplicate: DuplicateExpenseWarning | null = null;
  try {
    existingDuplicate = await findExistingByFingerprint(familyId, fp);
  } catch (err) {
    console.error("Erro ao verificar duplicidade da despesa:", err);
    return {
      ok: false,
      error: "Ocorreu um erro ao verificar duplicidade da despesa.",
    };
  }

  const shouldDeferPaidDate = Boolean(expenseInput.paid && paidOn);
  const saveResult = await saveExpense({
    ...expenseInput,
    paid: shouldDeferPaidDate ? false : expenseInput.paid,
  });

  if (!saveResult.ok) {
    return saveResult;
  }

  if (shouldDeferPaidDate && paidOn) {
    const paidResult = await markPaid({
      id: saveResult.id,
      paidOn,
    });
    if (!paidResult.ok) {
      // Evita deixar despesa pendente órfã caso a marcação de pagamento falhe
      try {
        await deleteExpense(saveResult.id);
      } catch (rollbackErr) {
        console.error("Erro ao reverter despesa órfã após falha em markPaid:", rollbackErr);
      }
      return paidResult;
    }
  }

  if (existingDuplicate) {
    return {
      ok: true,
      id: saveResult.id,
      duplicateWarning: "Já existia uma despesa com os mesmos dados.",
      duplicateExpenseId: existingDuplicate.id,
    };
  }

  if (fp) {
    try {
      await db
        .update(expenses)
        .set({ fingerprint: fp })
        .where(
          and(
            eq(expenses.id, saveResult.id),
            eq(expenses.familyId, familyId)
          )
        );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return {
          ok: true,
          id: saveResult.id,
          duplicateWarning: "Já existia uma despesa com os mesmos dados.",
        };
      }
      console.error("Erro ao registrar fingerprint OCR:", err);
    }
  }

  return {
    ok: true,
    id: saveResult.id,
  };
}

/**
 * Efetiva o pagamento de uma despesa pendente selecionada a partir de um comprovante,
 * reutilizando markPaid com todas as checagens de família, permissão e mês aberto.
 */
export async function confirmReceiptMatchAction(
  input: ConfirmReceiptMatchInput
): Promise<ConfirmReceiptMatchResult> {
  const { familyId } = await requireMember();

  const parsed = confirmReceiptMatchSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Dados inválidos para pagamento.",
    };
  }

  const { expenseId, paidOn } = parsed.data;

  let existing: { id: string; status: "pendente" | "pago" } | undefined;
  try {
    [existing] = await db
      .select({
        id: expenses.id,
        status: expenses.status,
      })
      .from(expenses)
      .where(
        and(
          eq(expenses.id, expenseId),
          eq(expenses.familyId, familyId),
          isNull(expenses.deletedAt)
        )
      )
      .limit(1);
  } catch (err) {
    console.error("Erro ao consultar despesa para pagamento:", err);
    return { ok: false, error: "Ocorreu um erro ao consultar a despesa." };
  }

  if (!existing) {
    return { ok: false, error: "Despesa não encontrada." };
  }

  if (existing.status === "pago") {
    return { ok: false, error: "Esta despesa já está marcada como paga." };
  }

  const res = await markPaid({ id: expenseId, paidOn });
  if (!res.ok) {
    return res;
  }

  return { ok: true, id: expenseId };
}
