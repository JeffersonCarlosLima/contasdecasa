"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { familyMembers, warranties } from "@/db/schema";
import { isOcrEnabled, OcrError, scanDocument } from "@/lib/ocr/document-client";
import { requireMember } from "@/lib/session";
import { saveWarrantySchema, warrantyIdSchema } from "@/lib/validators/garantias";
import { warrantyFileDeleteOn } from "@/lib/receipt-retention";
import { todayISO } from "@/lib/dates";
import { addMonths } from "@/lib/warranty/dates";
import { extractInvoice, type ExtractedInvoice } from "@/lib/warranty/extract";
import { MAX_WARRANTY_FILE_BYTES, sniffFile } from "@/lib/warranty/file-type";
import { canManageWarranty } from "@/lib/warranty/permissions";
import { readWarrantyFile, removeWarrantyFile, storeWarrantyFile } from "@/lib/warranty/storage";

export type ScanResult =
  | { ok: true; data: ExtractedInvoice }
  | { ok: false; error: string };

export type SaveResult = { ok: true; id: string } | { ok: false; error: string };
export type DeleteResult = { ok: true } | { ok: false; error: string };

const FILE_ERROR = "Envie um PDF ou uma foto (JPG, PNG ou WebP) de até 10 MB.";

/** Limite simples por usuário: 20 leituras em 10 minutos. */
const scans = new Map<string, number[]>();
function allowScan(userId: string): boolean {
  const now = Date.now();
  const recent = (scans.get(userId) ?? []).filter((t) => now - t < 10 * 60_000);
  if (recent.length >= 20) return false;
  recent.push(now);
  scans.set(userId, recent);
  return true;
}

type Upload = { error: string } | { buffer: Buffer; kind: { mime: string; ext: string }; name: string };

async function readUpload(value: FormDataEntryValue | null): Promise<Upload> {
  if (!(value instanceof File) || value.size === 0) return { error: "Selecione o arquivo da nota fiscal." };
  if (value.size > MAX_WARRANTY_FILE_BYTES) return { error: FILE_ERROR };
  const buffer = Buffer.from(await value.arrayBuffer());
  const kind = sniffFile(buffer);
  if (!kind) return { error: FILE_ERROR };
  return { buffer, kind, name: value.name.slice(0, 200) || `nota.${kind.ext}` };
}

/** Lê a nota com a Indra OCR e devolve campos sugeridos. Não grava nada. */
export async function scanWarrantyFile(formData: FormData): Promise<ScanResult> {
  const { user } = await requireMember();
  if (!isOcrEnabled()) {
    return { ok: false, error: "A leitura automática não está configurada. Preencha à mão." };
  }
  if (!allowScan(user.id)) {
    return { ok: false, error: "Muitas leituras seguidas. Aguarde alguns minutos ou preencha à mão." };
  }
  const file = await readUpload(formData.get("file"));
  if ("error" in file) return { ok: false, error: file.error };
  try {
    const doc = await scanDocument(file.buffer);
    if (doc.lines.length === 0) {
      return { ok: false, error: "Não encontramos texto na nota. Preencha à mão." };
    }
    return { ok: true, data: extractInvoice(doc.lines, doc.text) };
  } catch (err) {
    if (err instanceof OcrError) return { ok: false, error: err.message };
    return { ok: false, error: "Não conseguimos ler a nota. Preencha à mão." };
  }
}

function parseForm(formData: FormData) {
  const num = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" && v.trim() !== "" ? Number(v) : undefined;
  };
  const str = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" ? v : undefined;
  };
  return saveWarrantySchema.safeParse({
    id: str("id") || undefined,
    product: str("product"),
    store: str("store"),
    purchaseDate: str("purchaseDate"),
    amountCents: num("amountCents"),
    warrantyMonths: num("warrantyMonths"),
    expiresOn: str("expiresOn"),
    invoiceNumber: str("invoiceNumber"),
    notes: str("notes"),
    ownerMemberId: str("ownerMemberId"),
    ocrUsed: str("ocrUsed") === "1",
  });
}

export async function saveWarranty(formData: FormData): Promise<SaveResult> {
  const session = await requireMember();
  const parsed = parseForm(formData);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const input = parsed.data;

  // Dono precisa ser membro ativo da mesma família.
  let ownerMemberId: string | null = null;
  if (input.ownerMemberId) {
    const [owner] = await db
      .select({ id: familyMembers.id })
      .from(familyMembers)
      .where(
        and(
          eq(familyMembers.id, input.ownerMemberId),
          eq(familyMembers.familyId, session.familyId),
          eq(familyMembers.status, "ativo"),
        ),
      )
      .limit(1);
    if (!owner) return { ok: false, error: "Dono não encontrado nesta família." };
    ownerMemberId = owner.id;
  }

  const expiresOn = input.expiresOn ?? addMonths(input.purchaseDate, input.warrantyMonths);
  if (expiresOn < input.purchaseDate) {
    return { ok: false, error: "O vencimento não pode ser antes da data da compra." };
  }

  const upload = formData.get("file");
  const hasUpload = upload instanceof File && upload.size > 0;
  const fields = {
    product: input.product,
    store: input.store,
    purchaseDate: input.purchaseDate,
    amountCents: input.amountCents,
    warrantyMonths: input.warrantyMonths,
    expiresOn,
    invoiceNumber: input.invoiceNumber ?? null,
    notes: input.notes ?? null,
    ownerMemberId,
    // Quando o arquivo é apagado: fim da garantia, com ao menos 15 dias de aviso.
    fileDeleteOn: warrantyFileDeleteOn(expiresOn, todayISO()),
  };

  try {
    if (!input.id) {
      const file = await readUpload(upload);
      if ("error" in file) return { ok: false, error: file.error };
      const fileKey = await storeWarrantyFile(session.familyId, file.buffer, file.kind.ext);
      try {
        const [row] = await db
          .insert(warranties)
          .values({
            ...fields,
            familyId: session.familyId,
            createdByMemberId: session.member.id,
            fileKey,
            fileName: file.name,
            fileMime: file.kind.mime,
            fileSize: file.buffer.length,
            ocrUsed: input.ocrUsed ?? false,
          })
          .returning({ id: warranties.id });
        revalidatePath("/garantias");
        revalidatePath("/");
        return { ok: true, id: row!.id };
      } catch (err) {
        await removeWarrantyFile(session.familyId, fileKey);
        throw err;
      }
    }

    const [existing] = await db
      .select()
      .from(warranties)
      .where(and(eq(warranties.id, input.id), eq(warranties.familyId, session.familyId), isNull(warranties.deletedAt)))
      .limit(1);
    if (!existing) return { ok: false, error: "Nota não encontrada." };
    if (!canManageWarranty({ role: session.role, memberId: session.member.id }, existing)) {
      return { ok: false, error: "Só quem lançou a nota ou um administrador pode editá-la." };
    }

    let fileValues = {};
    let newKey: string | null = null;
    if (hasUpload) {
      const file = await readUpload(upload);
      if ("error" in file) return { ok: false, error: file.error };
      newKey = await storeWarrantyFile(session.familyId, file.buffer, file.kind.ext);
      fileValues = { fileKey: newKey, fileName: file.name, fileMime: file.kind.mime, fileSize: file.buffer.length };
    }
    try {
      await db
        .update(warranties)
        .set({ ...fields, ...fileValues })
        .where(and(eq(warranties.id, input.id), eq(warranties.familyId, session.familyId)));
    } catch (err) {
      if (newKey) await removeWarrantyFile(session.familyId, newKey);
      throw err;
    }
    if (newKey && existing.fileKey) await removeWarrantyFile(session.familyId, existing.fileKey);
    revalidatePath("/garantias");
    revalidatePath(`/garantias/${input.id}`);
    revalidatePath("/");
    return { ok: true, id: input.id };
  } catch {
    return { ok: false, error: "Não foi possível salvar a nota. Tente de novo." };
  }
}

export async function deleteWarranty(input: { id: string }): Promise<DeleteResult> {
  const session = await requireMember();
  const parsed = warrantyIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nota não encontrada." };
  const [existing] = await db
    .select()
    .from(warranties)
    .where(and(eq(warranties.id, parsed.data.id), eq(warranties.familyId, session.familyId), isNull(warranties.deletedAt)))
    .limit(1);
  if (!existing) return { ok: false, error: "Nota não encontrada." };
  if (!canManageWarranty({ role: session.role, memberId: session.member.id }, existing)) {
    return { ok: false, error: "Só quem lançou a nota ou um administrador pode excluí-la." };
  }
  try {
    await db.delete(warranties).where(and(eq(warranties.id, existing.id), eq(warranties.familyId, session.familyId)));
    if (existing.fileKey) await removeWarrantyFile(session.familyId, existing.fileKey);
  } catch {
    return { ok: false, error: "Não foi possível excluir a nota. Tente de novo." };
  }
  revalidatePath("/garantias");
  revalidatePath("/");
  return { ok: true };
}

/** Relê o arquivo já guardado com a OCR (botão "Reler com OCR" no detalhe). */
export async function rescanWarranty(input: { id: string }): Promise<ScanResult> {
  const session = await requireMember();
  const parsed = warrantyIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nota não encontrada." };
  if (!isOcrEnabled()) return { ok: false, error: "A leitura automática não está configurada. Preencha à mão." };
  if (!allowScan(session.user.id)) {
    return { ok: false, error: "Muitas leituras seguidas. Aguarde alguns minutos ou preencha à mão." };
  }
  const [row] = await db
    .select({ fileKey: warranties.fileKey })
    .from(warranties)
    .where(and(eq(warranties.id, parsed.data.id), eq(warranties.familyId, session.familyId), isNull(warranties.deletedAt)))
    .limit(1);
  if (!row) return { ok: false, error: "Nota não encontrada." };
  if (!row.fileKey) {
    return { ok: false, error: "O arquivo desta nota já foi apagado. Envie o arquivo de novo para reler." };
  }
  try {
    const doc = await scanDocument(await readWarrantyFile(session.familyId, row.fileKey));
    if (doc.lines.length === 0) return { ok: false, error: "Não encontramos texto na nota. Preencha à mão." };
    return { ok: true, data: extractInvoice(doc.lines, doc.text) };
  } catch (err) {
    if (err instanceof OcrError) return { ok: false, error: err.message };
    return { ok: false, error: "Não conseguimos ler a nota. Preencha à mão." };
  }
}
