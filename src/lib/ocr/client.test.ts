import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { scanDocument } from "./client";
import { OcrError } from "./types";

describe("scanDocument (Indra OCR client)", () => {
  const originalUrl = process.env.OCR_API_URL;
  const originalToken = process.env.OCR_API_TOKEN;
  const originalTimeout = process.env.OCR_API_TIMEOUT_MS;
  const originalMaxPages = process.env.OCR_MAX_PAGES;

  beforeEach(() => {
    process.env.OCR_API_URL = "https://ocr.rootflow.pro";
    process.env.OCR_API_TOKEN = "segredo-super-confidencial";
    process.env.OCR_API_TIMEOUT_MS = "2000";
    delete process.env.OCR_MAX_PAGES;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalUrl === undefined) delete process.env.OCR_API_URL;
    else process.env.OCR_API_URL = originalUrl;

    if (originalToken === undefined) delete process.env.OCR_API_TOKEN;
    else process.env.OCR_API_TOKEN = originalToken;

    if (originalTimeout === undefined) delete process.env.OCR_API_TIMEOUT_MS;
    else process.env.OCR_API_TIMEOUT_MS = originalTimeout;

    if (originalMaxPages === undefined) delete process.env.OCR_MAX_PAGES;
    else process.env.OCR_MAX_PAGES = originalMaxPages;
  });

  it("envia bytes crus com Authorization Bearer e normaliza resposta de sucesso", async () => {
    const logSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          pages: [
            {
              page: 0,
              source: "ocr",
              rotation: 0,
              note: "order=model",
              text: "CONTA DE LUZ\nValor: R$ 150,00",
              markdown: "CONTA DE LUZ",
              lines: [
                { box: [10, 10, 100, 30], text: "CONTA DE LUZ", conf: 0.99 },
                { box: [10, 40, 120, 60], text: "Valor: R$ 150,00", conf: 0.95 },
              ],
              blocks: [{ label: "Text", bbox: [10, 10, 100, 30], text: "CONTA DE LUZ" }],
              timings: { total_ms: 141.6 },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const result = await scanDocument(payload, "boleto", { fetchImpl: fetchMock });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0]!;
    expect(calledUrl).toBe("https://ocr.rootflow.pro/ocr?format=json&max_pages=20");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      Authorization: "Bearer segredo-super-confidencial",
    });
    expect(init?.body).toBeInstanceOf(Uint8Array);

    expect(result.kind).toBe("boleto");
    expect(result.hasPartialFailure).toBe(false);
    expect(result.failedPages).toEqual([]);
    expect(result.lines).toHaveLength(2);
    expect(result.text).toContain("CONTA DE LUZ");

    // Garante que nem token nem conteúdo do documento foram logados
    const loggedText = logSpy.mock.calls.flat().join(" ");
    expect(loggedText).not.toContain("segredo-super-confidencial");
    expect(loggedText).not.toContain("CONTA DE LUZ");
    expect(loggedText).toContain("status=200");
  });

  it("usa OCR_MAX_PAGES do env quando configurado", async () => {
    process.env.OCR_MAX_PAGES = "7";
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          pages: [{ page: 0, source: "ocr", text: "OK", lines: [{ box: [0, 0, 10, 10], text: "OK", conf: 0.9 }] }],
        }),
        { status: 200 },
      ),
    );

    await scanDocument(Buffer.from([1, 2, 3]), "boleto", { fetchImpl: fetchMock });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://ocr.rootflow.pro/ocr?format=json&max_pages=7");
  });

  it("falha com NOT_CONFIGURED quando OCR_API_TOKEN está ausente", async () => {
    delete process.env.OCR_API_TOKEN;
    const fetchMock = vi.fn<typeof fetch>();

    await expect(
      scanDocument(Buffer.from([1, 2, 3]), "boleto", { fetchImpl: fetchMock }),
    ).rejects.toMatchObject({ code: "NOT_CONFIGURED" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falha com TIMEOUT e mensagem exata sem retry quando estoura o prazo", async () => {
    process.env.OCR_API_TIMEOUT_MS = "1000";
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof fetch>((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    const promise = scanDocument(Buffer.from([1, 2, 3]), "boleto", { fetchImpl: fetchMock });
    const expectation = expect(promise).rejects.toMatchObject({
      code: "TIMEOUT",
      message: "O leitor demorou demais. Tente de novo ou preencha à mão.",
    });

    await vi.advanceTimersByTimeAsync(1100);
    await expectation;
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });

  it("falha com CANCELED sem mensagem e sem retry quando abortado externamente via options.signal", async () => {
    const controller = new AbortController();
    let markFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      markFetchStarted = resolve;
    });

    const fetchMock = vi.fn<typeof fetch>((_url, init) => {
      markFetchStarted();
      return new Promise<Response>((_resolve, reject) => {
        const rejectAbort = () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        };
        if (init?.signal?.aborted) {
          rejectAbort();
          return;
        }
        init?.signal?.addEventListener("abort", rejectAbort, { once: true });
      });
    });

    const promise = scanDocument(Buffer.from([1, 2, 3]), "boleto", {
      signal: controller.signal,
      fetchImpl: fetchMock,
    });
    await fetchStarted;
    controller.abort();

    await expect(promise).rejects.toMatchObject({
      code: "CANCELED",
      message: "",
      retryable: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falha imediatamente com CANCELED se options.signal já estiver abortado", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn<typeof fetch>();

    await expect(
      scanDocument(Buffer.from([1, 2, 3]), "boleto", {
        signal: controller.signal,
        fetchImpl: fetchMock,
      }),
    ).rejects.toMatchObject({
      code: "CANCELED",
      message: "",
      retryable: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("não faz retry em erros 4xx (400, 401, 413)", async () => {
    const cases: Array<{ status: number; expectedCode: OcrError["code"] }> = [
      { status: 400, expectedCode: "INVALID_FILE" },
      { status: 401, expectedCode: "UNAUTHORIZED" },
      { status: 413, expectedCode: "FILE_TOO_LARGE" },
    ];

    for (const testCase of cases) {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ error: "erro" }), { status: testCase.status }),
      );

      await expect(
        scanDocument(Buffer.from([1, 2, 3]), "comprovante", { fetchImpl: fetchMock }),
      ).rejects.toMatchObject({ code: testCase.expectedCode });

      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("faz exatamente 1 retry em 5xx e recupera quando a 2ª tentativa responde 200", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            pages: [{ page: 0, source: "ocr", text: "OK", lines: [{ box: [0, 0, 10, 10], text: "OK", conf: 0.9 }] }],
          }),
          { status: 200 },
        ),
      );

    const result = await scanDocument(Buffer.from([1, 2, 3]), "auto", { fetchImpl: fetchMock });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.text).toBe("OK");
  });

  it("faz 1 retry em erro de rede e falha com UNAVAILABLE após esgotar tentativas", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("fetch failed"));

    await expect(
      scanDocument(Buffer.from([1, 2, 3]), "boleto", { fetchImpl: fetchMock }),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aceita páginas com source='hybrid' retornado pelo Indra OCR", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          pages: [
            {
              page: 0,
              source: "hybrid",
              text: "Boleto híbrido",
              lines: [{ box: [0, 0, 100, 20], text: "Boleto híbrido", conf: 0.99 }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const result = await scanDocument(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]), "boleto", {
      fetchImpl: fetchMock,
    });
    expect(result.hasPartialFailure).toBe(false);
    expect(result.pages[0]?.source).toBe("hybrid");
    expect(result.text).toBe("Boleto híbrido");
  });

  it("falha com INVALID_RESPONSE quando JSON é inválido ou fora do schema e registra console.warn sem vazar conteúdo", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const badJsonFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("not-json", { status: 200 }),
    );
    await expect(
      scanDocument(Buffer.from([1, 2, 3]), "boleto", { fetchImpl: badJsonFetch }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    const badSchemaFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          pages: [
            {
              page: 0,
              source: "modo-secreto-invalido",
              text: "TEXTO CONFIDENCIAL DO BOLETO CPF 123.456.789-00",
              lines: [],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    await expect(
      scanDocument(Buffer.from([1, 2, 3]), "boleto", { fetchImpl: badSchemaFetch }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [prefix, loggedIssues] = warnSpy.mock.calls[0]!;
    expect(prefix).toBe("[ocr] INVALID_RESPONSE");
    expect(loggedIssues).toEqual([
      {
        path: "pages.0.source",
        code: "invalid_value",
        expected: "ocr|text|hybrid|error",
        received: "string",
      },
    ]);

    const serialized = JSON.stringify(warnSpy.mock.calls);
    expect(serialized).not.toContain("segredo-super-confidencial");
    expect(serialized).not.toContain("TEXTO CONFIDENCIAL DO BOLETO");
    expect(serialized).not.toContain("123.456.789-00");
    expect(serialized).not.toContain("modo-secreto-invalido");
  });

  it("sinaliza falha parcial quando só parte das páginas tem source=error e falha com UNRECOGNIZED se todas falham", async () => {
    const partialFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          pages: [
            { page: 0, source: "ocr", text: "Página 1", lines: [{ box: [0, 0, 10, 10], text: "Página 1", conf: 0.92 }] },
            { page: 1, source: "error", note: "corrupted image", text: "", lines: [] },
          ],
        }),
        { status: 200 },
      ),
    );

    const partial = await scanDocument(Buffer.from([1, 2, 3]), "boleto", { fetchImpl: partialFetch });
    expect(partial.hasPartialFailure).toBe(true);
    expect(partial.failedPages).toEqual([1]);
    expect(partial.text).toBe("Página 1");

    const allErrorFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          pages: [{ page: 0, source: "error", note: "blank page", text: "", lines: [] }],
        }),
        { status: 200 },
      ),
    );

    await expect(
      scanDocument(Buffer.from([1, 2, 3]), "boleto", { fetchImpl: allErrorFetch }),
    ).rejects.toMatchObject({ code: "UNRECOGNIZED" });
  });

  it("rejeita arquivo vazio ou maior que 50 MB antes de chamar a API", async () => {
    const fetchMock = vi.fn<typeof fetch>();

    await expect(
      scanDocument(new Uint8Array(0), "boleto", { fetchImpl: fetchMock }),
    ).rejects.toMatchObject({ code: "INVALID_FILE" });

    const oversized = new Uint8Array(50 * 1024 * 1024 + 1);
    await expect(
      scanDocument(oversized, "boleto", { fetchImpl: fetchMock }),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
