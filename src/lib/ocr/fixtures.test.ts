import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { scanDocument } from "./client";
import { parseBoleto } from "./parse-boleto";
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
});
