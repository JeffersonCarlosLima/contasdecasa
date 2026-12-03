import { date, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { cents, id, timestamps } from "./columns";
import { categories, families, familyMembers } from "./family";
import { expenses } from "./finance";

/**
 * Lançamentos (compras) de uma fatura de cartão. Não são despesas: o total da
 * fatura continua sendo a despesa em `expenses`, então dashboard e fechamento
 * não somam estes itens.
 */
export const expenseItems = pgTable(
  "expense_items",
  {
    id: id(),
    familyId: uuid("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    expenseId: uuid("expense_id")
      .notNull()
      .references(() => expenses.id, { onDelete: "cascade" }),
    /** Data da compra (AAAA-MM-DD). */
    purchaseDate: date("purchase_date", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    /** Centavos com sinal: negativo = estorno/crédito. */
    amountCents: cents("amount_cents").notNull(),
    installmentNumber: integer("installment_number"),
    installmentTotal: integer("installment_total"),
    categoryId: uuid("category_id").references(() => categories.id),
    /** "manual", "ocr" ou "csv". */
    source: text("source").notNull().default("manual"),
    createdByMemberId: uuid("created_by_member_id")
      .notNull()
      .references(() => familyMembers.id),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("expense_items_family_expense_idx").on(t.familyId, t.expenseId)],
);
