import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { expenseItems } from "@/db/schema";

export interface CardItemRow {
  id: string;
  purchaseDate: string;
  description: string;
  amountCents: number;
  installmentNumber: number | null;
  installmentTotal: number | null;
  source: string;
}

/** Itens de uma fatura. Sempre filtra por família. */
export async function listCardItems(familyId: string, expenseId: string): Promise<CardItemRow[]> {
  return db
    .select({
      id: expenseItems.id,
      purchaseDate: expenseItems.purchaseDate,
      description: expenseItems.description,
      amountCents: expenseItems.amountCents,
      installmentNumber: expenseItems.installmentNumber,
      installmentTotal: expenseItems.installmentTotal,
      source: expenseItems.source,
    })
    .from(expenseItems)
    .where(
      and(
        eq(expenseItems.familyId, familyId),
        eq(expenseItems.expenseId, expenseId),
        isNull(expenseItems.deletedAt),
      ),
    )
    .orderBy(asc(expenseItems.purchaseDate), asc(expenseItems.createdAt));
}
