import "server-only";

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { familyMembers, warranties } from "@/db/schema";
import { todayISO } from "@/lib/dates";
import { warrantyStatus, type WarrantyStatus } from "@/lib/warranty/dates";
import type { WarrantyFilter } from "@/lib/validators/garantias";

export interface WarrantyItem {
  id: string;
  product: string;
  store: string;
  purchaseDate: string;
  amountCents: number;
  warrantyMonths: number;
  expiresOn: string;
  invoiceNumber: string | null;
  notes: string | null;
  status: WarrantyStatus;
  owner: { id: string; displayName: string; color: string } | null;
  createdByMemberId: string;
  /** Nulos quando o arquivo já foi apagado (garantia vencida). */
  fileName: string | null;
  fileMime: string | null;
  hasFile: boolean;
  fileDeleteOn: string | null;
  ocrUsed: boolean;
}

const columns = {
  id: warranties.id,
  product: warranties.product,
  store: warranties.store,
  purchaseDate: warranties.purchaseDate,
  amountCents: warranties.amountCents,
  warrantyMonths: warranties.warrantyMonths,
  expiresOn: warranties.expiresOn,
  invoiceNumber: warranties.invoiceNumber,
  notes: warranties.notes,
  createdByMemberId: warranties.createdByMemberId,
  fileName: warranties.fileName,
  fileMime: warranties.fileMime,
  fileKey: warranties.fileKey,
  fileDeleteOn: warranties.fileDeleteOn,
  ocrUsed: warranties.ocrUsed,
  ownerId: familyMembers.id,
  ownerName: familyMembers.displayName,
  ownerColor: familyMembers.color,
};

type Row = Pick<
  typeof warranties.$inferSelect,
  | "id" | "product" | "store" | "purchaseDate" | "amountCents" | "warrantyMonths" | "expiresOn"
  | "invoiceNumber" | "notes" | "createdByMemberId" | "fileName" | "fileMime" | "fileKey" | "fileDeleteOn" | "ocrUsed"
> & { ownerId: string | null; ownerName: string | null; ownerColor: string | null };

function toItem(r: Row, today: string): WarrantyItem {
  return {
    id: r.id,
    product: r.product,
    store: r.store,
    purchaseDate: r.purchaseDate,
    amountCents: r.amountCents,
    warrantyMonths: r.warrantyMonths,
    expiresOn: r.expiresOn,
    invoiceNumber: r.invoiceNumber,
    notes: r.notes,
    status: warrantyStatus(r.expiresOn, today),
    owner: r.ownerId ? { id: r.ownerId, displayName: r.ownerName!, color: r.ownerColor! } : null,
    createdByMemberId: r.createdByMemberId,
    fileName: r.fileName,
    fileMime: r.fileMime,
    hasFile: r.fileKey !== null,
    fileDeleteOn: r.fileDeleteOn,
    ocrUsed: r.ocrUsed,
  };
}


/** Lista as garantias da família ordenadas por vencimento; filtro por status e busca por produto/loja. */
export async function listWarranties(
  familyId: string,
  opts: { filter?: WarrantyFilter; q?: string } = {},
): Promise<WarrantyItem[]> {
  const today = todayISO();
  const rows = await db
    .select(columns)
    .from(warranties)
    .leftJoin(familyMembers, eq(warranties.ownerMemberId, familyMembers.id))
    .where(
      and(
        eq(warranties.familyId, familyId),
        isNull(warranties.deletedAt),
        opts.q
          ? sql`(${warranties.product} ilike ${"%" + opts.q.replace(/[%_\\]/g, "\\$&") + "%"} or ${warranties.store} ilike ${"%" + opts.q.replace(/[%_\\]/g, "\\$&") + "%"})`
          : undefined,
      ),
    )
    .orderBy(asc(warranties.expiresOn));
  const items = rows.map((r) => toItem(r, today));
  if (!opts.filter) return items;
  const want: WarrantyStatus = opts.filter === "vigentes" ? "vigente" : opts.filter === "vencendo" ? "vencendo" : "vencida";
  // "Vigentes" inclui as que vencem em breve (ainda estão na garantia).
  return items.filter((i) => (want === "vigente" ? i.status !== "vencida" : i.status === want));
}

export async function getWarranty(familyId: string, id: string): Promise<(WarrantyItem & { fileKey: string | null }) | null> {
  const today = todayISO();
  const [row] = await db
    .select(columns)
    .from(warranties)
    .leftJoin(familyMembers, eq(warranties.ownerMemberId, familyMembers.id))
    .where(and(eq(warranties.familyId, familyId), eq(warranties.id, id), isNull(warranties.deletedAt)))
    .limit(1);
  return row ? { ...toItem(row, today), fileKey: row.fileKey } : null;
}

/** Garantias que vencem nos próximos 90 dias (para o card do Dashboard). */
export async function listExpiringWarranties(familyId: string, limit = 3): Promise<{ items: WarrantyItem[]; total: number }> {
  const all = await listWarranties(familyId, { filter: "vencendo" });
  return { items: all.slice(0, limit), total: all.length };
}

