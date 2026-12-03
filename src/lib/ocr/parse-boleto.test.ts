import { describe, expect, it } from "vitest";
import {
  calcMod10,
  calcMod11Arrecadacao,
  calcMod11Boleto,
  encodeDueFactor,
} from "./boleto-utils";
import { parseBoleto, parseBoletos } from "./parse-boleto";

function buildValidBancarioLine(params: {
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

function buildValidArrecadacaoLine(params: {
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

describe("parseBoleto", () => {
  const refDate = new Date("2026-11-25T12:00:00Z");

  it("extrai boleto bancário completo com linha digitável válida (pós-22/02/2025)", () => {
    const factor = String(encodeDueFactor("2026-12-15"));
    const line = buildValidBancarioLine({
      bank: "341",
      factor,
      amount10: "0000032540", // R$ 325,40
    });
    const formatted = `${line.slice(0, 5)}.${line.slice(5, 10)} ${line.slice(10, 15)}.${line.slice(15, 21)} ${line.slice(21, 26)}.${line.slice(26, 32)} ${line.slice(32, 33)} ${line.slice(33)}`;

    const result = parseBoleto(
      {
        lines: [
          { text: "Banco Itaú S.A.", conf: 0.99 },
          { text: formatted, conf: 0.96 },
          { text: "Beneficiário: CONDOMINIO RESIDENCIAL FLORES", conf: 0.94 },
          { text: "CNPJ: 12.345.678/0001-90", conf: 0.95 },
          { text: "Vencimento: 15/12/2026", conf: 0.98 },
          { text: "Valor do documento: R$ 325,40", conf: 0.97 },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.kind).toBe("boleto");
    expect(result.boletoType).toBe("bancario");
    expect(result.amountCents).toBe(32540);
    expect(result.dueDate).toBe("2026-12-15");
    expect(result.payee).toBe("CONDOMINIO RESIDENCIAL FLORES");
    expect(result.payeeDocument).toBe("12345678000190");
    expect(result.digitableLine).toBe(line);
    expect(result.barcode).toHaveLength(44);
    expect(result.warnings).toEqual([]);
  });

  it("extrai boleto de arrecadação (48 dígitos) pegando valor da linha e vencimento do texto", () => {
    const line = buildValidArrecadacaoLine({
      segmento: "3",
      identificadorValor: "6",
      amount11: "00000018475", // R$ 184,75
    });

    const result = parseBoleto(
      {
        lines: [
          { text: "CONCESSIONARIA DE ENERGIA S/A", conf: 0.95 },
          { text: "Beneficiário: ENERGISA TOCANTINS", conf: 0.93 },
          { text: "Vencimento: 08/12/2026", conf: 0.96 },
          { text: "Valor Total: R$ 184,75", conf: 0.94 },
          {
            text: `${line.slice(0, 12)} ${line.slice(12, 24)} ${line.slice(24, 36)} ${line.slice(36, 48)}`,
            conf: 0.91,
          },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.boletoType).toBe("arrecadacao");
    expect(result.amountCents).toBe(18475);
    expect(result.dueDate).toBe("2026-12-08");
    expect(result.payee).toBe("ENERGISA TOCANTINS");
    expect(result.digitableLine).toBe(line);
    expect(result.warnings).toEqual([]);
  });

  it("tolera trocas de OCR O/0 e l/1 na linha digitável sem perder a validação", () => {
    const factor = String(encodeDueFactor("2026-12-20"));
    const line = buildValidBancarioLine({
      bank: "033",
      factor,
      amount10: "0000010010", // R$ 100,10
    });
    const ocrGlitched = line
      .replace(/0/g, "O")
      .replace(/1/g, "l");

    const result = parseBoleto(
      {
        lines: [
          { text: ocrGlitched, conf: 0.88 },
          { text: "Cedente: INTERNET FIBRA LTDA", conf: 0.92 },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.digitableLine).toBe(line);
    expect(result.amountCents).toBe(10010);
    expect(result.dueDate).toBe("2026-12-20");
    expect(result.warnings).toEqual([]);
  });

  it("lida com boleto de valor zero ('em aberto') e vencimento ausente", () => {
    const line = buildValidBancarioLine({
      bank: "237",
      factor: "0000",
      amount10: "0000000000",
    });

    const result = parseBoleto(
      {
        lines: [
          { text: line, conf: 0.95 },
          { text: "Beneficiário: ASSOCIACAO COMUNITARIA", conf: 0.91 },
          { text: "Valor do documento: em aberto", conf: 0.9 },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.amountCents).toBe(0);
    expect(result.dueDate).toBeNull();
    expect(result.warnings.map((w) => w.code)).toContain("VALOR_ZERO");
    expect(result.warnings.map((w) => w.code)).toContain("VENCIMENTO_AUSENTE");
  });

  it("sinaliza DV inválido e faz fallback para valor e vencimento do texto", () => {
    const factor = String(encodeDueFactor("2026-12-28"));
    const line = buildValidBancarioLine({
      factor,
      amount10: "0000045000",
    });
    const invalidLine = line.slice(0, 9) + String((Number(line[9]) + 1) % 10) + line.slice(10);

    const result = parseBoleto(
      {
        lines: [
          { text: invalidLine, conf: 0.72 },
          { text: "Vencimento: 28/12/2026", conf: 0.94 },
          { text: "Valor do documento: R$ 450,00", conf: 0.95 },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.digitableLine).toBeNull();
    expect(result.barcode).toBeNull();
    expect(result.amountCents).toBe(45000);
    expect(result.dueDate).toBe("2026-12-28");
    expect(result.warnings.map((w) => w.code)).toContain("DV_INVALIDO");
  });

  it("faz linha digitável prevalecer quando texto diverge e emite aviso de divergência + baixa confiança", () => {
    const factor = String(encodeDueFactor("2026-12-10"));
    const line = buildValidBancarioLine({
      factor,
      amount10: "0000020000", // R$ 200,00
    });

    const result = parseBoleto(
      {
        hasPartialFailure: true,
        lines: [
          { text: line, conf: 0.75 },
          { text: "Beneficiário: ESCOLA MODELO", conf: 0.65 },
          { text: "Vencimento: 15/12/2026", conf: 0.95 },
          { text: "Valor do documento: R$ 210,00", conf: 0.95 },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.amountCents).toBe(20000);
    expect(result.dueDate).toBe("2026-12-10");
    const codes = result.warnings.map((w) => w.code);
    expect(codes).toContain("VALOR_DIVERGENTE");
    expect(codes).toContain("VENCIMENTO_DIVERGENTE");
    expect(codes).toContain("BAIXA_CONFIANCA");
    expect(codes).toContain("PAGINA_COM_ERRO");
    expect(result.hasPartialFailure).toBe(true);
  });
});

describe("parseBoletos (múltiplos boletos)", () => {
  const refDate = new Date("2026-11-25T12:00:00Z");

  it("retorna { kind: 'boletos', items: [1 item] } com id estável e pageIndex para boleto único", () => {
    const factor = String(encodeDueFactor("2026-12-10"));
    const line = buildValidBancarioLine({
      bank: "237",
      factor,
      amount10: "0000015000",
    });

    const result = parseBoletos(
      {
        pages: [
          {
            page: 0,
            source: "ocr",
            lines: [
              { box: [40, 40, 600, 70], text: line, conf: 0.95 },
              { box: [40, 90, 500, 120], text: "Beneficiário: ACADEMIA BOA FORMA", conf: 0.92 },
            ],
          },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.kind).toBe("boletos");
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.id).toBe(`boleto-0-${line}`);
    expect(result.items[0]?.pageIndex).toBe(0);
    expect(result.items[0]?.amountCents).toBe(15000);
    expect(result.items[0]?.payee).toBe("ACADEMIA BOA FORMA");
  });

  it("separa múltiplos boletos na mesma página pela proximidade do box sem misturar campos", () => {
    const line1 = buildValidBancarioLine({
      bank: "341",
      factor: String(encodeDueFactor("2026-12-05")),
      amount10: "0000012000",
      campoLivre25: "1111122222333334444455555",
    });
    const line2 = buildValidArrecadacaoLine({
      segmento: "3",
      identificadorValor: "6",
      amount11: "00000028500",
      campoLivre25: "9999988888777776666655555",
    });

    const result = parseBoletos(
      {
        pages: [
          {
            page: 0,
            source: "ocr",
            lines: [
              { box: [40, 40, 900, 70], text: line1, conf: 0.96 },
              { box: [40, 90, 500, 120], text: "Beneficiário: INTERNET RAPIDA", conf: 0.93 },
              { box: [40, 130, 350, 160], text: "CNPJ: 10.100.100/0001-10", conf: 0.95 },
              { box: [40, 420, 520, 450], text: "Beneficiário: ENERGIA DO SUL", conf: 0.94 },
              { box: [40, 460, 360, 490], text: "CNPJ: 20.200.200/0001-20", conf: 0.94 },
              { box: [40, 500, 320, 530], text: "Vencimento: 18/12/2026", conf: 0.97 },
              { box: [40, 560, 920, 590], text: line2, conf: 0.91 },
            ],
          },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      pageIndex: 0,
      boletoType: "bancario",
      amountCents: 12000,
      dueDate: "2026-12-05",
      payee: "INTERNET RAPIDA",
      payeeDocument: "10100100000110",
    });
    expect(result.items[1]).toMatchObject({
      pageIndex: 0,
      boletoType: "arrecadacao",
      amountCents: 28500,
      dueDate: "2026-12-18",
      payee: "ENERGIA DO SUL",
      payeeDocument: "20200200000120",
    });
  });

  it("deduplica linha digitável repetida entre páginas sem vazar texto da cópia para outro boleto", () => {
    const line1 = buildValidBancarioLine({
      bank: "237",
      factor: String(encodeDueFactor("2026-12-08")),
      amount10: "0000030000",
      campoLivre25: "1010101010101010101010101",
    });
    const line2 = buildValidBancarioLine({
      bank: "001",
      factor: String(encodeDueFactor("2026-12-22")),
      amount10: "0000055000",
      campoLivre25: "2020202020202020202020202",
    });

    const result = parseBoletos(
      {
        pages: [
          {
            page: 0,
            source: "ocr",
            lines: [
              { box: [40, 50, 900, 80], text: line1, conf: 0.96 },
              { box: [40, 100, 480, 130], text: "Beneficiário: CLUBE ESPORTIVO", conf: 0.94 },
            ],
          },
          {
            page: 1,
            source: "ocr",
            lines: [
              { box: [40, 50, 900, 80], text: line1, conf: 0.95 },
              { box: [40, 100, 480, 130], text: "Beneficiário: CLUBE ESPORTIVO", conf: 0.94 },
              { box: [40, 440, 900, 470], text: line2, conf: 0.97 },
              { box: [40, 490, 480, 520], text: "Beneficiário: SEGURO RESIDENCIAL", conf: 0.95 },
            ],
          },
          {
            page: 2,
            source: "error",
            lines: [],
          },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.hasPartialFailure).toBe(true);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      pageIndex: 0,
      amountCents: 30000,
      payee: "CLUBE ESPORTIVO",
      hasPartialFailure: true,
    });
    expect(result.items[1]).toMatchObject({
      pageIndex: 1,
      amountCents: 55000,
      payee: "SEGURO RESIDENCIAL",
      hasPartialFailure: true,
    });
  });

  it("ignora 'Agência/Código Beneficiário' ao buscar payee e não confunde CPF do pagador com payeeDocument", () => {
    const line1 = buildValidBancarioLine({
      bank: "237",
      factor: String(encodeDueFactor("2026-11-24")),
      amount10: "0000025791",
      campoLivre25: "3392050006316198602015600",
    });
    const line2 = buildValidBancarioLine({
      bank: "237",
      factor: String(encodeDueFactor("2026-12-14")),
      amount10: "0000025797",
      campoLivre25: "3392050006316198702015600",
    });

    const result = parseBoletos(
      {
        pages: [
          {
            page: 0,
            source: "hybrid",
            lines: [
              { box: [900, 26, 1626, 47], text: line1, conf: 1 },
              { box: [5, 120, 225, 140], text: "Agência/Código Beneficiário", conf: 1 },
              { box: [224, 119, 412, 138], text: "3392- / 0201560-9", conf: 1 },
              { box: [454, 125, 545, 138], text: "Beneficiário", conf: 1 },
              { box: [1362, 124, 1576, 142], text: "Agência/Código Beneficiário", conf: 1 },
              { box: [581, 126, 1065, 146], text: "SUHAI SEGURADORA S/A - Cnpj: 16.825.255/0001-23", conf: 1 },
              { box: [454, 520, 537, 537], text: "Pagador", conf: 1 },
              { box: [535, 519, 1017, 534], text: "FULANO DE TAL - CNPJ/CPF: 111.222.333-44", conf: 1 },
              { box: [905, 787, 1629, 808], text: line2, conf: 1 },
              { box: [5, 881, 225, 902], text: "Agência/Código Beneficiário", conf: 1 },
              { box: [222, 882, 415, 899], text: "3392- / 0201560-9", conf: 1 },
              { box: [454, 888, 545, 902], text: "Beneficiário", conf: 1 },
              { box: [1362, 887, 1576, 905], text: "Agência/Código Beneficiário", conf: 1 },
              { box: [582, 890, 1065, 909], text: "SUHAI SEGURADORA S/A - Cnpj: 16.825.255/0001-23", conf: 1 },
              { box: [454, 1283, 524, 1300], text: "Pagador", conf: 1 },
              { box: [537, 1280, 1018, 1297], text: "FULANO DE TAL - CNPJ/CPF: 111.222.333-44", conf: 1 },
            ],
          },
        ],
      },
      { referenceDate: refDate },
    );

    expect(result.items).toHaveLength(2);
    for (const item of result.items) {
      expect(item.payee).toBe("SUHAI SEGURADORA S/A");
      expect(item.payeeDocument).toBe("16825255000123");
    }
  });

  it("descarta CPF do pagador com linhas intercaladas e sem fallback errado quando não há CNPJ do beneficiário", () => {
    const line = buildValidBancarioLine({
      bank: "237",
      factor: String(encodeDueFactor("2026-11-24")),
      amount10: "0000025791",
      campoLivre25: "3392050006316198602015600",
    });

    // Caso 1 e 2: "Pagador" -> linha intercalada "(+) Outros Acréscimos" -> "FULANO DE TAL - CNPJ/CPF:" -> CPF em i+3, sem CNPJ do beneficiário
    const onlyPayerResult = parseBoleto(
      {
        lines: [
          { text: line, conf: 1 },
          { text: "Pagador", conf: 1 },
          { text: "(+) Outros Acréscimos", conf: 1 },
          { text: "FULANO DE TAL - CNPJ/CPF:", conf: 1 },
          { text: "111.222.333-44", conf: 1 },
          { text: "Beneficiário: EMPRESA SEM DOCUMENTO LTDA", conf: 1 },
        ],
      },
      { referenceDate: refDate },
    );

    expect(onlyPayerResult.payee).toBe("EMPRESA SEM DOCUMENTO LTDA");
    expect(onlyPayerResult.payeeDocument).toBeNull();

    // Caso 3: "Recibo do Sacado" não deve descartar o CNPJ do beneficiário que vem na sequência
    const reciboSacadoResult = parseBoleto(
      {
        lines: [
          { text: line, conf: 1 },
          { text: "Recibo do Sacado", conf: 1 },
          { text: "Beneficiário: EMPRESA COM RECIBO LTDA", conf: 1 },
          { text: "CNPJ: 16.825.255/0001-23", conf: 1 },
          { text: "Pagador", conf: 1 },
          { text: "(+) Outros Acréscimos", conf: 1 },
          { text: "FULANO DE TAL - CNPJ/CPF:", conf: 1 },
          { text: "111.222.333-44", conf: 1 },
        ],
      },
      { referenceDate: refDate },
    );

    expect(reciboSacadoResult.payee).toBe("EMPRESA COM RECIBO LTDA");
    expect(reciboSacadoResult.payeeDocument).toBe("16825255000123");
  });
});

