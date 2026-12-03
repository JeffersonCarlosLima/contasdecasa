import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { matchReceiptExpenses, type ExpenseMatchCandidate } from "@/lib/ocr/match";
import { parseComprovante } from "@/lib/ocr/parse-comprovante";
import type { ComprovanteScan, IndraOcrResponse } from "@/lib/ocr/types";
import {
  buildReceiptCreateInitialValues,
  canSelectReceiptMatch,
  formatClosedMonthAlert,
  formatFullDatePtBr,
  formatReceiptMethod,
  formatReceiptNotes,
  getMatchConfidenceLabel,
  getReceiptCreateClosedMonthAlert,
  getReceiptMatchFooterState,
  hasReceiptConfidenceWarning,
  isDateInClosedMonth,
  normalizePersonColor,
  normalizeReceiptMembers,
  validateReceiptCreateForm,
} from "./receipt-helpers";

function loadPixFixture(): ComprovanteScan {
  const fixturePath = path.resolve(
    process.cwd(),
    "tests/fixtures/ocr/comprovante-pix.json"
  );
  const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as IndraOcrResponse;
  return parseComprovante({
    pages: raw.pages,
    hasPartialFailure: false,
  });
}

const SAMPLE_CATEGORIES = [
  { id: "cat-1", name: "Alimentação", color: "chart-1" },
  { id: "cat-2", name: "Contas da casa", color: "chart-2" },
];

describe("Passo 2 Comprovante (helpers e casos reais)", () => {
  it("extrai a fixture real comprovante-pix.json e casa com despesas pendentes ordenadas", () => {
    const scan = loadPixFixture();

    expect(scan.amountCents).toBe(15830);
    expect(scan.paidOn).toBe("2026-11-24");
    expect(scan.payee).toBe("PADARIA PAO QUENTE LTDA");
    expect(scan.method).toBe("pix");
    expect(scan.transactionId).toBe("E00000000202611241420abc123def45");
    expect(hasReceiptConfidenceWarning(scan)).toBe(false);
    expect(formatFullDatePtBr(scan.paidOn)).toBe("24/11/2026");
    expect(formatReceiptMethod(scan.method)).toBe("Pix");
    expect(formatReceiptNotes(scan)).toBe(
      "Pix · ID E00000000202611241420abc123def45"
    );

    const candidates: ExpenseMatchCandidate[] = [
      {
        id: "exp-other",
        description: "Supermercado Central",
        amountCents: 15830,
        dueDate: "2026-11-20",
        referenceMonth: "2026-11-01",
        status: "pendente",
        ownerMemberId: "member-2",
        owner: { id: "member-2", displayName: "Lorrane", color: "person-b" },
        category: { id: "cat-1", name: "Alimentação", color: "chart-1" },
        paymentMethod: null,
      },
      {
        id: "exp-padaria",
        description: "Padaria Pao Quente",
        amountCents: 15830,
        dueDate: "2026-11-25",
        referenceMonth: "2026-11-01",
        status: "pendente",
        ownerMemberId: null,
        owner: null,
        category: { id: "cat-1", name: "Alimentação", color: "chart-1" },
        paymentMethod: null,
      },
    ];

    const matches = matchReceiptExpenses(
      {
        amountCents: scan.amountCents!,
        paidOn: scan.paidOn,
        payee: scan.payee,
      },
      candidates,
      { referenceDate: "2026-11-25" }
    );

    expect(matches).toHaveLength(2);
    expect(matches[0]?.id).toBe("exp-padaria");
    expect(matches[0]?.confidence).toBe("alta");
    expect(getMatchConfidenceLabel(matches[0]!.confidence)).toBe(
      "Correspondência alta"
    );
    expect(getMatchConfidenceLabel(matches[1]!.confidence)).toBe(
      "Correspondência baixa"
    );
  });

  it("controla o rodapé e botão primário único para estado com sugestões, sem seleção, pendente e vazio", () => {
    expect(
      getReceiptMatchFooterState({
        hasMatches: true,
        selectedMatchId: null,
        isPaidOnClosed: false,
        isPending: false,
      })
    ).toEqual({
      primaryAction: "mark-paid",
      primaryLabel: "Marcar como paga",
      primaryDisabled: true,
      showSecondaryCreate: true,
    });

    expect(
      getReceiptMatchFooterState({
        hasMatches: true,
        selectedMatchId: "exp-1",
        isPaidOnClosed: false,
        isPending: false,
      })
    ).toEqual({
      primaryAction: "mark-paid",
      primaryLabel: "Marcar como paga",
      primaryDisabled: false,
      showSecondaryCreate: true,
    });

    expect(
      getReceiptMatchFooterState({
        hasMatches: true,
        selectedMatchId: "exp-1",
        isPaidOnClosed: true,
        isPending: false,
      })
    ).toEqual({
      primaryAction: "mark-paid",
      primaryLabel: "Marcar como paga",
      primaryDisabled: true,
      showSecondaryCreate: true,
    });

    expect(
      getReceiptMatchFooterState({
        hasMatches: false,
        selectedMatchId: null,
        isPaidOnClosed: false,
        isPending: false,
      })
    ).toEqual({
      primaryAction: "create-paid",
      primaryLabel: "Criar despesa já paga",
      primaryDisabled: false,
      showSecondaryCreate: false,
    });
  });

  it("detecta baixa confiança (< 0.80), falha parcial e campos ausentes", () => {
    const base = loadPixFixture();

    expect(
      hasReceiptConfidenceWarning({
        ...base,
        confidence: { ...base.confidence, amountCents: 0.79 },
      })
    ).toBe(true);

    expect(
      hasReceiptConfidenceWarning({
        ...base,
        hasPartialFailure: true,
      })
    ).toBe(true);

    expect(
      hasReceiptConfidenceWarning({
        ...base,
        warnings: [
          {
            code: "DATA_AUSENTE",
            field: "paidOn",
            message: "Não foi possível identificar a data do pagamento.",
          },
        ],
      })
    ).toBe(true);
  });

  it("respeita permissões por papel para selecionar despesas parecidas", () => {
    expect(
      canSelectReceiptMatch(
        { owner: { id: "member-2", displayName: "Lorrane", color: "person-b" } },
        { id: "member-1", role: "membro" }
      )
    ).toBe(false);

    expect(
      canSelectReceiptMatch(
        { owner: { id: "member-1", displayName: "Jefferson", color: "person-a" } },
        { id: "member-1", role: "membro" }
      )
    ).toBe(true);

    expect(
      canSelectReceiptMatch({ owner: null }, { id: "member-1", role: "membro" })
    ).toBe(true);

    expect(
      canSelectReceiptMatch(
        { owner: { id: "member-2", displayName: "Lorrane", color: "person-b" } },
        { id: "member-1", role: "admin" }
      )
    ).toBe(true);

    expect(
      canSelectReceiptMatch(
        { owner: { id: "member-2", displayName: "Lorrane", color: "person-b" } },
        { id: "member-1", role: "dono" }
      )
    ).toBe(true);
  });

  it("pré-preenche o subfluxo Criar despesa já paga com Status Pago, Quem pagou = quem escaneou e Data do pagamento", () => {
    const scan = loadPixFixture();

    const initial = buildReceiptCreateInitialValues({
      scan,
      suggestion: {
        categoryId: "cat-2",
        ownerMemberId: "member-2",
        paymentMethodId: "pm-1",
      },
      categories: SAMPLE_CATEGORIES,
      currentMemberId: "member-1",
      today: "2026-11-25",
    });

    expect(initial).toEqual({
      description: "PADARIA PAO QUENTE LTDA",
      amountCents: 15830,
      dueDate: "2026-11-24",
      paidOn: "2026-11-24",
      referenceMonth: "2026-11",
      categoryId: "cat-2",
      ownerMemberId: "member-1",
      paymentMethodId: "pm-1",
      isPaid: true,
      paidByMemberId: "member-1",
      notes: "Pix · ID E00000000202611241420abc123def45",
    });

    // Quando valor for zero e paidOn ausente, abre valor vazio e usa data de hoje
    const fallback = buildReceiptCreateInitialValues({
      scan: {
        ...scan,
        amountCents: 0,
        paidOn: null,
        payee: null,
        method: null,
        transactionId: null,
      },
      suggestion: {
        categoryId: null,
        ownerMemberId: null,
        paymentMethodId: null,
      },
      categories: SAMPLE_CATEGORIES,
      currentMemberId: "member-1",
      today: "2026-11-25",
    });

    expect(fallback.amountCents).toBeNull();
    expect(fallback.dueDate).toBe("2026-11-25");
    expect(fallback.paidOn).toBe("2026-11-25");
    expect(fallback.categoryId).toBe("cat-1");
    expect(fallback.notes).toBe("");
  });

  it("valida valor <= 0, data futura, data inválida e mês fechado em Criar despesa já paga", () => {
    expect(isDateInClosedMonth("2026-10-15", ["2026-10"])).toBe(true);
    expect(isDateInClosedMonth("2026-11-24", ["2026-10"])).toBe(false);
    expect(formatClosedMonthAlert("2026-10-15")).toBe(
      "O mês 10/2026 está fechado. Reabra o mês ou ajuste a data antes de salvar."
    );

    const zeroErrors = validateReceiptCreateForm({
      description: "Padaria",
      amountCents: 0,
      dueDate: "2026-11-24",
      referenceMonth: "2026-11",
      categoryId: "cat-1",
      isPaid: true,
      paidOn: "2026-11-24",
      isInstallment: false,
      installmentCurrent: 1,
      installmentTotal: 2,
      closedMonths: [],
      today: "2026-11-25",
    });
    expect(zeroErrors.amount).toBe("Informe um valor maior que zero.");

    const futureErrors = validateReceiptCreateForm({
      description: "Padaria",
      amountCents: 15830,
      dueDate: "2026-11-24",
      referenceMonth: "2026-11",
      categoryId: "cat-1",
      isPaid: true,
      paidOn: "2026-11-26",
      isInstallment: false,
      installmentCurrent: 1,
      installmentTotal: 2,
      closedMonths: [],
      today: "2026-11-25",
    });
    expect(futureErrors.paidOn).toBe("A data de pagamento não pode ser futura.");

    const closedPaidErrors = validateReceiptCreateForm({
      description: "Padaria",
      amountCents: 15830,
      dueDate: "2026-11-24",
      referenceMonth: "2026-11",
      categoryId: "cat-1",
      isPaid: true,
      paidOn: "2026-10-15",
      isInstallment: false,
      installmentCurrent: 1,
      installmentTotal: 2,
      closedMonths: ["2026-10"],
      today: "2026-11-25",
    });
    expect(closedPaidErrors.paidOn).toBe(
      "O mês 10/2026 está fechado. Reabra o mês ou ajuste a data antes de salvar."
    );

    const closedDueErrors = validateReceiptCreateForm({
      description: "Padaria",
      amountCents: 15830,
      dueDate: "2026-10-24",
      referenceMonth: "2026-10",
      categoryId: "cat-1",
      isPaid: false,
      paidOn: "",
      isInstallment: false,
      installmentCurrent: 1,
      installmentTotal: 2,
      closedMonths: ["2026-10"],
      today: "2026-11-25",
    });
    expect(closedDueErrors.dueDate).toBe(
      "O mês 10/2026 está fechado. Reabra o mês ou ajuste a data antes de salvar."
    );

    expect(
      getReceiptCreateClosedMonthAlert({
        isPaid: true,
        paidOn: "2026-10-15",
        targetMonth: "2026-11",
        closedMonths: ["2026-10"],
      })
    ).toBe(
      "O mês 10/2026 está fechado. Reabra o mês ou ajuste a data antes de salvar."
    );

    expect(
      getReceiptCreateClosedMonthAlert({
        isPaid: false,
        paidOn: "2026-10-15",
        targetMonth: "2026-11",
        closedMonths: ["2026-10"],
      })
    ).toBeNull();
  });

  it("normaliza cores de membros com fallback seguro", () => {
    expect(normalizePersonColor("person-b")).toBe("person-b");
    expect(normalizePersonColor("invalida")).toBe("person-a");

    const normalized = normalizeReceiptMembers([
      {
        id: "m-1",
        displayName: "Jefferson",
        color: "person-c",
        participatesInSplit: true,
        status: "ativo",
      },
      {
        id: "m-2",
        displayName: "Convidado",
        color: "desconhecida",
        participatesInSplit: false,
        status: "ativo",
      },
    ]);

    expect(normalized[0]?.color).toBe("person-c");
    expect(normalized[1]?.color).toBe("person-a");
  });
});
