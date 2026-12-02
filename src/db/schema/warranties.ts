import {
  boolean,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { cents, id, timestamps } from "./columns";
import { families, familyMembers } from "./family";

/** Notas fiscais de produtos na garantia. O arquivo fica em volume local (ver `lib/warranty/storage`). */
export const warranties = pgTable(
  "warranties",
  {
    id: id(),
    familyId: uuid("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    product: text("product").notNull(),
    store: text("store").notNull(),
    purchaseDate: date("purchase_date", { mode: "string" }).notNull(),
    /** Centavos inteiros. */
    amountCents: cents("amount_cents").notNull(),
    warrantyMonths: integer("warranty_months").notNull(),
    /** Compra + meses de garantia (YYYY-MM-DD). */
    expiresOn: date("expires_on", { mode: "string" }).notNull(),
    /** Número da NF ou chave de acesso (44 dígitos), só dígitos quando for chave. */
    invoiceNumber: text("invoice_number"),
    notes: text("notes"),
    /** Nulo = da Família (compartilhada). */
    ownerMemberId: uuid("owner_member_id").references(() => familyMembers.id),
    createdByMemberId: uuid("created_by_member_id")
      .notNull()
      .references(() => familyMembers.id),
    /** Nome do arquivo em disco (uuid + extensão), dentro da pasta da família. */
    /** Nulos = o arquivo já foi apagado (garantia vencida); o registro da nota continua. */
    fileKey: text("file_key"),
    fileName: text("file_name"),
    fileMime: text("file_mime"),
    fileSize: integer("file_size"),
    /** Dia em que o arquivo é apagado: o fim da garantia, com ao menos 15 dias de aviso. */
    fileDeleteOn: date("file_delete_on", { mode: "string" }),
    ocrUsed: boolean("ocr_used").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("warranties_family_expires_idx").on(t.familyId, t.expiresOn),
    index("warranties_owner_idx").on(t.ownerMemberId),
  ],
);

export type Warranty = typeof warranties.$inferSelect;
