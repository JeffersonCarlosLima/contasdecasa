import { describe, expect, it } from "vitest";
import { parseComprovante } from "./parse-comprovante";

describe("parseComprovante", () => {
  it("extrai comprovante Pix completo com seções Quem recebeu / Quem pagou e ID E2E", () => {
    const result = parseComprovante({
      lines: [
        { text: "Comprovante de transferência Pix", conf: 0.99 },
        { text: "Valor: R$ 245,90", conf: 0.98 },
        { text: "Data do pagamento: 24/11/2026", conf: 0.97 },
        { text: "Quem recebeu", conf: 0.99 },
        { text: "Nome: MERCADO CENTRAL LTDA", conf: 0.93 },
        { text: "Quem pagou", conf: 0.99 },
        { text: "Nome: MARIA SILVA", conf: 0.95 },
        { text: "ID da transação: E18236120202611241530s00000abc12", conf: 0.91 },
      ],
    });

    expect(result.kind).toBe("comprovante");
    expect(result.amountCents).toBe(24590);
    expect(result.paidOn).toBe("2026-11-24");
    expect(result.payee).toBe("MERCADO CENTRAL LTDA");
    expect(result.payerName).toBe("MARIA SILVA");
    expect(result.transactionId).toBe("E18236120202611241530s00000abc12");
    expect(result.method).toBe("pix");
    expect(result.warnings).toEqual([]);
  });

  it("extrai comprovante de pagamento de boleto com valor na linha seguinte ao rótulo", () => {
    const result = parseComprovante({
      lines: [
        { text: "Comprovante de pagamento de boleto", conf: 0.96 },
        { text: "Favorecido:", conf: 0.95 },
        { text: "SABESP S/A - CNPJ 43.776.517/0001-80", conf: 0.92 },
        { text: "Pago em", conf: 0.94 },
        { text: "10/11/2026", conf: 0.97 },
        { text: "Valor pago", conf: 0.96 },
        { text: "R$ 1.120,05", conf: 0.98 },
        { text: "Autenticação bancária: A98B76C54D32", conf: 0.9 },
      ],
    });

    expect(result.amountCents).toBe(112005);
    expect(result.paidOn).toBe("2026-11-10");
    expect(result.payee).toBe("SABESP S/A");
    expect(result.transactionId).toBe("A98B76C54D32");
    expect(result.method).toBe("boleto");
    expect(result.warnings).toEqual([]);
  });

  it("identifica TED e cartão corretamente", () => {
    const ted = parseComprovante({
      text: "Comprovante TED\nValor da transferência: R$ 500,00\nData: 01/11/2026\nFavorecido: JOAO SOUZA",
    });
    expect(ted.method).toBe("ted");
    expect(ted.amountCents).toBe(50000);

    const card = parseComprovante({
      text: "Pagamento no cartão de crédito\nValor total: R$ 89,90\nData: 02/11/2026\nRecebedor: FARMACIA VIDA",
    });
    expect(card.method).toBe("cartao");
    expect(card.payee).toBe("FARMACIA VIDA");
  });

  it("emite avisos para valor zero, data/beneficiário ausentes, baixa confiança e falha parcial", () => {
    const result = parseComprovante({
      hasPartialFailure: true,
      lines: [
        { text: "Comprovante ilegível", conf: 0.6 },
        { text: "Valor: R$ 0,00", conf: 0.55 },
      ],
    });

    expect(result.amountCents).toBe(0);
    expect(result.paidOn).toBeNull();
    expect(result.payee).toBeNull();
    const codes = result.warnings.map((w) => w.code);
    expect(codes).toContain("VALOR_ZERO");
    expect(codes).toContain("DATA_AUSENTE");
    expect(codes).toContain("BENEFICIARIO_AUSENTE");
    expect(codes).toContain("BAIXA_CONFIANCA");
    expect(codes).toContain("PAGINA_COM_ERRO");
  });
});
