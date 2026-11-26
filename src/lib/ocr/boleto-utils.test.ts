import { describe, expect, it } from "vitest";
import {
  calcMod10,
  calcMod11Arrecadacao,
  calcMod11Boleto,
  decodeDueFactor,
  encodeDueFactor,
  findDigitableLineCandidates,
  normalizeOcrDigitToken,
  parseArrecadacaoDigitableLine,
  parseBancarioDigitableLine,
  parseBarcode,
  parseBrlStringToCents,
  parseDigitableLine,
  parsePtBrDateToIso,
} from "./boleto-utils";

/** Gera linha digitável bancária de 47 dígitos com todos os DVs válidos. */
export function buildValidBancarioLine(params: {
  bank?: string;
  currency?: string;
  factor: string;
  amount10: string;
  campoLivre25?: string;
}): string {
  const bank = params.bank ?? "237";
  const currency = params.currency ?? "9";
  const free = params.campoLivre25 ?? "0123456789012345678901234";

  const barcodeWithoutDv = `${bank}${currency}${params.factor}${params.amount10}${free}`;
  const dvGeral = calcMod11Boleto(barcodeWithoutDv);

  const c1Data = `${bank}${currency}${free.slice(0, 5)}`;
  const dv1 = calcMod10(c1Data);

  const c2Data = free.slice(5, 15);
  const dv2 = calcMod10(c2Data);

  const c3Data = free.slice(15, 25);
  const dv3 = calcMod10(c3Data);

  return `${c1Data}${dv1}${c2Data}${dv2}${c3Data}${dv3}${dvGeral}${params.factor}${params.amount10}`;
}

/** Gera linha digitável de arrecadação de 48 dígitos com DVs válidos. */
export function buildValidArrecadacaoLine(params: {
  segmento?: string;
  identificadorValor: "6" | "7" | "8" | "9";
  amount11: string;
  empresa4?: string;
  campoLivre25?: string;
}): string {
  const segmento = params.segmento ?? "3";
  const empresa = params.empresa4 ?? "0015";
  const free = params.campoLivre25 ?? "1234567890123456789012345";
  const calcDv =
    params.identificadorValor === "6" || params.identificadorValor === "7"
      ? calcMod10
      : calcMod11Arrecadacao;

  const barcodeWithoutDv = `8${segmento}${params.identificadorValor}${params.amount11}${empresa}${free}`;
  const dvGeral = calcDv(barcodeWithoutDv);
  const barcode44 = `8${segmento}${params.identificadorValor}${dvGeral}${params.amount11}${empresa}${free}`;

  const b1 = barcode44.slice(0, 11);
  const b2 = barcode44.slice(11, 22);
  const b3 = barcode44.slice(22, 33);
  const b4 = barcode44.slice(33, 44);

  return `${b1}${calcDv(b1)}${b2}${calcDv(b2)}${b3}${calcDv(b3)}${b4}${calcDv(b4)}`;
}

describe("boleto-utils", () => {
  describe("módulo 10 e módulo 11", () => {
    it("calcula módulo 10 corretamente", () => {
      expect(calcMod10("237901234")).toBe(calcMod10("237901234"));
      expect(calcMod10("001905009")).toBe(5);
      expect(calcMod10("4014481606")).toBe(9);
      expect(calcMod10("0680935031")).toBe(4);
    });

    it("calcula módulo 11 bancário tratando restos 0, 1 e 10 como DV 1", () => {
      // Construímos casos que geram resto 0, 1 e 10 e checamos o retorno 1
      expect(calcMod11Boleto("0000000000000000000000000000000000000000000")).toBe(1); // soma 0 -> resto 0 -> 1
      expect(calcMod11Boleto("0000000000000000000000000000000000000000006")).toBe(1); // 6*2=12 -> resto 1 -> 1
      expect(calcMod11Boleto("0000000000000000000000000000000000000000005")).toBe(1); // 5*2=10 -> resto 10 -> 1
      expect(calcMod11Boleto("0000000000000000000000000000000000000000001")).toBe(9); // 1*2=2 -> 11-2 = 9
    });

    it("calcula módulo 11 de arrecadação tratando restos 0 e 1 como DV 0 e resto 10 como 1", () => {
      expect(calcMod11Arrecadacao("00000000000")).toBe(0); // soma 0 -> resto 0 -> 0
      expect(calcMod11Arrecadacao("00000000006")).toBe(0); // 6*2=12 -> resto 1 -> 0
      expect(calcMod11Arrecadacao("00000000005")).toBe(1); // 5*2=10 -> resto 10 -> 1
      expect(calcMod11Arrecadacao("00000000001")).toBe(9); // 1*2=2 -> 11-2 = 9
    });
  });

  describe("fator de vencimento FEBRABAN e reinício em 22/02/2025", () => {
    it("retorna null para fator 0000 (sem vencimento)", () => {
      expect(decodeDueFactor(0)).toBeNull();
    });

    it("decodifica datas antes e depois do reinício em 22/02/2025", () => {
      expect(decodeDueFactor(9999, new Date("2025-02-20T12:00:00Z"))).toBe("2025-02-21");
      expect(decodeDueFactor(9999, new Date("2025-03-01T12:00:00Z"))).toBe("2025-02-21");
      expect(decodeDueFactor(1000, new Date("2025-02-22T12:00:00Z"))).toBe("2025-02-22");
      expect(decodeDueFactor(1001, new Date("2025-02-25T12:00:00Z"))).toBe("2025-02-23");
      expect(decodeDueFactor(1640, new Date("2026-11-25T12:00:00Z"))).toBe("2026-11-24");
    });

    it("preserva compatibilidade com ciclo antigo quando referência está próxima dele", () => {
      expect(decodeDueFactor(1000, new Date("2000-07-10T12:00:00Z"))).toBe("2000-07-03");
    });

    it("faz round-trip encode/decode antes e depois do reinício", () => {
      expect(encodeDueFactor("2025-02-21")).toBe(9999);
      expect(encodeDueFactor("2025-02-22")).toBe(1000);
      expect(encodeDueFactor("2026-12-10")).toBe(1656);
      expect(decodeDueFactor(1656, new Date("2026-11-25T12:00:00Z"))).toBe("2026-12-10");
    });
  });

  describe("validação de linha digitável bancária (47 dígitos) e arrecadação (48 dígitos)", () => {
    it("valida linha digitável bancária com DV válido pós-2025", () => {
      const factor = String(encodeDueFactor("2026-12-10")); // 1656
      const line = buildValidBancarioLine({
        bank: "001",
        factor,
        amount10: "0000018990", // R$ 189,90
      });

      const parsed = parseBancarioDigitableLine(line, new Date("2026-11-25T12:00:00Z"));
      expect(parsed).not.toBeNull();
      expect(parsed?.valid).toBe(true);
      expect(parsed?.boletoType).toBe("bancario");
      expect(parsed?.amountCents).toBe(18990);
      expect(parsed?.dueDate).toBe("2026-12-10");
      expect(parsed?.barcode).toHaveLength(44);
      expect(parseBarcode(parsed!.barcode, new Date("2026-11-25T12:00:00Z"))?.valid).toBe(true);
    });

    it("detecta DV inválido na linha bancária", () => {
      const factor = String(encodeDueFactor("2026-12-10"));
      const line = buildValidBancarioLine({ factor, amount10: "0000010000" });
      const tampered = line.slice(0, 9) + String((Number(line[9]) + 1) % 10) + line.slice(10);

      const parsed = parseBancarioDigitableLine(tampered, new Date("2026-11-25T12:00:00Z"));
      expect(parsed?.valid).toBe(false);
      expect(parsed?.dvErrors.length).toBeGreaterThan(0);
    });

    it("valida linha de arrecadação de 48 dígitos com Módulo 10 (3º dígito 6) e Módulo 11 (3º dígito 8)", () => {
      const lineMod10 = buildValidArrecadacaoLine({
        segmento: "3",
        identificadorValor: "6",
        amount11: "00000024580", // R$ 245,80
      });
      const parsed10 = parseArrecadacaoDigitableLine(lineMod10);
      expect(parsed10?.valid).toBe(true);
      expect(parsed10?.boletoType).toBe("arrecadacao");
      expect(parsed10?.amountCents).toBe(24580);
      expect(parsed10?.dueDate).toBeNull();

      const lineMod11 = buildValidArrecadacaoLine({
        segmento: "2",
        identificadorValor: "8",
        amount11: "00000009950", // R$ 99,50
      });
      const parsed11 = parseArrecadacaoDigitableLine(lineMod11);
      expect(parsed11?.valid).toBe(true);
      expect(parsed11?.amountCents).toBe(9950);

      // Identificador 7/9 (referência, não valor em reais) → amountCents null
      const lineRef = buildValidArrecadacaoLine({
        segmento: "1",
        identificadorValor: "7",
        amount11: "00000012345",
      });
      const parsedRef = parseDigitableLine(lineRef);
      expect(parsedRef?.valid).toBe(true);
      expect(parsedRef?.amountCents).toBeNull();
    });

    it("normaliza trocas O/0 e l/1 em candidatos de linha digitável", () => {
      const factor = String(encodeDueFactor("2026-12-05"));
      const validLine = buildValidBancarioLine({
        bank: "341",
        factor,
        amount10: "0000010500",
      });
      const formattedWithConfusions = `${validLine.slice(0, 5)}.${validLine.slice(5, 10)} ${validLine.slice(10, 15)}.${validLine.slice(15, 21)} ${validLine.slice(21, 26)}.${validLine.slice(26, 32)} ${validLine.slice(32, 33)} ${validLine.slice(33)}`
        .replace(/0/g, "O")
        .replace(/1/g, "l");

      expect(normalizeOcrDigitToken(formattedWithConfusions)).toBe(validLine);

      const candidates = findDigitableLineCandidates(
        [
          { text: "CONTA DE TELEFONE", conf: 0.99 },
          { text: formattedWithConfusions, conf: 0.87 },
        ],
        new Date("2026-11-25T12:00:00Z"),
      );

      expect(candidates).toHaveLength(1);
      expect(candidates[0]?.parsed.valid).toBe(true);
      expect(candidates[0]?.parsed.digitableLine).toBe(validLine);
      expect(candidates[0]?.parsed.amountCents).toBe(10500);
      expect(candidates[0]?.parsed.dueDate).toBe("2026-12-05");
    });

    it("não captura última letra de rótulos sem ':' antes da linha digitável ('Boleto <linha>' e 'Linha digitável <linha>')", () => {
      const factor = String(encodeDueFactor("2026-12-10"));
      const validLine = buildValidBancarioLine({
        bank: "237",
        factor,
        amount10: "0000019990",
      });
      const formatted = `${validLine.slice(0, 5)}.${validLine.slice(5, 10)} ${validLine.slice(10, 15)}.${validLine.slice(15, 21)} ${validLine.slice(21, 26)}.${validLine.slice(26, 32)} ${validLine.slice(32, 33)} ${validLine.slice(33)}`;

      const fromBoletoLabel = findDigitableLineCandidates(
        [{ text: `Boleto ${formatted}`, conf: 0.94 }],
        new Date("2026-11-25T12:00:00Z"),
      );
      expect(fromBoletoLabel).toHaveLength(1);
      expect(fromBoletoLabel[0]?.parsed.valid).toBe(true);
      expect(fromBoletoLabel[0]?.parsed.digitableLine).toBe(validLine);
      expect(fromBoletoLabel[0]?.parsed.amountCents).toBe(19990);

      const fromDigitavelLabel = findDigitableLineCandidates(
        [{ text: `Linha digitável ${formatted}`, conf: 0.93 }],
        new Date("2026-11-25T12:00:00Z"),
      );
      expect(fromDigitavelLabel).toHaveLength(1);
      expect(fromDigitavelLabel[0]?.parsed.valid).toBe(true);
      expect(fromDigitavelLabel[0]?.parsed.digitableLine).toBe(validLine);
      expect(fromDigitavelLabel[0]?.parsed.amountCents).toBe(19990);
    });
  });

  describe("conversão de valores e datas em pt-BR", () => {
    it("converte strings monetárias para centavos inteiros sem float", () => {
      expect(parseBrlStringToCents("R$ 1.234,56")).toBe(123456);
      expect(parseBrlStringToCents("19,99")).toBe(1999);
      expect(parseBrlStringToCents("0,00")).toBe(0);
      expect(parseBrlStringToCents("12,5")).toBe(1250);
      expect(parseBrlStringToCents("-10,00")).toBeNull();
      expect(parseBrlStringToCents("")).toBeNull();
    });

    it("converte datas brasileiras e valida calendário", () => {
      expect(parsePtBrDateToIso("25/12/2026")).toBe("2026-12-25");
      expect(parsePtBrDateToIso("05-03-25")).toBe("2025-03-05");
      expect(parsePtBrDateToIso("31/02/2026")).toBeNull();
    });
  });
});
