import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/db", () => ({
  db: {
    select: vi.fn(),
  },
}));

vi.mock("@/lib/dates", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/dates")>();
  return {
    ...actual,
    todayISO: vi.fn(() => "2026-11-20"),
  };
});

import { db } from "@/db";
import {
  findMatchingExpenses,
  matchReceiptExpenses,
  normalizeMatchText,
  payeeSimilarity,
  type ExpenseMatchCandidate,
} from "./match";

function makeCandidate(
  overrides: Partial<ExpenseMatchCandidate> & { id: string }
): ExpenseMatchCandidate {
  return {
    description: "Despesa Genérica",
    amountCents: 15000,
    dueDate: "2026-11-15",
    referenceMonth: "2026-11-01",
    status: "pendente",
    ownerMemberId: null,
    deletedAt: null,
    monthClosed: false,
    owner: null,
    category: { id: "cat_1", name: "Moradia", color: "chart-1" },
    paymentMethod: null,
    ...overrides,
  };
}

describe("ocr match", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("normalização e similaridade", () => {
    it("ignora acentos, caixa e pontuação", () => {
      expect(normalizeMatchText("Água & Luz — São João!")).toBe("agua luz sao joao");
      expect(payeeSimilarity("Energisa Tocantins", "ENERGISA TOCANTINS")).toBe(1);
      expect(payeeSimilarity("Supermercado São João", "supermercado sao joao")).toBe(1);
    });

    it("atribui alta similaridade quando um nome contém o outro", () => {
      const sim = payeeSimilarity("Enel", "Conta de Luz Enel SP");
      expect(sim).toBeGreaterThanOrEqual(0.75);
    });
  });

  describe("matchReceiptExpenses (função pura)", () => {
    it("casa despesa idêntica com confiança alta", () => {
      const candidates = [
        makeCandidate({
          id: "exp_1",
          description: "Energisa Tocantins",
          amountCents: 24590,
          dueDate: "2026-11-15",
        }),
        makeCandidate({
          id: "exp_2",
          description: "Internet Fibra",
          amountCents: 24590,
          dueDate: "2026-11-15",
        }),
      ];

      const matches = matchReceiptExpenses(
        { amountCents: 24590, paidOn: "2026-11-14", payee: "ENERGISA TOCANTINS S/A" },
        candidates,
        { referenceDate: "2026-11-20" }
      );

      expect(matches).toHaveLength(2);
      expect(matches[0]?.id).toBe("exp_1");
      expect(matches[0]?.confidence).toBe("alta");
      expect(matches[0]?.dateDiffDays).toBe(1);
      expect(matches[1]?.id).toBe("exp_2");
      expect(matches[1]?.similarity).toBeLessThan(matches[0]!.similarity);
    });

    it("desempata pela proximidade da data quando a similaridade é igual", () => {
      const candidates = [
        makeCandidate({
          id: "exp_longe",
          description: "Energia",
          amountCents: 18000,
          dueDate: "2026-10-15",
        }),
        makeCandidate({
          id: "exp_perto",
          description: "Energia",
          amountCents: 18000,
          dueDate: "2026-11-12",
        }),
      ];

      const matches = matchReceiptExpenses(
        { amountCents: 18000, paidOn: "2026-11-10", payee: "Energia" },
        candidates,
        { referenceDate: "2026-11-20" }
      );

      expect(matches.map((m) => m.id)).toEqual(["exp_perto", "exp_longe"]);
      expect(matches[0]?.dateDiffDays).toBe(2);
      expect(matches[1]?.dateDiffDays).toBe(26);
    });

    it("lida com empate completo mantendo os candidatos empatados de forma determinística", () => {
      const candidates = [
        makeCandidate({
          id: "exp_b",
          description: "Parcela Curso",
          amountCents: 30000,
          dueDate: "2026-11-10",
        }),
        makeCandidate({
          id: "exp_a",
          description: "Parcela Curso",
          amountCents: 30000,
          dueDate: "2026-11-10",
        }),
      ];

      const matches = matchReceiptExpenses(
        { amountCents: 30000, paidOn: "2026-11-10", payee: "Parcela Curso" },
        candidates,
        { referenceDate: "2026-11-20" }
      );

      expect(matches).toHaveLength(2);
      expect(matches[0]?.similarity).toBe(matches[1]?.similarity);
      expect(matches[0]?.dateDiffDays).toBe(matches[1]?.dateDiffDays);
      expect(matches.map((m) => m.id)).toEqual(["exp_a", "exp_b"]);
    });

    it("retorna lista vazia quando nenhum candidato atende aos critérios", () => {
      const candidates = [
        // Valor diferente
        makeCandidate({ id: "exp_val", amountCents: 10001, dueDate: "2026-11-10" }),
        // Já paga
        makeCandidate({ id: "exp_paga", amountCents: 10000, dueDate: "2026-11-10", status: "pago" }),
        // Excluída
        makeCandidate({ id: "exp_del", amountCents: 10000, dueDate: "2026-11-10", deletedAt: new Date() }),
        // Mês fechado
        makeCandidate({ id: "exp_closed", amountCents: 10000, dueDate: "2026-11-10", monthClosed: true }),
        // Fora de ±45 dias (46 dias de diferença)
        makeCandidate({ id: "exp_far", amountCents: 10000, dueDate: "2026-09-25" }),
      ];

      const matches = matchReceiptExpenses(
        { amountCents: 10000, paidOn: "2026-11-10", payee: "Despesa Genérica" },
        candidates,
        { referenceDate: "2026-11-20" }
      );

      expect(matches).toEqual([]);
    });

    it("aceita limite exato de ±45 dias e respeita closedMonths e limit N", () => {
      const candidates = [
        makeCandidate({ id: "exp_45", description: "Loja A", amountCents: 5000, dueDate: "2026-09-26" }),
        makeCandidate({ id: "exp_closed_set", description: "Loja A", amountCents: 5000, dueDate: "2026-10-10", referenceMonth: "2026-10-01" }),
        makeCandidate({ id: "exp_2", description: "Loja A", amountCents: 5000, dueDate: "2026-11-08" }),
        makeCandidate({ id: "exp_1", description: "Loja A", amountCents: 5000, dueDate: "2026-11-10" }),
      ];

      const matches = matchReceiptExpenses(
        { amountCents: 5000, paidOn: "2026-11-10", payee: "Loja A" },
        candidates,
        { limit: 2, closedMonths: new Set(["2026-10"]), referenceDate: "2026-11-20" }
      );

      expect(matches.map((m) => m.id)).toEqual(["exp_1", "exp_2"]);

      // Verifica que 45 dias exatos entra quando limit permite
      const all = matchReceiptExpenses(
        { amountCents: 5000, paidOn: "2026-11-10", payee: "Loja A" },
        candidates,
        { limit: 5, closedMonths: new Set(["2026-10"]), referenceDate: "2026-11-20" }
      );
      expect(all.map((m) => m.id)).toEqual(["exp_1", "exp_2", "exp_45"]);
    });
  });

  describe("findMatchingExpenses (consulta com isolamento e permissão)", () => {
    function mockSelectRows(rows: unknown[]) {
      vi.mocked(db.select).mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          leftJoin: vi.fn().mockReturnValue({
            leftJoin: vi.fn().mockReturnValue({
              leftJoin: vi.fn().mockReturnValue({
                leftJoin: vi.fn().mockReturnValue({
                  where: vi.fn().mockResolvedValue(rows),
                }),
              }),
            }),
          }),
        }),
      } as unknown as ReturnType<typeof db.select>);
    }

    it("filtra mês fechado e restringe membro comum às próprias despesas ou da Família", async () => {
      mockSelectRows([
        {
          expense: {
            id: "exp_own",
            description: "Conta Luz",
            amountCents: 12000,
            dueDate: "2026-11-15",
            referenceMonth: "2026-11-01",
            status: "pendente",
            ownerMemberId: "mem_1",
            deletedAt: null,
          },
          periodClosedAt: null,
          owner: { id: "mem_1", displayName: "Ana", color: "person-a" },
          category: { id: "cat_1", name: "Moradia", color: "chart-1" },
          paymentMethod: null,
        },
        {
          expense: {
            id: "exp_other",
            description: "Conta Luz",
            amountCents: 12000,
            dueDate: "2026-11-15",
            referenceMonth: "2026-11-01",
            status: "pendente",
            ownerMemberId: "mem_2",
            deletedAt: null,
          },
          periodClosedAt: null,
          owner: { id: "mem_2", displayName: "Beto", color: "person-b" },
          category: { id: "cat_1", name: "Moradia", color: "chart-1" },
          paymentMethod: null,
        },
        {
          expense: {
            id: "exp_closed",
            description: "Conta Luz",
            amountCents: 12000,
            dueDate: "2026-10-15",
            referenceMonth: "2026-10-01",
            status: "pendente",
            ownerMemberId: null,
            deletedAt: null,
          },
          periodClosedAt: new Date("2026-11-01T00:00:00Z"),
          owner: null,
          category: { id: "cat_1", name: "Moradia", color: "chart-1" },
          paymentMethod: null,
        },
      ]);

      const matches = await findMatchingExpenses({
        familyId: "fam_A",
        memberId: "mem_1",
        role: "membro",
        receipt: { amountCents: 12000, paidOn: "2026-11-15", payee: "Conta Luz" },
      });

      expect(matches.map((m) => m.id)).toEqual(["exp_own"]);
    });

    it("permite admin enxergar candidatos de outros membros da mesma família", async () => {
      mockSelectRows([
        {
          expense: {
            id: "exp_other",
            description: "Conta Luz",
            amountCents: 12000,
            dueDate: "2026-11-15",
            referenceMonth: "2026-11-01",
            status: "pendente",
            ownerMemberId: "mem_2",
            deletedAt: null,
          },
          periodClosedAt: null,
          owner: { id: "mem_2", displayName: "Beto", color: "person-b" },
          category: { id: "cat_1", name: "Moradia", color: "chart-1" },
          paymentMethod: null,
        },
      ]);

      const matches = await findMatchingExpenses({
        familyId: "fam_A",
        memberId: "mem_1",
        role: "admin",
        receipt: { amountCents: 12000, paidOn: "2026-11-15", payee: "Conta Luz" },
      });

      expect(matches.map((m) => m.id)).toEqual(["exp_other"]);
    });
  });
});
