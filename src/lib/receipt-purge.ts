import "server-only";
import { and, eq, isNotNull, lt } from "drizzle-orm";
import { db } from "@/db";
import { expenses } from "@/db/schema";
import { receiptCutoff, RECEIPT_RETENTION_DAYS } from "@/lib/receipt-retention";
import { removeWarrantyFile } from "@/lib/warranty/storage";

const BATCH = 500;

/**
 * Apaga os arquivos de comprovante anexados há mais de 60 dias e limpa os campos do comprovante.
 * O registro da despesa (valor, status, quem pagou etc.) não é tocado. Se um arquivo não puder ser
 * apagado, a linha fica como está e a próxima rodada tenta de novo.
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
  return { purged, failed };
}
