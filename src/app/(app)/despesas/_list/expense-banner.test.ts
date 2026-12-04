import { describe, expect, it } from "vitest";
import {
  buildExpenseSavedRedirect,
  getExpenseSaveMessage,
  parseExpenseSaveKind,
} from "./expense-banner-utils";

describe("expense-banner-utils", () => {
  it("reconhece apenas tipos válidos de salva", () => {
    expect(parseExpenseSaveKind("criada")).toBe("criada");
    expect(parseExpenseSaveKind("parcelada")).toBe("parcelada");
    expect(parseExpenseSaveKind("recorrente")).toBe("recorrente");
    expect(parseExpenseSaveKind("editada")).toBe("editada");
    expect(parseExpenseSaveKind("excluida")).toBe("excluida");
    expect(parseExpenseSaveKind("outra")).toBeNull();
    expect(parseExpenseSaveKind(undefined)).toBeNull();
  });

  it("gera mensagens de gravação em pt-BR", () => {
    expect(getExpenseSaveMessage("criada")).toBe("Despesa lançada.");
    expect(getExpenseSaveMessage("editada")).toBe("Despesa atualizada.");
    expect(getExpenseSaveMessage("excluida")).toBe("Despesa excluída.");
    expect(getExpenseSaveMessage("recorrente")).toBe("Despesa recorrente lançada.");
    expect(getExpenseSaveMessage("parcelada", 6)).toBe("6 parcelas lançadas.");
    expect(getExpenseSaveMessage("parcelada", 1)).toBe("Despesa lançada.");
  });

  it("monta URL de redirecionamento com query string de feedback", () => {
    expect(
      buildExpenseSavedRedirect({
        month: "2026-12",
        isEdit: false,
        isInstallment: false,
        installmentTotal: 2,
        isRecurring: false,
      })
    ).toBe("/despesas?mes=2026-12&salva=criada");

    expect(
      buildExpenseSavedRedirect({
        month: "2026-12",
        isEdit: false,
        isInstallment: true,
        installmentTotal: 4,
        isRecurring: false,
      })
    ).toBe("/despesas?mes=2026-12&salva=parcelada&parcelas=4");

    expect(
      buildExpenseSavedRedirect({
        month: "2026-12",
        isEdit: false,
        isInstallment: false,
        installmentTotal: 2,
        isRecurring: true,
      })
    ).toBe("/despesas?mes=2026-12&salva=recorrente");

    expect(
      buildExpenseSavedRedirect({
        month: "2026-12",
        isEdit: true,
        isInstallment: false,
        installmentTotal: 2,
        isRecurring: false,
      })
    ).toBe("/despesas?mes=2026-12&salva=editada");
  });
});
