import { describe, expect, it } from "vitest";
import { extractInvoice } from "./extract";

const L = (text: string, conf = 0.99) => ({ text, conf });

const DANFE = [
  L("DANFE"),
  L("Documento Auxiliar da Nota Fiscal Eletrônica"),
  L("Razão Social: MAGAZINE EXEMPLO COMERCIO LTDA"),
  L("CNPJ 12.345.678/0001-90"),
  L("NF-e Nº 000.012.345 Série 1"),
  L("Chave de acesso"),
  L("3524 1112 3456 7800 0190 5500 1000 0123 4510 0001 2345"),
  L("Data de emissão 12/11/2026"),
  L("Código Descrição Qtd Un Valor"),
  L("001234 GELADEIRA FROST FREE 400L 1 UN 2.999,90"),
  L("002 CAIXA DE SOM BLUETOOTH 1 UN 199,00"),
  L("Valor total da nota 3.198,90"),
];

describe("extractInvoice", () => {
  it("lê loja, data, valor, chave e itens de uma NF-e", () => {
    const r = extractInvoice(DANFE);
    expect(r.store).toBe("MAGAZINE EXEMPLO COMERCIO LTDA");
    expect(r.purchaseDate).toBe("2026-11-12");
    expect(r.amountCents).toBe(319890);
    expect(r.invoiceNumber).toBe("35241112345678000190550010000123451000012345");
    expect(r.product).toContain("GELADEIRA FROST FREE");
    expect(r.items).toHaveLength(2);
    expect(r.lowConfidence).toEqual([]);
  });

  it("limpa pontos e zeros do número da NF", () => {
    const r = extractInvoice([L("NF-e Nº 000.012.345 Série 1")]);
    expect(r.invoiceNumber).toBe("12345");
  });

  it("usa o número da NF quando não há chave", () => {
    const r = extractInvoice([L("NFC-e"), L("Loja Teste"), L("Número: 004521"), L("TOTAL R$ 89,90"), L("Emissão 05/10/2026")]);
    expect(r.invoiceNumber).toBe("4521");
    expect(r.amountCents).toBe(8990);
    expect(r.purchaseDate).toBe("2026-10-05");
  });

  it("marca como baixa confiança o valor lido com conf baixa", () => {
    const r = extractInvoice([L("Loja X"), L("Valor total da nota 120,00", 0.6)]);
    expect(r.amountCents).toBe(12000);
    expect(r.lowConfidence).toContain("amountCents");
  });

  it("rejeita data inexistente e devolve nulos sem erro", () => {
    const r = extractInvoice([L("Emissão 31/02/2026")]);
    expect(r.purchaseDate).toBeNull();
    expect(r.amountCents).toBeNull();
  });
});
