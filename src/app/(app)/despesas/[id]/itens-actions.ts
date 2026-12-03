"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { expenseItems, expenses, importMappings, paymentMethods } from "@/db/schema";
import { markDuplicates } from "@/lib/card-items/reconcile";
import { listCardItems } from "@/lib/card-items/queries";
import { parseCsvInvoiceItems, parseInvoiceItems, type ParsedItem } from "@/lib/card-items/parse-invoice";
import type { MappingConfig } from "@/lib/import";
import { isOcrEnabled, OcrError, scanDocument } from "@/lib/ocr/document-client";
import { assertMonthOpen } from "@/lib/period";
import { requireMember } from "@/lib/session";
import {
  cardExpenseIdSchema,
  cardItemIdSchema,
  saveCardItemsSchema,
  updateCardItemSchema,
} from "@/lib/validators/card-items";
import { MAX_WARRANTY_FILE_BYTES, sniffFile } from "@/lib/warranty/file-type";

export type ItemsResult = { ok: true } | { ok: false; error: string };
export type ScanItemsResult =
  | { ok: true; source: "ocr" | "csv"; rows: Array<ParsedItem & { duplicate: boolean }> }
  | { ok: false; needsMapping: true; headers: string[]; sample: string[][] }
  | { ok: false; error: string };

const FILE_ERROR = "Envie um PDF, uma foto (JPG, PNG ou WebP) ou um CSV de até 10 MB.";

function isCsvFile(file: File): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return name.endsWith(".csv") || type === "text/csv" || type === "application/csv" || type === "application/vnd.ms-excel";
}

/** Limite simples por usuário: 10 leituras em 10 minutos (faturas têm várias páginas). */
const scans = new Map<string, number[]>();
function allowScan(userId: string): boolean {
  const now = Date.now();
  const recent = (scans.get(userId) ?? []).filter((t) => now - t < 10 * 60_000);
  if (recent.length >= 10) return false;
  recent.push(now);
  scans.set(userId, recent);
  return true;
}

/** Carrega a despesa de cartão e confere família, tipo da forma, permissão e mês aberto. */
async function loadCardExpense(expenseId: string) {
  const { member, familyId, user } = await requireMember();
  const [row] = await db
    .select({
      id: expenses.id,
      dueDate: expenses.dueDate,
      referenceMonth: expenses.referenceMonth,
      ownerMemberId: expenses.ownerMemberId,
      methodType: paymentMethods.type,
    })
    .from(expenses)
    .leftJoin(paymentMethods, eq(expenses.paymentMethodId, paymentMethods.id))
    .where(and(eq(expenses.id, expenseId), eq(expenses.familyId, familyId), isNull(expenses.deletedAt)))
    .limit(1);
  if (!row) return { ok: false, error: "Despesa não encontrada." } as const;
  if (row.methodType !== "cartao") {
    return { ok: false, error: "Só faturas de cartão de crédito têm itens." } as const;
  }
  if (member.role === "membro" && row.ownerMemberId !== null && row.ownerMemberId !== member.id) {
    return { ok: false, error: "Você só pode alterar os itens das suas faturas ou da Família." } as const;
  }
  try {
    await assertMonthOpen(familyId, row.referenceMonth);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "O mês está fechado para edição." } as const;
  }
  return { ok: true, member, familyId, userId: user.id, expense: row } as const;
}

function refresh(expenseId: string) {
  revalidatePath(`/despesas/${expenseId}`);
}

/** Lê a fatura (PDF/foto via Indra OCR ou CSV pelo parser local) e devolve as linhas para revisão. Não grava nada. */
export async function scanCardInvoice(expenseId: string, formData: FormData): Promise<ScanItemsResult> {
  const parsedId = cardExpenseIdSchema.safeParse(expenseId);
  if (!parsedId.success) return { ok: false, error: "ID inválido." };
  const ctx = await loadCardExpense(parsedId.data);
  if (!ctx.ok) return { ok: false, error: ctx.error };

  const value = formData.get("file");
  if (!(value instanceof File) || value.size === 0) return { ok: false, error: "Selecione o arquivo da fatura." };
  if (value.size > MAX_WARRANTY_FILE_BYTES) return { ok: false, error: FILE_ERROR };
  const buffer = Buffer.from(await value.arrayBuffer());
  const kind = sniffFile(buffer);

  if (!kind) {
    if (!isCsvFile(value)) return { ok: false, error: FILE_ERROR };

    let customMappingConfig: MappingConfig | undefined;
    const rawMappingId = formData.get("mappingId");
    if (typeof rawMappingId === "string" && rawMappingId.trim() !== "") {
      const parsedMapId = cardExpenseIdSchema.safeParse(rawMappingId);
      if (!parsedMapId.success) return { ok: false, error: "Modelo de mapeamento inválido." };
      const [customMapping] = await db
        .select({ config: importMappings.config })
        .from(importMappings)
        .where(and(eq(importMappings.id, parsedMapId.data), eq(importMappings.familyId, ctx.familyId)))
        .limit(1);
      if (!customMapping) return { ok: false, error: "Modelo de mapeamento não encontrado." };
      customMappingConfig = customMapping.config as unknown as MappingConfig;
    }

    const csv = parseCsvInvoiceItems(buffer, customMappingConfig);
    if (!csv.ok) {
      return "needsMapping" in csv
        ? { ok: false, needsMapping: true, headers: csv.headers, sample: csv.sample }
        : { ok: false, error: csv.error };
    }
    const existing = await listCardItems(ctx.familyId, parsedId.data);
    return { ok: true, source: "csv", rows: markDuplicates(existing, csv.items) };
  }

  if (!isOcrEnabled()) {
    return { ok: false, error: "A leitura automática não está configurada. Lance os itens à mão." };
  }
  if (!allowScan(ctx.userId)) {
    return { ok: false, error: "Muitas leituras seguidas. Aguarde alguns minutos ou lance à mão." };
  }

  try {
    const doc = await scanDocument(buffer, 10);
    const parsed = parseInvoiceItems(doc.lines, ctx.expense.dueDate);
    if (parsed.length === 0) {
      return { ok: false, error: "Não encontramos lançamentos na fatura. Lance os itens à mão." };
    }
    const existing = await listCardItems(ctx.familyId, parsedId.data);
    return { ok: true, source: "ocr", rows: markDuplicates(existing, parsed) };
  } catch (err) {
    if (err instanceof OcrError) return { ok: false, error: err.message };
    return { ok: false, error: "Não conseguimos ler a fatura. Lance os itens à mão." };
  }
}

/** Grava itens novos (lançados à mão ou revisados do OCR). */
export async function saveCardItems(input: unknown): Promise<ItemsResult> {
  const parsed = saveCardItemsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { expenseId, source, items } = parsed.data;
  const ctx = await loadCardExpense(expenseId);
  if (!ctx.ok) return { ok: false, error: ctx.error };

  await db.insert(expenseItems).values(
    items.map((i) => ({
      familyId: ctx.familyId,
      expenseId,
      purchaseDate: i.purchaseDate,
      description: i.description,
      amountCents: i.amountCents,
      installmentNumber: i.installmentNumber ?? null,
      installmentTotal: i.installmentTotal ?? null,
      source,
      createdByMemberId: ctx.member.id,
    })),
  );
  refresh(expenseId);
  return { ok: true };
}

async function itemExpenseId(familyId: string, id: string): Promise<string | null> {
  const [row] = await db
    .select({ expenseId: expenseItems.expenseId })
    .from(expenseItems)
    .where(and(eq(expenseItems.id, id), eq(expenseItems.familyId, familyId), isNull(expenseItems.deletedAt)))
    .limit(1);
  return row?.expenseId ?? null;
}

export async function updateCardItem(input: unknown): Promise<ItemsResult> {
  const parsed = updateCardItemSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { familyId } = await requireMember();
  const expenseId = await itemExpenseId(familyId, parsed.data.id);
  if (!expenseId) return { ok: false, error: "Item não encontrado." };
  const ctx = await loadCardExpense(expenseId);
  if (!ctx.ok) return { ok: false, error: ctx.error };
  const i = parsed.data.item;
  await db
    .update(expenseItems)
    .set({
      purchaseDate: i.purchaseDate,
      description: i.description,
      amountCents: i.amountCents,
      installmentNumber: i.installmentNumber ?? null,
      installmentTotal: i.installmentTotal ?? null,
    })
    .where(and(eq(expenseItems.id, parsed.data.id), eq(expenseItems.familyId, ctx.familyId)));
  refresh(expenseId);
  return { ok: true };
}

export async function deleteCardItem(input: unknown): Promise<ItemsResult> {
  const parsed = cardItemIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "ID inválido." };
  const { familyId } = await requireMember();
  const expenseId = await itemExpenseId(familyId, parsed.data.id);
  if (!expenseId) return { ok: false, error: "Item não encontrado." };
  const ctx = await loadCardExpense(expenseId);
  if (!ctx.ok) return { ok: false, error: ctx.error };
  await db
    .update(expenseItems)
    .set({ deletedAt: new Date() })
    .where(and(eq(expenseItems.id, parsed.data.id), eq(expenseItems.familyId, ctx.familyId)));
  refresh(expenseId);
  return { ok: true };
}
