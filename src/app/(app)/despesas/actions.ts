"use server";

import { and, eq, gt, gte, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { expenses, recurringExpenses } from "@/db/schema";
import { futureInstallments, futureRecurrences } from "@/lib/calc/installments";
import { todayISO } from "@/lib/dates";
import { assertMonthOpen, toMonthDate } from "@/lib/period";
import { requireMember } from "@/lib/session";
import {
  deleteExpenseSchema,
  markPaidSchema,
  saveExpenseSchema,
  type DeleteExpenseInput,
  type MarkPaidInput,
  type SaveExpenseInput,
  type SaveExpenseOutput,
} from "@/lib/validators/despesas";

export type ActionResult<T = Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

/** Se o usuário alterou o total de parcelas de uma compra já parcelada, estende ou encurta a série. */
async function resizeInstallmentGroup(args: {
  existing: typeof expenses.$inferSelect;
  newTotal: number | null;
  familyId: string;
  memberId: string;
  data: { dueDate: string; description: string; amountCents: number; categoryId: string; ownerMemberId?: string | null; paymentMethodId?: string | null; notes?: string | null };
}) {
  const { existing, newTotal, familyId, memberId, data } = args;
  if (!existing.installmentGroupId || !existing.installmentNumber || !newTotal) return;
  if (newTotal === existing.installmentTotal) return;

  const group = and(
    eq(expenses.familyId, familyId),
    eq(expenses.installmentGroupId, existing.installmentGroupId),
    isNull(expenses.deletedAt)
  );
  const rows = await db.select().from(expenses).where(group);
  const maxNumber = rows.reduce((mx, r) => Math.max(mx, r.installmentNumber ?? 0), 0);

  await db.update(expenses).set({ installmentTotal: newTotal, updatedAt: new Date() }).where(group);

  if (newTotal < maxNumber) {
    await db
      .update(expenses)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(group, gt(expenses.installmentNumber, newTotal)));
  } else if (newTotal > maxNumber) {
    const last = rows.find((r) => r.installmentNumber === maxNumber);
    const lastDue = last?.dueDate ?? data.dueDate;
    const more = futureInstallments({ dueDate: lastDue, current: maxNumber, total: newTotal });
    if (more.length > 0) {
      await db.insert(expenses).values(
        more.map((fut) => ({
          familyId,
          referenceMonth: fut.referenceMonth,
          dueDate: fut.dueDate,
          description: existing.description,
          amountCents: existing.amountCents,
          categoryId: existing.categoryId,
          ownerMemberId: existing.ownerMemberId,
          createdByMemberId: memberId,
          paymentMethodId: existing.paymentMethodId,
          status: "pendente" as const,
          installmentGroupId: existing.installmentGroupId,
          installmentNumber: fut.number,
          installmentTotal: newTotal,
          notes: existing.notes,
        }))
      );
    }
  }
}

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface PersistExpenseParams {
  familyId: string;
  memberId: string;
  data: SaveExpenseOutput;
  paidAtOverride?: Date | null;
  fingerprint?: string | null;
}

/**
 * Helper compartilhado de criação de despesa (simples, parcelada ou recorrente) dentro
 * de uma transação já autenticada e validada. Usado por saveExpense e saveExpensesBatch.
 */
async function insertExpenseInTx(
  tx: DbTransaction,
  params: PersistExpenseParams
): Promise<string> {
  const { familyId, memberId, data, paidAtOverride, fingerprint } = params;
  const referenceMonthDate = toMonthDate(data.month);
  const effectivePaidAt = data.paid ? (paidAtOverride ?? new Date()) : null;
  const effectivePaidBy = data.paid ? (data.paidByMemberId || memberId) : null;

  let recurringId: string | null = null;

  // Modelo recorrente em recurring_expenses
  if (data.recurring) {
    const dueDay = Number(data.dueDate.slice(8, 10));
    const [rec] = await tx
      .insert(recurringExpenses)
      .values({
        familyId,
        description: data.description,
        amountCents: data.amountCents,
        categoryId: data.categoryId,
        ownerMemberId: data.ownerMemberId ?? null,
        paymentMethodId: data.paymentMethodId ?? null,
        dueDay,
        active: true,
      })
      .returning();

    if (rec) {
      recurringId = rec.id;
    }
  }

  // Compra parcelada
  if (data.installment) {
    const installmentGroupId = crypto.randomUUID();
    let createdExpenseId = "";

    const [curr] = await tx
      .insert(expenses)
      .values({
        familyId,
        referenceMonth: referenceMonthDate,
        description: data.description,
        amountCents: data.amountCents,
        categoryId: data.categoryId,
        ownerMemberId: data.ownerMemberId ?? null,
        createdByMemberId: memberId,
        paymentMethodId: data.paymentMethodId ?? null,
        dueDate: data.dueDate,
        status: data.paid ? "pago" : "pendente",
        paidAt: effectivePaidAt,
        paidByMemberId: effectivePaidBy,
        installmentGroupId,
        installmentNumber: data.installment.current,
        installmentTotal: data.installment.total,
        recurringId,
        fingerprint: fingerprint ?? null,
        notes: data.notes ?? null,
      })
      .returning();

    if (curr) {
      createdExpenseId = curr.id;
    }

    if (data.installment.current < data.installment.total) {
      const futureList = futureInstallments({
        dueDate: data.dueDate,
        current: data.installment.current,
        total: data.installment.total,
      });

      if (futureList.length > 0) {
        await tx.insert(expenses).values(
          futureList.map((fut) => ({
            familyId,
            referenceMonth: fut.referenceMonth,
            dueDate: fut.dueDate,
            description: data.description,
            amountCents: data.amountCents,
            categoryId: data.categoryId,
            ownerMemberId: data.ownerMemberId ?? null,
            createdByMemberId: memberId,
            paymentMethodId: data.paymentMethodId ?? null,
            status: "pendente" as const,
            installmentGroupId,
            installmentNumber: fut.number,
            installmentTotal: data.installment!.total,
            notes: data.notes ?? null,
          }))
        );
      }
    }

    return createdExpenseId;
  }

  // Despesa única normal
  const [single] = await tx
    .insert(expenses)
    .values({
      familyId,
      referenceMonth: referenceMonthDate,
      description: data.description,
      amountCents: data.amountCents,
      categoryId: data.categoryId,
      ownerMemberId: data.ownerMemberId ?? null,
      createdByMemberId: memberId,
      paymentMethodId: data.paymentMethodId ?? null,
      dueDate: data.dueDate,
      status: data.paid ? "pago" : "pendente",
      paidAt: effectivePaidAt,
      paidByMemberId: effectivePaidBy,
      recurringId,
      fingerprint: fingerprint ?? null,
      notes: data.notes ?? null,
    })
    .returning();

  // Recorrente: já lança nos meses seguintes (12 meses à frente)
  if (recurringId) {
    await tx.insert(expenses).values(
      futureRecurrences({ dueDate: data.dueDate }).map((fut) => ({
        familyId,
        referenceMonth: fut.referenceMonth,
        dueDate: fut.dueDate,
        description: data.description,
        amountCents: data.amountCents,
        categoryId: data.categoryId,
        ownerMemberId: data.ownerMemberId ?? null,
        createdByMemberId: memberId,
        paymentMethodId: data.paymentMethodId ?? null,
        status: "pendente" as const,
        recurringId,
        notes: data.notes ?? null,
      }))
    );
  }

  return single?.id ?? "";
}

export interface SaveExpenseBatchItemInput extends SaveExpenseInput {
  paidOn?: string | null;
  fingerprint?: string | null;
}

export interface BatchDuplicateWarning {
  index: number;
  existingExpenseId: string;
}

export async function saveExpensesBatch(
  items: SaveExpenseBatchItemInput[]
): Promise<
  ActionResult<{
    ids: string[];
    primaryMonth: string;
    duplicateWarnings: BatchDuplicateWarning[];
  }>
> {
  const { member, familyId } = await requireMember();

  if (!Array.isArray(items) || items.length === 0) {
    return {
      ok: false,
      error: "Selecione ao menos uma despesa para lançar.",
    };
  }

  const batchItemSchema = saveExpenseSchema.extend({
    paidOn: z.preprocess(
      (val) => (val === "" || val === null || val === undefined ? undefined : val),
      z
        .string({ message: "Data de pagamento inválida." })
        .refine(isValidIsoCalendarDate, "Data de pagamento inválida.")
        .refine((val) => val <= todayISO(), "A data de pagamento não pode ser futura.")
        .optional()
    ),
    fingerprint: z.string().trim().min(1).nullable().optional(),
  });

  const validatedItems: Array<{
    data: SaveExpenseOutput;
    paidAtOverride: Date | null;
    fingerprint: string | null;
  }> = [];

  for (let i = 0; i < items.length; i += 1) {
    const parsed = batchItemSchema.safeParse(items[i]);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? `Dados inválidos no item ${i + 1}.`,
      };
    }

    const { paidOn, fingerprint, ...data } = parsed.data;

    if (data.id) {
      return {
        ok: false,
        error: "Criação em lote não aceita edição de despesa existente.",
      };
    }

    if (member.role === "membro") {
      if (data.ownerMemberId !== null && data.ownerMemberId !== member.id) {
        return {
          ok: false,
          error: "Você só pode lançar ou alterar despesas próprias ou da Família.",
        };
      }
    }

    validatedItems.push({
      data,
      paidAtOverride: data.paid && paidOn ? new Date(`${paidOn}T12:00:00Z`) : null,
      fingerprint: fingerprint ?? null,
    });
  }

  // Valida todos os meses afetados (competência e data de pagamento) antes de abrir a transação
  const monthsToCheck = new Set<string>();
  for (let i = 0; i < validatedItems.length; i += 1) {
    const item = validatedItems[i]!;
    monthsToCheck.add(toMonthDate(item.data.month));
    const rawPaidOn = items[i]?.paidOn;
    if (item.data.paid && typeof rawPaidOn === "string" && rawPaidOn.trim() !== "") {
      monthsToCheck.add(toMonthDate(rawPaidOn));
    }
  }

  try {
    for (const monthDate of monthsToCheck) {
      await assertMonthOpen(familyId, monthDate);
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "O mês está fechado para edição.",
    };
  }

  const candidateFps = Array.from(
    new Set(
      validatedItems
        .map((item) => item.fingerprint)
        .filter((fp): fp is string => Boolean(fp))
    )
  );

  try {
    const result = await db.transaction(async (tx) => {
      const existingFpMap = new Map<string, string>();
      if (candidateFps.length > 0) {
        const existingRows = await tx
          .select({ id: expenses.id, fingerprint: expenses.fingerprint })
          .from(expenses)
          .where(
            and(
              eq(expenses.familyId, familyId),
              inArray(expenses.fingerprint, candidateFps),
              isNull(expenses.deletedAt)
            )
          );

        for (const row of existingRows) {
          if (row.fingerprint) {
            existingFpMap.set(row.fingerprint, row.id);
          }
        }
      }

      const ids: string[] = [];
      const duplicateWarnings: BatchDuplicateWarning[] = [];
      const monthCounts = new Map<string, number>();

      for (let i = 0; i < validatedItems.length; i += 1) {
        const item = validatedItems[i]!;
        let fpToSave = item.fingerprint;

        if (fpToSave) {
          const existingId = existingFpMap.get(fpToSave);
          if (existingId) {
            duplicateWarnings.push({ index: i, existingExpenseId: existingId });
            fpToSave = null;
          }
        }

        const createdId = await insertExpenseInTx(tx, {
          familyId,
          memberId: member.id,
          data: item.data,
          paidAtOverride: item.paidAtOverride,
          fingerprint: fpToSave,
        });

        ids.push(createdId);
        if (fpToSave && createdId) {
          existingFpMap.set(fpToSave, createdId);
        }

        const monthKey = toMonthDate(item.data.month).slice(0, 7);
        monthCounts.set(monthKey, (monthCounts.get(monthKey) ?? 0) + 1);
      }

      const sortedMonths = Array.from(monthCounts.entries()).sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0]);
      });

      return {
        ids,
        primaryMonth: sortedMonths[0]?.[0] ?? validatedItems[0]!.data.month.slice(0, 7),
        duplicateWarnings,
      };
    });

    return {
      ok: true,
      ...result,
    };
  } catch (error) {
    console.error("Erro ao salvar lote de despesas:", error);
    return {
      ok: false,
      error: "Ocorreu um erro ao salvar as despesas.",
    };
  }
}

export async function saveExpense(
  input: SaveExpenseInput,
  overrideScope?: "esta" | "proximas"
): Promise<ActionResult<{ id: string }>> {
  const { member, familyId } = await requireMember();

  const parsed = saveExpenseSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Dados inválidos para despesa.",
    };
  }

  const data = parsed.data;
  const scope = overrideScope ?? data.scope ?? "esta";

  // 1. Checagem de mês aberto
  try {
    await assertMonthOpen(familyId, data.month);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "O mês está fechado para edição.",
    };
  }

  // 2. Permissão de membro comum: só lança próprias ou da Família (ownerMemberId: null)
  if (member.role === "membro") {
    if (data.ownerMemberId !== null && data.ownerMemberId !== member.id) {
      return {
        ok: false,
        error: "Você só pode lançar ou alterar despesas próprias ou da Família.",
      };
    }
  }

  const referenceMonthDate = toMonthDate(data.month);

  try {
    // 3. Edição
    if (data.id) {
      const [existing] = await db
        .select()
        .from(expenses)
        .where(
          and(
            eq(expenses.id, data.id),
            eq(expenses.familyId, familyId),
            isNull(expenses.deletedAt)
          )
        )
        .limit(1);

      if (!existing) {
        return { ok: false, error: "Despesa não encontrada." };
      }

      if (member.role === "membro") {
        if (existing.ownerMemberId !== null && existing.ownerMemberId !== member.id) {
          return {
            ok: false,
            error: "Você só pode lançar ou alterar despesas próprias ou da Família.",
          };
        }
      }

      // Se for parcelada e scope === 'proximas'
      if (scope === "proximas" && existing.installmentGroupId && existing.installmentNumber) {
        await db
          .update(expenses)
          .set({
            description: data.description,
            amountCents: data.amountCents,
            categoryId: data.categoryId,
            ownerMemberId: data.ownerMemberId ?? null,
            paymentMethodId: data.paymentMethodId ?? null,
            notes: data.notes ?? null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(expenses.familyId, familyId),
              eq(expenses.installmentGroupId, existing.installmentGroupId),
              gte(expenses.installmentNumber, existing.installmentNumber),
              isNull(expenses.deletedAt)
            )
          );

        // Atualiza a parcela atual com seus campos específicos (vencimento, status, pago)
        await db
          .update(expenses)
          .set({
            dueDate: data.dueDate,
            referenceMonth: referenceMonthDate,
            status: data.paid ? "pago" : "pendente",
            paidAt: data.paid ? (existing.paidAt || new Date()) : null,
            paidByMemberId: data.paid ? (data.paidByMemberId || member.id) : null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(expenses.id, data.id),
              eq(expenses.familyId, familyId)
            )
          );

        await resizeInstallmentGroup({
          existing,
          newTotal: data.installment?.total ?? null,
          familyId,
          memberId: member.id,
          data,
        });
        return { ok: true, id: data.id };
      }

      // Despesa avulsa que virou parcelada na edição: vira a parcela atual e gera as futuras
      if (data.installment && !existing.installmentGroupId) {
        const inst = data.installment;
        const installmentGroupId = crypto.randomUUID();

        await db.transaction(async (tx) => {
          await tx
            .update(expenses)
            .set({
              description: data.description,
              amountCents: data.amountCents,
              categoryId: data.categoryId,
              ownerMemberId: data.ownerMemberId ?? null,
              paymentMethodId: data.paymentMethodId ?? null,
              dueDate: data.dueDate,
              referenceMonth: referenceMonthDate,
              status: data.paid ? "pago" : "pendente",
              paidAt: data.paid ? (existing.paidAt || new Date()) : null,
              paidByMemberId: data.paid ? (data.paidByMemberId || member.id) : null,
              installmentGroupId,
              installmentNumber: inst.current,
              installmentTotal: inst.total,
              notes: data.notes ?? null,
              updatedAt: new Date(),
            })
            .where(and(eq(expenses.id, data.id!), eq(expenses.familyId, familyId)));

          if (inst.current < inst.total) {
            const futureList = futureInstallments({
              dueDate: data.dueDate,
              current: inst.current,
              total: inst.total,
            });

            if (futureList.length > 0) {
              await tx.insert(expenses).values(
                futureList.map((fut) => ({
                  familyId,
                  referenceMonth: fut.referenceMonth,
                  dueDate: fut.dueDate,
                  description: data.description,
                  amountCents: data.amountCents,
                  categoryId: data.categoryId,
                  ownerMemberId: data.ownerMemberId ?? null,
                  createdByMemberId: member.id,
                  paymentMethodId: data.paymentMethodId ?? null,
                  status: "pendente" as const,
                  installmentGroupId,
                  installmentNumber: fut.number,
                  installmentTotal: inst.total,
                  notes: data.notes ?? null,
                }))
              );
            }
          }
        });

        return { ok: true, id: data.id };
      }

      // Despesa avulsa que virou recorrente na edição: cria o modelo e lança nos meses seguintes
      if (data.recurring && !data.installment && !existing.installmentGroupId && !existing.recurringId) {
        await db.transaction(async (tx) => {
          const [rec] = await tx
            .insert(recurringExpenses)
            .values({
              familyId,
              description: data.description,
              amountCents: data.amountCents,
              categoryId: data.categoryId,
              ownerMemberId: data.ownerMemberId ?? null,
              paymentMethodId: data.paymentMethodId ?? null,
              dueDay: Number(data.dueDate.slice(8, 10)),
              active: true,
            })
            .returning();
          const recurringId = rec?.id ?? null;

          await tx
            .update(expenses)
            .set({
              description: data.description,
              amountCents: data.amountCents,
              categoryId: data.categoryId,
              ownerMemberId: data.ownerMemberId ?? null,
              paymentMethodId: data.paymentMethodId ?? null,
              dueDate: data.dueDate,
              referenceMonth: referenceMonthDate,
              status: data.paid ? "pago" : "pendente",
              paidAt: data.paid ? (existing.paidAt || new Date()) : null,
              paidByMemberId: data.paid ? (data.paidByMemberId || member.id) : null,
              recurringId,
              notes: data.notes ?? null,
              updatedAt: new Date(),
            })
            .where(and(eq(expenses.id, data.id!), eq(expenses.familyId, familyId)));

          if (recurringId) {
            await tx.insert(expenses).values(
              futureRecurrences({ dueDate: data.dueDate }).map((fut) => ({
                familyId,
                referenceMonth: fut.referenceMonth,
                dueDate: fut.dueDate,
                description: data.description,
                amountCents: data.amountCents,
                categoryId: data.categoryId,
                ownerMemberId: data.ownerMemberId ?? null,
                createdByMemberId: member.id,
                paymentMethodId: data.paymentMethodId ?? null,
                status: "pendente" as const,
                recurringId,
                notes: data.notes ?? null,
              }))
            );
          }
        });

        return { ok: true, id: data.id };
      }

      // Edição simples ("esta")
      await db
        .update(expenses)
        .set({
          description: data.description,
          amountCents: data.amountCents,
          categoryId: data.categoryId,
          ownerMemberId: data.ownerMemberId ?? null,
          paymentMethodId: data.paymentMethodId ?? null,
          dueDate: data.dueDate,
          referenceMonth: referenceMonthDate,
          status: data.paid ? "pago" : "pendente",
          paidAt: data.paid ? (existing.paidAt || new Date()) : null,
          paidByMemberId: data.paid ? (data.paidByMemberId || member.id) : null,
          notes: data.notes ?? null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(expenses.id, data.id),
            eq(expenses.familyId, familyId)
          )
        );

      await resizeInstallmentGroup({
        existing,
        newTotal: data.installment?.total ?? null,
        familyId,
        memberId: member.id,
        data,
      });
      return { ok: true, id: data.id };
    }

    // 4. Criação
    const createdExpenseId = await db.transaction((tx) =>
      insertExpenseInTx(tx, {
        familyId,
        memberId: member.id,
        data,
      })
    );

    return { ok: true, id: createdExpenseId };
  } catch (error) {
    console.error("Erro ao salvar despesa:", error);
    return { ok: false, error: "Ocorreu um erro ao salvar a despesa." };
  }
}

export async function deleteExpense(
  idOrInput: string | DeleteExpenseInput,
  overrideScope?: "esta" | "proximas"
): Promise<ActionResult> {
  const { member, familyId } = await requireMember();

  const raw = typeof idOrInput === "string" ? { id: idOrInput } : idOrInput;
  const parsed = deleteExpenseSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "ID inválido para exclusão.",
    };
  }

  const { id } = parsed.data;
  const scope = overrideScope ?? parsed.data.scope ?? "esta";

  const [existing] = await db
    .select()
    .from(expenses)
    .where(
      and(
        eq(expenses.id, id),
        eq(expenses.familyId, familyId),
        isNull(expenses.deletedAt)
      )
    )
    .limit(1);

  if (!existing) {
    return { ok: false, error: "Despesa não encontrada ou já excluída." };
  }

  // Permissão de membro
  if (member.role === "membro") {
    if (existing.ownerMemberId !== null && existing.ownerMemberId !== member.id) {
      return {
        ok: false,
        error: "Você só pode excluir despesas próprias ou da Família.",
      };
    }
  }

  // Mês aberto
  try {
    await assertMonthOpen(familyId, existing.referenceMonth);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "O mês desta despesa está fechado.",
    };
  }

  try {
    if (scope === "proximas" && existing.installmentGroupId && existing.installmentNumber) {
      await db
        .update(expenses)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(expenses.familyId, familyId),
            eq(expenses.installmentGroupId, existing.installmentGroupId),
            gte(expenses.installmentNumber, existing.installmentNumber),
            isNull(expenses.deletedAt)
          )
        );

      return { ok: true };
    }

    await db
      .update(expenses)
      .set({
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenses.id, id),
          eq(expenses.familyId, familyId)
        )
      );

    return { ok: true };
  } catch (error) {
    console.error("Erro ao excluir despesa:", error);
    return { ok: false, error: "Ocorreu um erro ao excluir a despesa." };
  }
}

export type MarkPaidWithDateInput = MarkPaidInput & {
  paidOn?: string | null;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const markPaidWithDateSchema = markPaidSchema.extend({
  paidOn: z.preprocess(
    (val) => (val === "" || val === null || val === undefined ? undefined : val),
    z
      .string({ message: "Data de pagamento inválida." })
      .refine(isValidIsoCalendarDate, "Data de pagamento inválida.")
      .refine((val) => val <= todayISO(), "A data de pagamento não pode ser futura.")
      .optional()
  ),
});

export async function markPaid(
  idOrInput: string | MarkPaidWithDateInput
): Promise<ActionResult> {
  const { member, familyId } = await requireMember();

  const raw = typeof idOrInput === "string" ? { id: idOrInput } : idOrInput;
  const parsed = markPaidWithDateSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "ID inválido.",
    };
  }

  const { id, paidOn } = parsed.data;

  const [existing] = await db
    .select()
    .from(expenses)
    .where(
      and(
        eq(expenses.id, id),
        eq(expenses.familyId, familyId),
        isNull(expenses.deletedAt)
      )
    )
    .limit(1);

  if (!existing) {
    return { ok: false, error: "Despesa não encontrada." };
  }

  // Permissão de membro
  if (member.role === "membro") {
    if (existing.ownerMemberId !== null && existing.ownerMemberId !== member.id) {
      return {
        ok: false,
        error: "Você só pode alterar despesas próprias ou da Família.",
      };
    }
  }

  // Mês aberto (da despesa e do pagamento, caso paidOn caia em outro mês)
  try {
    await assertMonthOpen(familyId, existing.referenceMonth);
    if (paidOn) {
      const paidMonthDate = toMonthDate(paidOn);
      if (paidMonthDate !== existing.referenceMonth) {
        await assertMonthOpen(familyId, paidOn);
      }
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "O mês desta despesa está fechado.",
    };
  }

  const paidAt = paidOn ? new Date(`${paidOn}T12:00:00Z`) : new Date();

  try {
    await db
      .update(expenses)
      .set({
        status: "pago",
        paidAt,
        paidByMemberId: member.id,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenses.id, id),
          eq(expenses.familyId, familyId)
        )
      );

    return { ok: true };
  } catch (error) {
    console.error("Erro ao marcar despesa como paga:", error);
    return { ok: false, error: "Ocorreu um erro ao atualizar a despesa." };
  }
}

export async function unmarkPaid(idOrInput: string | MarkPaidInput): Promise<ActionResult> {
  const { member, familyId } = await requireMember();

  const raw = typeof idOrInput === "string" ? { id: idOrInput } : idOrInput;
  const parsed = markPaidSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "ID inválido.",
    };
  }

  const { id } = parsed.data;

  const [existing] = await db
    .select()
    .from(expenses)
    .where(
      and(
        eq(expenses.id, id),
        eq(expenses.familyId, familyId),
        isNull(expenses.deletedAt)
      )
    )
    .limit(1);

  if (!existing) {
    return { ok: false, error: "Despesa não encontrada." };
  }

  // Permissão de membro
  if (member.role === "membro") {
    if (existing.ownerMemberId !== null && existing.ownerMemberId !== member.id) {
      return {
        ok: false,
        error: "Você só pode alterar despesas próprias ou da Família.",
      };
    }
  }

  // Mês aberto
  try {
    await assertMonthOpen(familyId, existing.referenceMonth);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "O mês desta despesa está fechado.",
    };
  }

  try {
    await db
      .update(expenses)
      .set({
        status: "pendente",
        paidAt: null,
        paidByMemberId: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenses.id, id),
          eq(expenses.familyId, familyId)
        )
      );

    return { ok: true };
  } catch (error) {
    console.error("Erro ao desmarcar pagamento da despesa:", error);
    return { ok: false, error: "Ocorreu um erro ao atualizar a despesa." };
  }
}
