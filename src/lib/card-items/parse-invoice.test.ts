import { describe, expect, it } from "vitest";
import { parseInvoiceItems } from "./parse-invoice";

const L = (text: string, conf = 0.99) => ({ text, conf });

describe("parseInvoiceItems", () => {
  it("lê data, descrição e valor na mesma linha", () => {
    const r = parseInvoiceItems([L("15/11 MERCADO LIVRE*ABC 1.234,56")], "2026-12-02");
    expect(r).toEqual([
      expect.objectContaining({
        purchaseDate: "2026-11-15",
        description: "MERCADO LIVRE*ABC",
        amountCents: 123456,
        installmentNumber: null,
        selected: true,
      }),
    ]);
  });

  it("deduz o ano anterior quando o mês é depois do vencimento", () => {
    const r = parseInvoiceItems([L("20/12 LOJA X 10,00")], "2027-01-05");
    expect(r[0]!.purchaseDate).toBe("2026-12-20");
  });

  it("extrai parcela e tira da descrição", () => {
    const r = parseInvoiceItems([L("03/11 MAGAZINE LUIZA PARC 03/10 188,17")], "2026-12-02");
    expect(r[0]).toMatchObject({ description: "MAGAZINE LUIZA", installmentNumber: 3, installmentTotal: 10, amountCents: 18817 });
  });

  it("marca estorno e crédito como negativos", () => {
    const r = parseInvoiceItems([L("05/11 ESTORNO LOJA 50,00"), L("06/11 AJUSTE 20,00 CR"), L("07/11 OUTRO -5,00")], "2026-12-02");
    expect(r.map((x) => x.amountCents)).toEqual([-5000, -2000, -500]);
  });

  it("junta o valor quando vem na linha seguinte", () => {
    const r = parseInvoiceItems([L("10/11 PADARIA"), L("12,50")], "2026-12-02");
    expect(r).toHaveLength(1);
    expect(r[0]!.amountCents).toBe(1250);
  });

  it("não seleciona pagamento, saldo anterior e total; ignora linhas sem data", () => {
    const r = parseInvoiceItems(
      [L("Fatura Bradesco"), L("01/11 PAGAMENTO RECEBIDO 3.000,00"), L("01/11 SALDO ANTERIOR 10,00"), L("02/11 JUROS E ENCARGOS 4,00")],
      "2026-12-02",
    );
    expect(r.map((x) => x.selected)).toEqual([false, false, true]);
  });

  it("sinaliza baixa confiança", () => {
    expect(parseInvoiceItems([L("10/11 PADARIA 12,50", 0.5)], "2026-12-02")[0]!.lowConfidence).toBe(true);
  });

  it("descarta datas inválidas", () => {
    expect(parseInvoiceItems([L("31/02 LOJA 10,00")], "2026-12-02")).toEqual([]);
  });
});
