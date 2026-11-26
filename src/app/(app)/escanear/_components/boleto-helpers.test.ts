import { describe, expect, it } from "vitest";
import type { BoletoScan } from "@/lib/ocr/types";
import {
  applyBulkPatchToDrafts,
  buildBoletoDrafts,
  buildOwnerHint,
  runWithAbort,
  summarizeBoletoDrafts,
  toConfirmScannedExpenseInput,
  validateBoletoDraft,
} from "./boleto-helpers";

function makeBoleto(overrides: Partial<BoletoScan> = {}): BoletoScan {
  return {
    id: "boleto-0-1",
    pageIndex: 0,
    kind: "boleto",
    boletoType: "bancario",
    amountCents: 24890,
    dueDate: "2026-11-18",
    payee: "Companhia de Energia Elétrica",
    payeeDocument: "12345678000199",
    digitableLine: "23793381286008301352856000063307799990000024890",
    barcode: "23797999900000248903381260083013525600006330",
    confidence: { overall: 0.95 },
    warnings: [],
    hasPartialFailure: false,
    ...overrides,
  };
}

describe("boleto-helpers", () => {
  describe("buildBoletoDrafts", () => {
    it("define dono padrão como quem escaneou, marca novos e desmarca duplicatas", () => {
      const b1 = makeBoleto({ id: "b1", pageIndex: 0, payee: "Energia" });
      const b2 = makeBoleto({
        id: "b2",
        pageIndex: 1,
        payee: "Condomínio",
        amountCents: 65000,
        warnings: [
          {
            code: "BAIXA_CONFIANCA",
            field: "dueDate",
            message: "Baixa confiança",
          },
        ],
      });

      const drafts = buildBoletoDrafts({
        items: [b1, b2],
        itemMetaById: {
          b1: {
            id: "b1",
            duplicateExpense: null,
            duplicateWarning: null,
            suggestion: {
              categoryId: "cat-contas",
              ownerMemberId: "mem-jefferson",
              paymentMethodId: null,
            },
          },
          b2: {
            id: "b2",
            duplicateExpense: {
              id: "exp-dup",
              description: "Condomínio",
              amountCents: 65000,
              dueDate: "2026-11-18",
              referenceMonth: "2026-11-01",
            },
            duplicateWarning: "Já existe uma despesa parecida neste mês.",
            suggestion: {
              categoryId: null,
              ownerMemberId: "mem-jefferson",
              paymentMethodId: "pm-inter",
            },
          },
        },
        defaultOwnerMemberId: "mem-jefferson",
        defaultCategoryId: "cat-default",
        fallbackMonth: "2026-11",
      });

      expect(drafts).toHaveLength(2);
      expect(drafts[0]).toMatchObject({
        selected: true,
        ownerMemberId: "mem-jefferson",
        categoryId: "cat-contas",
        paymentMethodId: null,
        hasNeedsReview: false,
        notes: `Linha digitável: ${b1.digitableLine}`,
      });
      expect(drafts[1]).toMatchObject({
        selected: false,
        ownerMemberId: "mem-jefferson",
        categoryId: "cat-default",
        paymentMethodId: "pm-inter",
        hasLowConfidence: true,
        hasNeedsReview: true,
        duplicateWarning: "Já existe uma despesa parecida neste mês.",
      });
    });

    it("deixa valor vazio (null) quando boleto vier zerado ou em aberto", () => {
      const zeroBoleto = makeBoleto({ id: "b0", amountCents: 0, dueDate: null });
      const [draft] = buildBoletoDrafts({
        items: [zeroBoleto],
        itemMetaById: {},
        defaultOwnerMemberId: "mem-1",
        defaultCategoryId: "cat-1",
        fallbackMonth: "2026-11",
      });

      expect(draft?.amountCents).toBeNull();
      expect(draft?.dueDate).toBe("");
      expect(draft?.referenceMonth).toBe("2026-11");
      expect(draft?.hasNeedsReview).toBe(true);
    });
  });

  describe("applyBulkPatchToDrafts", () => {
    it("aplica categoria, dono, pagamento e status a todos respeitando permissão de membro comum", () => {
      const drafts = buildBoletoDrafts({
        items: [makeBoleto({ id: "b1" }), makeBoleto({ id: "b2", pageIndex: 1 })],
        itemMetaById: {},
        defaultOwnerMemberId: "mem-lorrane",
        defaultCategoryId: "cat-1",
      });

      const updatedByMember = applyBulkPatchToDrafts(
        drafts,
        {
          categoryId: "cat-2",
          ownerMemberId: "mem-jefferson", // membro comum não pode atribuir a outro
          paymentMethodId: "pm-1",
          isPaid: true,
        },
        { id: "mem-lorrane", role: "membro" }
      );

      for (const item of updatedByMember) {
        expect(item.categoryId).toBe("cat-2");
        expect(item.ownerMemberId).toBe("mem-lorrane");
        expect(item.paymentMethodId).toBe("pm-1");
        expect(item.isPaid).toBe(true);
        expect(item.paidByMemberId).toBe("mem-lorrane");
      }

      const updatedAsFamily = applyBulkPatchToDrafts(
        updatedByMember,
        { ownerMemberId: null, isPaid: false },
        { id: "mem-lorrane", role: "membro" }
      );

      expect(updatedAsFamily[0]?.ownerMemberId).toBeNull();
      expect(updatedAsFamily[0]?.isPaid).toBe(false);
      expect(updatedAsFamily[0]?.paidByMemberId).toBeNull();
    });
  });

  describe("validateBoletoDraft e summarizeBoletoDrafts", () => {
    it("bloqueia valor zero/nulo, vencimento vazio e mês fechado", () => {
      const [draft] = buildBoletoDrafts({
        items: [makeBoleto({ id: "b1", amountCents: 0, dueDate: "2026-10-10" })],
        itemMetaById: {},
        defaultOwnerMemberId: "mem-1",
        defaultCategoryId: "cat-1",
      });

      const errors = validateBoletoDraft(draft!, new Set(["2026-10"]));
      expect(errors.amount).toBe("Informe um valor maior que zero.");
      expect(errors.closedMonth).toContain("fechado");

      const summary = summarizeBoletoDrafts([draft!], new Set(["2026-10"]));
      expect(summary.canSubmit).toBe(false);
      expect(summary.invalidSelectedCount).toBe(1);
      expect(summary.disabledReason).toContain("precisa de revisão");
    });

    it("calcula total apenas dos itens selecionados e permite envio quando válidos", () => {
      const drafts = buildBoletoDrafts({
        items: [
          makeBoleto({ id: "b1", amountCents: 10000 }),
          makeBoleto({ id: "b2", amountCents: 25000, pageIndex: 1 }),
          makeBoleto({ id: "b3", amountCents: 50000, pageIndex: 2 }),
        ],
        itemMetaById: {
          b3: {
            id: "b3",
            duplicateExpense: {
              id: "exp-3",
              description: "Duplicata",
              amountCents: 50000,
              dueDate: "2026-11-18",
              referenceMonth: "2026-11-01",
            },
            duplicateWarning: "Duplicata",
            suggestion: { categoryId: null, ownerMemberId: "mem-1", paymentMethodId: null },
          },
        },
        defaultOwnerMemberId: "mem-1",
        defaultCategoryId: "cat-1",
      });

      const summary = summarizeBoletoDrafts(drafts, new Set());
      expect(summary.selectedCount).toBe(2);
      expect(summary.totalAmountCents).toBe(35000);
      expect(summary.canSubmit).toBe(true);
      expect(summary.disabledReason).toBeNull();
    });
  });

  describe("toConfirmScannedExpenseInput e buildOwnerHint", () => {
    it("gera payload completo e hint individual ou da família conforme ExpenseForm", () => {
      const [draft] = buildBoletoDrafts({
        items: [makeBoleto({ id: "b1" })],
        itemMetaById: {},
        defaultOwnerMemberId: "mem-j",
        defaultCategoryId: "cat-1",
      });

      const payload = toConfirmScannedExpenseInput(draft!, "mem-j");
      expect(payload).toMatchObject({
        month: "2026-11",
        description: "Companhia de Energia Elétrica",
        amountCents: 24890,
        ownerMemberId: "mem-j",
        dueDate: "2026-11-18",
        sourceKind: "boleto",
      });

      const members = [
        {
          id: "mem-j",
          displayName: "Jefferson",
          color: "person-a" as const,
          participatesInSplit: true,
          status: "ativo",
        },
        {
          id: "mem-l",
          displayName: "Lorrane",
          color: "person-b" as const,
          participatesInSplit: true,
          status: "ativo",
        },
      ];

      expect(
        buildOwnerHint({
          ownerMemberId: "mem-j",
          members,
          defaultSplitRule: "proporcional",
          currentMemberName: "Jefferson",
        })
      ).toBe("Despesa individual de Jefferson. Lançado por Jefferson.");

      expect(
        buildOwnerHint({
          ownerMemberId: null,
          members,
          defaultSplitRule: "proporcional",
          currentMemberName: "Jefferson",
        })
      ).toBe(
        '"Família" divide a despesa entre Jefferson e Lorrane, proporcional ao salário. Lançado por Jefferson.'
      );
    });
  });

  describe("runWithAbort", () => {
    it("resolve imediatamente com aborted=true quando AbortController aborta", async () => {
      const controller = new AbortController();
      const slowOperation = () =>
        new Promise<string>((resolve) => {
          setTimeout(() => resolve("tarde demais"), 5000);
        });

      const promise = runWithAbort(slowOperation, controller.signal);
      controller.abort();

      await expect(promise).resolves.toEqual({ aborted: true });
    });

    it("retorna o valor quando completa antes do abort", async () => {
      const controller = new AbortController();
      const result = await runWithAbort(async () => "ok", controller.signal);
      expect(result).toEqual({ aborted: false, value: "ok" });
    });
  });
});
