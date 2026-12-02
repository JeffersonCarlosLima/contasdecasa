import "server-only";
import { and, eq, isNotNull, lt, lte } from "drizzle-orm";
import { db } from "@/db";
import { expenses, warranties } from "@/db/schema";
import { todayISO } from "@/lib/dates";
import { receiptCutoff, RECEIPT_RETENTION_DAYS } from "@/lib/receipt-retention";
import { removeWarrantyFile } from "@/lib/warranty/storage";

const BATCH = 500;

/**
 * Apaga os arquivos vencidos e limpa os campos do arquivo, deixando só os registros:
 * - comprovantes de despesas anexados há mais de 60 dias;
 * - notas fiscais das garantias cujo `file_delete_on` já chegou (garantia terminada, com aviso prévio).
 * Se um arquivo não puder ser apagado, a linha fica como está e a próxima rodada tenta de novo.
 */
export async function purgeExpiredReceipts(now: Date = new Date()): Promise<{ purged: number; failed: number }> {
  const days = Number(process.env.RECEIPT_RETENTION_DAYS) > 0 ? Number(process.env.RECEIPT_RETENTION_DAYS) : RECEIPT_RETENTION_DAYS;
  const cutoff = receiptCutoff(now, days);

  const rows = await db
    .select({ id: expenses.id, familyId: expenses.familyId, key: expenses.receiptKey })
    .from(expenses)
    .where(and(isNotNull(expenses.receiptKey), lt(expenses.receiptUploadedAt, cutoff)))
    .limit(BATCH);

  let purged = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      if (row.key) await removeWarrantyFile(row.familyId, row.key);
      await db
        .update(expenses)
        .set({ receiptKey: null, receiptName: null, receiptMime: null, receiptSize: null, receiptUploadedAt: null })
        .where(eq(expenses.id, row.id));
      purged++;
    } catch (error) {
      failed++;
      console.error("Não foi possível apagar o comprovante da despesa", row.id, error);
    }
  }

  const today = todayISO(now);
  const old = await db
    .select({ id: warranties.id, familyId: warranties.familyId, key: warranties.fileKey })
    .from(warranties)
    .where(and(isNotNull(warranties.fileKey), lte(warranties.fileDeleteOn, today)))
    .limit(BATCH);

  for (const row of old) {
    try {
      if (row.key) await removeWarrantyFile(row.familyId, row.key);
      await db
        .update(warranties)
        .set({ fileKey: null, fileName: null, fileMime: null, fileSize: null })
        .where(eq(warranties.id, row.id));
      purged++;
    } catch (error) {
      failed++;
      console.error("Não foi possível apagar o arquivo da nota de garantia", row.id, error);
    }
  }
  return { purged, failed };
}
