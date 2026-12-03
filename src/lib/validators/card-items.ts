import { z } from "zod";
import { isValidISODate } from "@/lib/warranty/dates";

export const cardItemSchema = z
  .object({
    purchaseDate: z
      .string({ message: "Informe a data da compra." })
      .refine(isValidISODate, { message: "Informe a data da compra." }),
    description: z
      .string({ message: "Informe a descrição." })
      .trim()
      .min(1, "Informe a descrição.")
      .max(160, "A descrição deve ter no máximo 160 caracteres."),
    amountCents: z
      .number({ message: "Informe o valor." })
      .int("Valor deve ser em centavos inteiros.")
      .refine((v) => v !== 0, { message: "Informe o valor." })
      .refine((v) => Math.abs(v) <= 100_000_000_00, { message: "Valor alto demais." }),
    installmentNumber: z.number().int().min(1).max(99).nullable().optional(),
    installmentTotal: z.number().int().min(2).max(99).nullable().optional(),
  })
  .refine(
    (v) =>
      (v.installmentNumber == null && v.installmentTotal == null) ||
      (v.installmentNumber != null && v.installmentTotal != null && v.installmentNumber <= v.installmentTotal),
    { message: "Parcela inválida: use, por exemplo, 3 de 10.", path: ["installmentNumber"] },
  );
export type CardItemInput = z.infer<typeof cardItemSchema>;

export const saveCardItemsSchema = z.object({
  expenseId: z.string().uuid("ID inválido"),
  source: z.enum(["manual", "ocr", "csv"]),
  items: z.array(cardItemSchema).min(1, "Marque ao menos um item.").max(500, "No máximo 500 itens por vez."),
});

export const cardExpenseIdSchema = z.string().uuid("ID inválido");

export const updateCardItemSchema = z.object({
  id: z.string().uuid("ID inválido"),
  item: cardItemSchema,
});

export const cardItemIdSchema = z.object({ id: z.string().uuid("ID inválido") });
