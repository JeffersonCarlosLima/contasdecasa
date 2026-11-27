import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { scanDocument } from "./client";
import { parseBoleto, parseBoletos } from "./parse-boleto";
import { parseComprovante } from "./parse-comprovante";
import { indraOcrResponseSchema } from "./types";

function loadFixtureJson(filename: string): string {
  const fullPath = resolve(process.cwd(), "tests/fixtures/ocr", filename);
  return readFileSync(fullPath, "utf8");
}

describe("OCR fixtures (ponta a ponta: resposta real da API → cliente → parser)", () => {
  const originalUrl = process.env.OCR_API_URL;
  const originalToken = process.env.OCR_API_TOKEN;

  beforeEach(() => {
    process.env.OCR_API_URL = "https://ocr.rootflow.pro";
    process.env.OCR_API_TOKEN = "token-fixture-teste";
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-25T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalUrl === undefined) delete process.env.OCR_API_URL;
    else process.env.OCR_API_URL = originalUrl;

    if (originalToken === undefined) delete process.env.OCR_API_TOKEN;
    else process.env.OCR_API_TOKEN = originalToken;
  });

  it("processa boleto bancário com troca O/0 e variação de confiança", async () => {
    const rawFixture = loadFixtureJson("boleto-bancario.json");
    expect(() => indraOcrResponseSchema.parse(JSON.parse(rawFixture))).not.toThrow();

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(rawFixture, { status: 200, headers: { "Content-Type": "application/json" } }),
    );

    const ocrResult = await scanDocument(Buffer.from("fake-png"), "boleto", {
      fetchImpl: fetchMock,
    });
    const boleto = parseBoleto(ocrResult);

    expect(boleto.boletoType).toBe("bancario");
    expect(boleto.digitableLine).toBe("34191091233456789012334567890008916560000034289");
    expect(boleto.barcode).toHaveLength(44);
    expect(boleto.amountCents).toBe(34289);
    expect(boleto.dueDate).toBe("2026-12-10");
    expect(boleto.payee).toBe("ASSOCIACAO EDUCACIONAL HORIZONTE LTDA");
    expect(boleto.payeeDocument).toBe("11222333000181");
    expect(boleto.confidence.digitableLine).toBeCloseTo(0.874, 3);
    expect(boleto.confidence.payee).toBeCloseTo(0.761, 3);
    expect(boleto.warnings).toEqual([
      expect.objectContaining({ code: "BAIXA_CONFIANCA", field: "payee" }),
    ]);
  });

  it("processa conta de luz de arrecadação (48 dígitos, mód. 11)", async () => {
    const rawFixture = loadFixtureJson("conta-luz-arrecadacao.json");
    expect(() => indraOcrResponseSchema.parse(JSON.parse(rawFixture))).not.toThrow();

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(rawFixture, { status: 200, headers: { "Content-Type": "application/json" } }),
    );

    const ocrResult = await scanDocument(Buffer.from("fake-pdf"), "boleto", {
      fetchImpl: fetchMock,
    });
    const boleto = parseBoleto(ocrResult);

    expect(boleto.boletoType).toBe("arrecadacao");
    expect(boleto.digitableLine).toBe("838800000020184500422025612120000018234567890128");
    expect(boleto.barcode).toHaveLength(44);
    expect(boleto.amountCents).toBe(21845);
    expect(boleto.dueDate).toBe("2026-12-12");
    expect(boleto.payee).toBe("COMPANHIA DE ENERGIA DO NORTE S/A");
    expect(boleto.payeeDocument).toBe("22333444000155");
    expect(boleto.warnings).toEqual([]);
  });

  it("processa comprovante Pix completo com valor na linha seguinte ao rótulo", async () => {
    const rawFixture = loadFixtureJson("comprovante-pix.json");
    expect(() => indraOcrResponseSchema.parse(JSON.parse(rawFixture))).not.toThrow();

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(rawFixture, { status: 200, headers: { "Content-Type": "application/json" } }),
    );

    const ocrResult = await scanDocument(Buffer.from("fake-jpg"), "comprovante", {
      fetchImpl: fetchMock,
    });
    const comprovante = parseComprovante(ocrResult);

    expect(comprovante.amountCents).toBe(15830);
    expect(comprovante.paidOn).toBe("2026-11-24");
    expect(comprovante.payee).toBe("PADARIA PAO QUENTE LTDA");
    expect(comprovante.payerName).toBe("CARLOS OLIVEIRA");
    expect(comprovante.transactionId).toBe("E00000000202611241420abc123def45");
    expect(comprovante.method).toBe("pix");
    expect(comprovante.confidence.payee).toBeCloseTo(0.865, 3);
    expect(comprovante.confidence.transactionId).toBeCloseTo(0.842, 3);
    expect(comprovante.warnings).toEqual([]);
  });

  it("processa documento multi-boletos (varios-boletos.json) com 3 boletos únicos em 2 páginas, 1 repetido e 1 arrecadação", async () => {
    const rawFixture = loadFixtureJson("varios-boletos.json");
    expect(() => indraOcrResponseSchema.parse(JSON.parse(rawFixture))).not.toThrow();

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(rawFixture, { status: 200, headers: { "Content-Type": "application/json" } }),
    );

    const ocrResult = await scanDocument(Buffer.from("fake-multi-pdf"), "boleto", {
      fetchImpl: fetchMock,
    });
    const boletos = parseBoletos(ocrResult);

    expect(boletos.kind).toBe("boletos");
    expect(boletos.hasPartialFailure).toBe(false);
    expect(boletos.items).toHaveLength(3);

    expect(boletos.items[0]).toMatchObject({
      pageIndex: 0,
      boletoType: "bancario",
      amountCents: 45000,
      dueDate: "2026-12-10",
      payee: "ESCOLA HORIZONTE LTDA",
      payeeDocument: "11222333000181",
      digitableLine: "23791111112222233333244444555559716560000045000",
    });

    expect(boletos.items[1]).toMatchObject({
      pageIndex: 0,
      boletoType: "arrecadacao",
      amountCents: 13260,
      dueDate: "2026-12-15",
      payee: "COMPANHIA DE AGUA ESTADUAL S/A",
      payeeDocument: "33444555000122",
      digitableLine: "826900000017326000882026612150000091876543210002",
    });

    expect(boletos.items[2]).toMatchObject({
      pageIndex: 1,
      boletoType: "bancario",
      amountCents: 68000,
      dueDate: "2026-12-20",
      payee: "CONDOMINIO PARQUE VERDE",
      payeeDocument: "44555666000199",
      digitableLine: "00199999948888877777366666555553916660000068000",
    });

    const uniqueIds = new Set(boletos.items.map((item) => item.id));
    expect(uniqueIds.size).toBe(3);
  });

  it("processa carnê real Bradesco/SUHAI (carne-suhai-bradesco.json) com source=hybrid e 9 boletos em 3 páginas", async () => {
    const rawFixture = loadFixtureJson("carne-suhai-bradesco.json");
    expect(() => indraOcrResponseSchema.parse(JSON.parse(rawFixture))).not.toThrow();

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(rawFixture, { status: 200, headers: { "Content-Type": "application/json" } }),
    );

    const ocrResult = await scanDocument(Buffer.from("fake-carne-pdf"), "boleto", {
      fetchImpl: fetchMock,
    });
    expect(ocrResult.pages).toHaveLength(3);
    expect(ocrResult.hasPartialFailure).toBe(false);

    const boletos = parseBoletos(ocrResult);
    expect(boletos.kind).toBe("boletos");
    expect(boletos.items).toHaveLength(9);

    const expected = [
      {
        pageIndex: 0,
        dueDate: "2026-11-24",
        amountCents: 25791,
        digitableLine: "23793392095000631619986020156005916400000025791",
      },
      {
        pageIndex: 0,
        dueDate: "2026-12-14",
        amountCents: 25797,
        digitableLine: "23793392095000631619987020156003116600000025797",
      },
      {
        pageIndex: 0,
        dueDate: "2027-01-12",
        amountCents: 25797,
        digitableLine: "23793392095000631619988020156001616890000025797",
      },
      {
        pageIndex: 1,
        dueDate: "2027-02-12",
        amountCents: 25797,
        digitableLine: "23793392095000631619989020156009117200000025797",
      },
      {
        pageIndex: 1,
        dueDate: "2027-03-12",
        amountCents: 25797,
        digitableLine: "23793392095000631619990020156007817480000025797",
      },
      {
        pageIndex: 1,
        dueDate: "2027-04-12",
        amountCents: 25797,
        digitableLine: "23793392095000631619991020156005517790000025797",
      },
      {
        pageIndex: 2,
        dueDate: "2027-05-12",
        amountCents: 25797,
        digitableLine: "23793392095000631619992020156003518090000025797",
      },
      {
        pageIndex: 2,
        dueDate: "2027-06-14",
        amountCents: 25797,
        digitableLine: "23793392095000631619993020156001318420000025797",
      },
      {
        pageIndex: 2,
        dueDate: "2027-07-12",
        amountCents: 25797,
        digitableLine: "23793392095000631619994020156009418700000025797",
      },
    ];

    boletos.items.forEach((item, idx) => {
      expect(item).toMatchObject({
        ...expected[idx],
        boletoType: "bancario",
        payee: "SUHAI SEGURADORA S/A",
        payeeDocument: "16825255000123",
        warnings: [],
      });
    });

    const uniqueIds = new Set(boletos.items.map((item) => item.id));
    expect(uniqueIds.size).toBe(9);
  });
});
