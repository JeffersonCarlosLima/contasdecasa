import "server-only";
import { and, eq, isNotNull, isNull, lte } from "drizzle-orm";
import { db } from "@/db";
import { expenses, warranties } from "@/db/schema";
import { todayISO } from "@/lib/dates";
import { addDaysISO, daysUntilISO, FILE_NOTICE_DAYS, RECEIPT_RETENTION_DAYS } from "@/lib/receipt-retention";

export interface FileNotice {
  kind: "comprovante" | "nota";
  /** Despesa ou garantia à qual o arquivo pertence. */
  id: string;
  title: string;
  fileName: string;
  /** Dia em que o arquivo é apagado (YYYY-MM-DD). */
  deleteOn: string;
  daysLeft: number;
  downloadHref: string;
  openHref: string;
}

/** Arquivos (comprovantes e notas de garantia) que serão apagados nos próximos 15 dias. */
export async function listFileNotices(familyId: string, now: Date = new Date()): Promise<FileNotice[]> {
  const today = todayISO(now);
  const limit = addDaysISO(today, FILE_NOTICE_DAYS);

  const receipts = await db
    .select({
      id: expenses.id,
      description: expenses.description,
      name: expenses.receiptName,
      uploadedAt: expenses.receiptUploadedAt,
    })
    .from(expenses)
    .where(and(eq(expenses.familyId, familyId), isNotNull(expenses.receiptKey), isNull(expenses.deletedAt)));

  const notes = await db
    .select({
      id: warranties.id,
      product: warranties.product,
      name: warranties.fileName,
      deleteOn: warranties.fileDeleteOn,
    })
    .from(warranties)
    .where(
      and(
        eq(warranties.familyId, familyId),
        isNotNull(warranties.fileKey),
        isNull(warranties.deletedAt),
        lte(warranties.fileDeleteOn, limit),
      ),
    );

  const items: FileNotice[] = [];
  for (const r of receipts) {
    if (!r.uploadedAt) continue;
    const deleteOn = addDaysISO(todayISO(r.uploadedAt), RECEIPT_RETENTION_DAYS);
    if (deleteOn > limit) continue;
    items.push({
      kind: "comprovante",
      id: r.id,
      title: r.description,
      fileName: r.name ?? "comprovante",
      deleteOn,
      daysLeft: Math.max(0, daysUntilISO(deleteOn, today)),
      downloadHref: `/despesas/${r.id}/comprovante?baixar=1`,
      openHref: `/despesas/${r.id}`,
    });
  }
  for (const n of notes) {
    if (!n.deleteOn) continue;
    items.push({
      kind: "nota",
      id: n.id,
      title: n.product,
      fileName: n.name ?? "nota fiscal",
      deleteOn: n.deleteOn,
      daysLeft: Math.max(0, daysUntilISO(n.deleteOn, today)),
      downloadHref: `/garantias/${n.id}/arquivo?baixar=1`,
      openHref: `/garantias/${n.id}`,
    });
  }
  return items.sort((a, b) => a.deleteOn.localeCompare(b.deleteOn) || a.title.localeCompare(b.title, "pt-BR"));
}
