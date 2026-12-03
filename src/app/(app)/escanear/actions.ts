"use server";

import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { expenses, importRules } from "@/db/schema";
import {
  markPaid,
  saveExpensesBatch,
  type SaveExpenseBatchItemInput,
} from "@/app/(app)/despesas/actions";
import { shortDate, todayISO } from "@/lib/dates";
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
import { parseBoletos } from "@/lib/ocr/parse-boleto";
import { parseComprovante } from "@/lib/ocr/parse-comprovante";
import {
  OCR_ERROR_MESSAGES,
  isOcrError,
  ocrDocumentKindSchema,
  type BoletosScan,
  type ComprovanteScan,
  type OcrDocumentKind,
  type OcrErrorCode,
  type ScanResult,
} from "@/lib/ocr/types";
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

export interface BoletoItemMeta {
  id: string;
  duplicateExpense: DuplicateExpenseWarning | null;
  duplicateWarning: string | null;
  suggestion: ScanSuggestion;
}

export type ScanDocumentActionResult =
  | {
      ok: true;
      scan: ScanResult;
      detectedMime: AllowedMimeType;
      matches: ReceiptMatchResult[];
      suggestion: ScanSuggestion;
      duplicateExpense: DuplicateExpenseWarning | null;
      duplicateWarning: string | null;
      boletosMeta: BoletoItemMeta[];
      itemMetaById: Record<string, BoletoItemMeta>;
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

export interface ScannedBatchDuplicateWarning {
  index: number;
  existingExpenseId: string;
  message: string;
}

export type ConfirmScannedExpensesResult =
  | {
      ok: true;
      count: number;
      ids: string[];
      month: string;
      duplicateWarnings: ScannedBatchDuplicateWarning[];
    }
  | { ok: false; error: string };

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
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return "application/pdf";
  }
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
    startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "image/webp";
  }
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
  boletos: BoletosScan,
  comprovante: ComprovanteScan
): ScanResult {
  const hasBoletoLine = boletos.items.some(
    (item) => Boolean(item.digitableLine || item.barcode || item.boletoType)
  );
  if (hasBoletoLine) {
    return boletos;
  }
  if (comprovante.transactionId || comprovante.method || comprovante.paidOn) {
    return comprovante;
  }
  const hasBoletoFields = boletos.items.some(
    (item) => item.dueDate !== null || item.amountCents !== null
  );
  if (hasBoletoFields) {
    return boletos;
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

function formatDuplicateMessage(dup: DuplicateExpenseWarning): string {
  return `Já existe uma despesa parecida (${dup.description}, vencimento ${shortDate(dup.dueDate)}).`;
}

async function findExistingByFingerprints(
  familyId: string,
  fps: string[]
): Promise<Map<string, DuplicateExpenseWarning>> {
  const map = new Map<string, DuplicateExpenseWarning>();
  const uniqueFps = Array.from(new Set(fps.filter(Boolean)));
  if (uniqueFps.length === 0) return map;

  const rows = await db
    .select({
      id: expenses.id,
      description: expenses.description,
      amountCents: expenses.amountCents,
      dueDate: expenses.dueDate,
      referenceMonth: expenses.referenceMonth,
      fingerprint: expenses.fingerprint,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.familyId, familyId),
        inArray(expenses.fingerprint, uniqueFps),
        isNull(expenses.deletedAt)
      )
    );

  for (const row of rows) {
    if (row.fingerprint) {
      map.set(row.fingerprint, {
        id: row.id,
        description: row.description,
        amountCents: row.amountCents,
        dueDate: row.dueDate,
        referenceMonth: row.referenceMonth,
      });
    }
  }

  return map;
}

async function loadFamilyClassificationRules(
  familyId: string
): Promise<ClassificationRule[]> {
  const ruleRows = await db
    .select()
    .from(importRules)
    .where(eq(importRules.familyId, familyId))
    .orderBy(desc(importRules.priority));

  return ruleRows.map((r) => ({
    matchType: r.matchType,
    pattern: r.pattern,
    categoryId: r.categoryId,
    ownerId: r.ownerMemberId,
    paymentMethodId: r.paymentMethodId,
    priority: r.priority,
  }));
}

function suggestWithRules(
  rules: ClassificationRule[],
  params: {
    description: string | null;
    amountCents: number | null;
    date: string | null;
    defaultOwnerMemberId: string;
  }
): ScanSuggestion {
  if (!params.description) {
    return {
      categoryId: null,
      ownerMemberId: params.defaultOwnerMemberId,
      paymentMethodId: null,
    };
  }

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
 * e devolve a sugestão extraída (lista de boletos ou comprovante; nunca salva sozinho).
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
    scan = parseBoletos(ocrResult);
  } else if (kind === "comprovante") {
    scan = parseComprovante(ocrResult);
  } else {
    scan = chooseAutoScan(parseBoletos(ocrResult), parseComprovante(ocrResult));
  }

  if (scan.kind === "boletos") {
    const itemFingerprints = scan.items.map((item) =>
      buildOcrFingerprint({
        familyId,
        amountCents: item.amountCents,
        date: item.dueDate,
        payee: item.payee,
        externalId: item.digitableLine ?? item.barcode,
      })
    );
    const hasDescriptions = scan.items.some((item) => Boolean(item.payee));

    try {
      const [dupMap, rules] = await Promise.all([
        findExistingByFingerprints(
          familyId,
          itemFingerprints.filter((fp): fp is string => Boolean(fp))
        ),
        hasDescriptions
          ? loadFamilyClassificationRules(familyId)
          : Promise.resolve([]),
      ]);

      const itemMetaById: Record<string, BoletoItemMeta> = {};
      const boletosMeta: BoletoItemMeta[] = scan.items.map((item, idx) => {
        const fp = itemFingerprints[idx] ?? null;
        const duplicateExpense = fp ? (dupMap.get(fp) ?? null) : null;
        const duplicateWarning = duplicateExpense
          ? formatDuplicateMessage(duplicateExpense)
          : null;
        const suggestion = suggestWithRules(rules, {
          description: item.payee,
          amountCents: item.amountCents,
          date: item.dueDate,
          defaultOwnerMemberId: member.id,
        });

        const meta: BoletoItemMeta = {
          id: item.id,
          duplicateExpense,
          duplicateWarning,
          suggestion,
        };
        itemMetaById[item.id] = meta;
        return meta;
      });

      const firstMeta = boletosMeta[0];
      return {
        ok: true,
        scan,
        detectedMime,
        matches: [],
        suggestion: firstMeta?.suggestion ?? {
          categoryId: null,
          ownerMemberId: member.id,
          paymentMethodId: null,
        },
        duplicateExpense: firstMeta?.duplicateExpense ?? null,
        duplicateWarning: firstMeta?.duplicateWarning ?? null,
        boletosMeta,
        itemMetaById,
      };
    } catch (err) {
      console.error("Erro ao consultar dados para revisão de boletos:", err);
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
    const [matches, dupMap, rules] = await Promise.all([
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
      fp ? findExistingByFingerprints(familyId, [fp]) : Promise.resolve(new Map()),
      scan.payee ? loadFamilyClassificationRules(familyId) : Promise.resolve([]),
    ]);

    const duplicateExpense = fp ? (dupMap.get(fp) ?? null) : null;
    const duplicateWarning = duplicateExpense
      ? formatDuplicateMessage(duplicateExpense)
      : null;
    const suggestion = suggestWithRules(rules, {
      description: scan.payee,
      amountCents: scan.amountCents,
      date: scan.paidOn,
      defaultOwnerMemberId: member.id,
    });

    return {
      ok: true,
      scan,
      detectedMime,
      matches,
      suggestion,
      duplicateExpense,
      duplicateWarning,
      boletosMeta: [],
      itemMetaById: {},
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
 * Efetiva o lançamento de N despesas revisadas (boletos ou comprovante) numa única transação
 * atômica (tudo ou nada), reutilizando as regras de saveExpense e avisando duplicidade por fingerprint.
 */
export async function confirmScannedExpensesAction(
  items: ConfirmScannedExpenseInput[]
): Promise<ConfirmScannedExpensesResult> {
  const { member, familyId } = await requireMember();

  if (!Array.isArray(items) || items.length === 0) {
    return {
      ok: false,
      error: "Selecione ao menos uma despesa para lançar.",
    };
  }

  const batchInputs: SaveExpenseBatchItemInput[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const parsed = confirmScannedExpenseSchema.safeParse(items[i]);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? `Dados inválidos no item ${i + 1}.`,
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

    batchInputs.push({
      ...expenseInput,
      paidOn: paidOn ?? null,
      fingerprint: fp,
    });
  }

  const batchResult = await saveExpensesBatch(batchInputs);
  if (!batchResult.ok) {
    return batchResult;
  }

  return {
    ok: true,
    count: batchResult.ids.length,
    ids: batchResult.ids,
    month: batchResult.primaryMonth,
    duplicateWarnings: batchResult.duplicateWarnings.map((w) => ({
      index: w.index,
      existingExpenseId: w.existingExpenseId,
      message: "Já existia uma despesa com os mesmos dados.",
    })),
  };
}

/**
 * Efetiva a criação de 1 despesa a partir de boleto ou comprovante revisado,
 * delegando para confirmScannedExpensesAction.
 */
export async function confirmScannedExpenseAction(
  input: ConfirmScannedExpenseInput
): Promise<ConfirmScannedExpenseResult> {
  const res = await confirmScannedExpensesAction([input]);
  if (!res.ok) {
    return res;
  }

  const firstDup = res.duplicateWarnings[0];
  return {
    ok: true,
    id: res.ids[0] ?? "",
    ...(firstDup
      ? {
          duplicateWarning: firstDup.message,
          duplicateExpenseId: firstDup.existingExpenseId,
        }
      : {}),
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
