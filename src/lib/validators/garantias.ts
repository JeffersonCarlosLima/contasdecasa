import { z } from "zod";
import { isValidISODate } from "@/lib/warranty/dates";

const isoDate = (msg: string) =>
  z.string({ message: msg }).refine(isValidISODate, { message: msg });

export const saveWarrantySchema = z.object({
  id: z.string().uuid("ID inválido").optional(),
  product: z
    .string({ message: "Informe o produto." })
    .trim()
    .min(1, "Informe o produto.")
    .max(160, "O produto deve ter no máximo 160 caracteres."),
  store: z
    .string({ message: "Informe a loja." })
    .trim()
    .min(1, "Informe a loja.")
    .max(160, "A loja deve ter no máximo 160 caracteres."),
  purchaseDate: isoDate("Informe a data da compra."),
  amountCents: z
    .number({ message: "Informe o valor." })
    .int("Valor deve ser em centavos inteiros.")
    .min(0, "O valor não pode ser negativo.")
    .max(100_000_000_00, "Valor alto demais."),
  warrantyMonths: z
    .number({ message: "Informe o prazo da garantia em meses." })
    .int("O prazo deve ser em meses inteiros.")
    .min(1, "A garantia deve ter ao menos 1 mês.")
    .max(240, "A garantia deve ter no máximo 240 meses."),
  /** Opcional: se vier, substitui o cálculo compra + meses. */
  expiresOn: z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    isoDate("Data de vencimento inválida.").optional(),
  ),
  invoiceNumber: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(60, "Número da NF muito longo.").nullable().optional(),
  ),
  notes: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(1000, "As observações devem ter no máximo 1000 caracteres.").nullable().optional(),
  ),
  ownerMemberId: z.preprocess(
    (v) => (v === "" || v === null || v === undefined || v === "familia" ? null : v),
    z.string().uuid("Dono inválido").nullable().optional(),
  ),
  ocrUsed: z.boolean().optional(),
});
export type SaveWarrantyInput = z.infer<typeof saveWarrantySchema>;

export const warrantyIdSchema = z.object({ id: z.string().uuid("ID inválido") });

export const warrantyFilterSchema = z.enum(["vigentes", "vencendo", "vencidas"]);
export type WarrantyFilter = z.infer<typeof warrantyFilterSchema>;
