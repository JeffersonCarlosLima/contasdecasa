import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { scanDocument } from "./client";
import { parseBoleto, parseBoletos } from "./parse-boleto";
import { parseComprovante } from "./parse-comprovante";
import {
  buildStubTestPdf,
  buildStubTestPng,
  startOcrStubServer,
  type OcrStubServer,
} from "../../../tests/e2e/ocr-stub";

describe("Indra OCR HTTP stub (tests/e2e/ocr-stub.ts)", () => {
  const originalUrl = process.env.OCR_API_URL;
  const originalToken = process.env.OCR_API_TOKEN;
  const originalTimeout = process.env.OCR_API_TIMEOUT_MS;

  let stub: OcrStubServer | null = null;

  beforeEach(() => {
    process.env.OCR_API_TOKEN = "stub-token-local";
    process.env.OCR_API_TIMEOUT_MS = "5000";
  });

  afterEach(async () => {
    if (stub) {
      await stub.close();
      stub = null;
    }

    if (originalUrl === undefined) delete process.env.OCR_API_URL;
    else process.env.OCR_API_URL = originalUrl;

    if (originalToken === undefined) delete process.env.OCR_API_TOKEN;
    else process.env.OCR_API_TOKEN = originalToken;

    if (originalTimeout === undefined) delete process.env.OCR_API_TIMEOUT_MS;
    else process.env.OCR_API_TIMEOUT_MS = originalTimeout;
  });

  it("responde GET /health e processa fixtures reais conforme marcador em PDF/PNG", async () => {
    stub = await startOcrStubServer({ port: 0, token: "stub-token-local" });
    process.env.OCR_API_URL = stub.url;

    const healthRes = await fetch(`${stub.url}/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true });

    // 1. Boleto bancário (PNG com marcador)
    const boletoOcr = await scanDocument(buildStubTestPng("boleto-bancario"), "boleto");
    const boleto = parseBoleto(boletoOcr, { referenceDate: new Date("2026-11-25T12:00:00Z") });
    expect(boleto.boletoType).toBe("bancario");
    expect(boleto.amountCents).toBe(34289);
    expect(boleto.dueDate).toBe("2026-12-10");

    // 2. Conta de luz de arrecadação (PDF com marcador)
    const arrecOcr = await scanDocument(buildStubTestPdf("conta-luz-arrecadacao"), "boleto");
    const arrec = parseBoleto(arrecOcr, { referenceDate: new Date("2026-11-25T12:00:00Z") });
    expect(arrec.boletoType).toBe("arrecadacao");
    expect(arrec.amountCents).toBe(21845);
    expect(arrec.dueDate).toBe("2026-12-12");

    // 3. Comprovante Pix (PDF com marcador)
    const pixOcr = await scanDocument(buildStubTestPdf("comprovante-pix"), "comprovante");
    const pix = parseComprovante(pixOcr);
    expect(pix.amountCents).toBe(15830);
    expect(pix.paidOn).toBe("2026-11-24");
    expect(pix.method).toBe("pix");

    // 4. Vários boletos em um PDF (marcador multi)
    const multiOcr = await scanDocument(buildStubTestPdf("multi"), "boleto");
    const multi = parseBoletos(multiOcr, { referenceDate: new Date("2026-11-25T12:00:00Z") });
    expect(multi.kind).toBe("boletos");
    expect(multi.items).toHaveLength(3);
    expect(multi.items.map((item) => item.amountCents)).toEqual([45000, 13260, 68000]);
  });

  it("retorna 401 para token inválido/ausente, 400 para corpo vazio/ilegível/multipart e 413 acima do limite", async () => {
    stub = await startOcrStubServer({
      port: 0,
      token: "stub-token-local",
      maxBodyBytes: 1024,
    });

    const noAuthRes = await fetch(`${stub.url}/ocr?format=json`, {
      method: "POST",
      body: buildStubTestPdf("boleto-bancario") as unknown as BodyInit,
    });
    expect(noAuthRes.status).toBe(401);

    const badTokenRes = await fetch(`${stub.url}/ocr?format=json`, {
      method: "POST",
      headers: { Authorization: "Bearer errado" },
      body: buildStubTestPdf("boleto-bancario") as unknown as BodyInit,
    });
    expect(badTokenRes.status).toBe(401);

    const emptyRes = await fetch(`${stub.url}/ocr?format=json`, {
      method: "POST",
      headers: { Authorization: "Bearer stub-token-local" },
      body: new Uint8Array(0) as unknown as BodyInit,
    });
    expect(emptyRes.status).toBe(400);

    const badMagicRes = await fetch(`${stub.url}/ocr?format=json`, {
      method: "POST",
      headers: { Authorization: "Bearer stub-token-local" },
      body: Buffer.from("nao-e-pdf-nem-imagem") as unknown as BodyInit,
    });
    expect(badMagicRes.status).toBe(400);

    const multipartRes = await fetch(`${stub.url}/ocr?format=json`, {
      method: "POST",
      headers: {
        Authorization: "Bearer stub-token-local",
        "Content-Type": "multipart/form-data; boundary=----teste",
      },
      body: buildStubTestPdf("boleto-bancario") as unknown as BodyInit,
    });
    expect(multipartRes.status).toBe(400);

    const tooLargeRes = await fetch(`${stub.url}/ocr?format=json`, {
      method: "POST",
      headers: { Authorization: "Bearer stub-token-local" },
      body: Buffer.alloc(2048, 0x20) as unknown as BodyInit,
    });
    expect(tooLargeRes.status).toBe(413);
  });

  it("enfileira requisições concorrentes (1 por vez) e suporta modo lento para testar timeout", async () => {
    stub = await startOcrStubServer({ port: 0, token: "stub-token-local" });
    process.env.OCR_API_URL = stub.url;

    // Fila FIFO: 2 requisições de 120ms em paralelo devem levar >= 200ms no total
    const startedAt = Date.now();
    const [r1, r2] = await Promise.all([
      scanDocument(buildStubTestPdf("boleto-bancario STUB:slow=120"), "boleto"),
      scanDocument(buildStubTestPdf("comprovante-pix STUB:slow=120"), "comprovante"),
    ]);
    const elapsedMs = Date.now() - startedAt;
    expect(r1.text).toContain("ASSOCIACAO EDUCACIONAL");
    expect(r2.text).toContain("PADARIA PAO QUENTE");
    expect(elapsedMs).toBeGreaterThanOrEqual(200);

    // Timeout via modo lento com OCR_API_TIMEOUT_MS=1000
    process.env.OCR_API_TIMEOUT_MS = "1000";
    await expect(
      scanDocument(buildStubTestPdf("boleto-bancario STUB:slow=3000"), "boleto"),
    ).rejects.toMatchObject({
      code: "TIMEOUT",
      message: "O leitor demorou demais. Tente de novo ou preencha à mão.",
    });
  });
});
