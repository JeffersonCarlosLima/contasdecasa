"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { expenses } from "@/db/schema";
import { assertMonthOpen } from "@/lib/period";
import { requireMember } from "@/lib/session";
import { MAX_WARRANTY_FILE_BYTES, sniffFile } from "@/lib/warranty/file-type";
import { removeWarrantyFile, storeWarrantyFile } from "@/lib/warranty/storage";

export type ReceiptResult = { ok: true } | { ok: false; error: string };

const FILE_ERROR = "Envie um PDF ou uma foto (JPG, PNG ou WebP) de até 10 MB.";

/** Carrega a despesa e confere quem pode mexer: mesma regra de edição das despesas e mês aberto. */
async function loadEditable(
  id: string,
): Promise<{ ok: false; error: string } | { ok: true; existing: typeof expenses.$inferSelect; familyId: string }> {
  const { member, familyId } = await requireMember();
  if (!z.string().uuid().safeParse(id).success) {
    return { ok: false, error: "Despesa não encontrada." };
  }
  const [existing] = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.familyId, familyId), isNull(expenses.deletedAt)))
    .limit(1);
  if (!existing) return { ok: false, error: "Despesa não encontrada." };
  if (member.role === "membro" && existing.ownerMemberId !== null && existing.ownerMemberId !== member.id) {
    return { ok: false, error: "Você só pode alterar despesas próprias ou da Família." };
  }
  try {
    await assertMonthOpen(familyId, existing.referenceMonth);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "O mês desta despesa está fechado." };
  }
  return { ok: true, existing, familyId };
}

/** Anexa (ou substitui) o comprovante de pagamento de uma despesa. */
export async function uploadReceipt(id: string, formData: FormData): Promise<ReceiptResult> {
  const loaded = await loadEditable(id);
  if (!loaded.ok) return loaded;
  const { existing, familyId } = loaded;

  const value = formData.get("file");
  if (!(value instanceof File) || value.size === 0) return { ok: false, error: "Selecione o comprovante." };
  if (value.size > MAX_WARRANTY_FILE_BYTES) return { ok: false, error: FILE_ERROR };
  const buffer = Buffer.from(await value.arrayBuffer());
  // O tipo vem do conteúdo do arquivo, não do nome nem do tipo informado pelo navegador.
  const kind = sniffFile(buffer);
  if (!kind) return { ok: false, error: FILE_ERROR };

  let key: string;
  try {
    key = await storeWarrantyFile(familyId, buffer, kind.ext);
  } catch (error) {
    console.error("Erro ao gravar comprovante:", error);
    return { ok: false, error: "Não foi possível guardar o comprovante. Tente de novo." };
  }

  try {
    await db
      .update(expenses)
      .set({
        receiptKey: key,
        receiptName: value.name.slice(0, 200) || `comprovante.${kind.ext}`,
        receiptMime: kind.mime,
        receiptSize: buffer.length,
        receiptUploadedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(expenses.id, id), eq(expenses.familyId, familyId)));
  } catch (error) {
    await removeWarrantyFile(familyId, key).catch(() => {});
    console.error("Erro ao salvar comprovante:", error);
    return { ok: false, error: "Não foi possível guardar o comprovante. Tente de novo." };
  }

  if (existing.receiptKey) await removeWarrantyFile(familyId, existing.receiptKey).catch(() => {});
  revalidatePath("/despesas");
  return { ok: true };
}

/** Remove o comprovante e apaga o arquivo. */
export async function removeReceipt(id: string): Promise<ReceiptResult> {
  const loaded = await loadEditable(id);
  if (!loaded.ok) return loaded;
  const { existing, familyId } = loaded;
  if (!existing.receiptKey) return { ok: true };

  await db
    .update(expenses)
    .set({ receiptKey: null, receiptName: null, receiptMime: null, receiptSize: null, receiptUploadedAt: null, updatedAt: new Date() })
    .where(and(eq(expenses.id, id), eq(expenses.familyId, familyId)));
  await removeWarrantyFile(familyId, existing.receiptKey).catch(() => {});
  revalidatePath("/despesas");
  return { ok: true };
}
