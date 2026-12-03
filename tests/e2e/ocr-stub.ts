import { readFileSync, realpathSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_PORT = 8766;
const DEFAULT_MAX_BODY_BYTES = 50 * 1024 * 1024;
const DEFAULT_SLOW_DELAY_MS = 1500;

export interface OcrStubOptions {
  port?: number;
  host?: string;
  token?: string;
  maxBodyBytes?: number;
  defaultDelayMs?: number;
  slowDelayMs?: number;
  fixturesDir?: string;
}

export interface OcrStubServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

interface StubPage {
  page: number;
  source: "ocr" | "text" | "hybrid" | "error";
  rotation?: number;
  note?: string | null;
  text: string;
  markdown: string;
  lines: Array<{ box: number[]; text: string; conf: number }>;
  blocks: unknown[];
  timings?: Record<string, number>;
}

interface StubFixturePayload {
  pages: StubPage[];
}

function startsWithBytes(bytes: Uint8Array, prefix: number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

function hasSupportedMagicBytes(bytes: Uint8Array): boolean {
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return true; // PDF
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return true; // JPEG
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return true; // PNG
  if (
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
    startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return true; // WebP
  }
  if (
    startsWithBytes(bytes, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(bytes, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return true; // TIFF
  }
  return false;
}

function loadFixture(fixturesDir: string, filename: string): StubFixturePayload {
  const fullPath = resolve(fixturesDir, filename);
  return JSON.parse(readFileSync(fullPath, "utf8")) as StubFixturePayload;
}

function extractMarkerText(body: Buffer): string {
  // Decodifica como latin1 para preservar bytes ASCII embutidos em PDF/PNG/JPEG
  return body.toString("latin1");
}

function resolveDelayMs(
  markerText: string,
  defaultDelayMs: number,
  slowDelayMs: number,
): number {
  const customMatch = markerText.match(/STUB:slow=(\d{1,6})/i);
  if (customMatch) {
    return Number(customMatch[1]);
  }
  if (/STUB:slow\b/i.test(markerText)) {
    return slowDelayMs;
  }
  return defaultDelayMs;
}

function selectFixturePayload(
  markerText: string,
  fixturesDir: string,
): StubFixturePayload {
  if (/varios-boletos|\bmulti\b/i.test(markerText)) {
    return loadFixture(fixturesDir, "varios-boletos.json");
  }
  if (/conta-luz-arrecadacao|arrecadacao|conta-luz/i.test(markerText)) {
    return loadFixture(fixturesDir, "conta-luz-arrecadacao.json");
  }
  if (/comprovante-pix|comprovante|\bpix\b/i.test(markerText)) {
    return loadFixture(fixturesDir, "comprovante-pix.json");
  }
  if (/pagina-erro|partial-error/i.test(markerText)) {
    const base = loadFixture(fixturesDir, "boleto-bancario.json");
    return {
      pages: [
        ...base.pages,
        {
          page: 1,
          source: "error",
          rotation: 0,
          note: "simulated page failure",
          text: "",
          markdown: "",
          lines: [],
          blocks: [],
        },
      ],
    };
  }
  return loadFixture(fixturesDir, "boleto-bancario.json");
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  closeConnection = false,
): void {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  const headers: http.OutgoingHttpHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  };
  if (closeConnection) {
    headers.Connection = "close";
  }
  res.writeHead(status, headers);
  res.end(body);
}

function sendText(
  res: http.ServerResponse,
  status: number,
  contentType: string,
  body: string,
): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal.aborted);
  if (signal.aborted) return Promise.resolve(false);

  return new Promise((resolvePromise) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolvePromise(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolvePromise(true);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function readRequestBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; body: Buffer } | { ok: false; status: number; error: string }> {
  const contentLengthHeader = req.headers["content-length"];
  if (contentLengthHeader !== undefined) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      return { ok: false, status: 413, error: "arquivo acima de 50 MB" };
    }
  }

  return new Promise((resolvePromise) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        chunks.length = 0;
        resolvePromise({ ok: false, status: 413, error: "arquivo acima de 50 MB" });
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolvePromise({ ok: true, body: Buffer.concat(chunks) });
    });

    req.on("error", () => {
      if (settled) return;
      settled = true;
      resolvePromise({ ok: false, status: 400, error: "erro ao ler corpo da requisição" });
    });
  });
}

/**
 * Gera um PDF mínimo válido com marcador embutido em comentário para testes E2E/browser.
 */
export function buildStubTestPdf(marker: string): Buffer {
  const safeMarker = marker.replace(/[\r\n]/g, " ");
  const stream = `BT /F1 12 Tf 40 720 Td (${safeMarker}) Tj ET`;
  const pdf = [
    "%PDF-1.4",
    `%STUB:${safeMarker}`,
    "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
    "2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj",
    "3 0 obj<</Type/Page/MediaBox[0 0 300 300]/Parent 2 0 R/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj",
    "4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj",
    `5 0 obj<</Length ${stream.length}>>stream`,
    stream,
    "endstream",
    "endobj",
    "trailer<</Root 1 0 R>>",
    "%%EOF",
  ].join("\n");
  return Buffer.from(pdf, "latin1");
}

/**
 * Gera um PNG mínimo válido (1x1 px) com marcador em comentário textual para testes E2E/browser.
 */
export function buildStubTestPng(marker: string): Buffer {
  const png1x1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  // Acrescenta marcador após o IEND; parsers PNG ignoram trailer e o stub lê o buffer bruto
  return Buffer.concat([png1x1, Buffer.from(`\nSTUB:${marker}\n`, "latin1")]);
}

/**
 * Sobe o servidor HTTP stub da Indra OCR (apenas dev/teste).
 * Implementa fila FIFO de 1 documento por vez, fiel ao comportamento real da API.
 */
export async function startOcrStubServer(
  options: OcrStubOptions = {},
): Promise<OcrStubServer> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("OCR stub não pode rodar em NODE_ENV=production.");
  }

  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? DEFAULT_PORT;
  const expectedToken = options.token ?? process.env.OCR_API_TOKEN;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const defaultDelayMs = options.defaultDelayMs ?? Number(process.env.OCR_STUB_DELAY_MS || 0);
  const slowDelayMs = options.slowDelayMs ?? DEFAULT_SLOW_DELAY_MS;
  const fixturesDir = options.fixturesDir ?? resolve(process.cwd(), "tests/fixtures/ocr");

  // Fila FIFO (1 documento por vez na API)
  let queueTail: Promise<void> = Promise.resolve();
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queueTail.then(task, task);
    queueTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const server = http.createServer(async (req, res) => {
    const requestUrl = new URL(req.url ?? "/", `http://${host}`);

    if (req.method === "GET" && requestUrl.pathname === "/health") {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method !== "POST" || requestUrl.pathname !== "/ocr") {
      sendJson(res, 404, { error: "rota não encontrada" });
      return;
    }

    const authHeader = req.headers.authorization ?? "";
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/);
    const providedToken = bearerMatch?.[1]?.trim();

    if (!providedToken || (expectedToken && providedToken !== expectedToken)) {
      sendJson(res, 401, { error: "token inválido" });
      return;
    }

    const format = requestUrl.searchParams.get("format") ?? "md";
    if (format !== "md" && format !== "text" && format !== "json") {
      sendJson(res, 400, { error: "parâmetro format inválido" });
      return;
    }

    const maxPagesRaw = requestUrl.searchParams.get("max_pages");
    let maxPages = 0;
    if (maxPagesRaw !== null) {
      const parsed = Number(maxPagesRaw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        sendJson(res, 400, { error: "parâmetro max_pages inválido" });
        return;
      }
      maxPages = parsed;
    }

    const contentType = req.headers["content-type"] ?? "";
    if (contentType.toLowerCase().includes("multipart/form-data")) {
      sendJson(res, 400, { error: "envie o arquivo em bytes crus, não multipart" });
      return;
    }

    const bodyResult = await readRequestBody(req, maxBodyBytes);
    if (!bodyResult.ok) {
      sendJson(
        res,
        bodyResult.status,
        { error: bodyResult.error },
        bodyResult.status === 413,
      );
      return;
    }

    const body = bodyResult.body;
    if (body.length === 0) {
      sendJson(res, 400, { error: "corpo vazio" });
      return;
    }

    const markerText = extractMarkerText(body);

    if (/STUB_ERROR:401|stub:401\b/i.test(markerText)) {
      sendJson(res, 401, { error: "token inválido" });
      return;
    }
    if (/STUB_ERROR:413|stub:413\b/i.test(markerText)) {
      sendJson(res, 413, { error: "arquivo acima de 50 MB" });
      return;
    }
    if (/STUB_ERROR:400|stub:400|stub:illegible/i.test(markerText)) {
      sendJson(res, 400, { error: "arquivo ilegível ou protegido por senha" });
      return;
    }
    if (/STUB_ERROR:500|stub:500\b/i.test(markerText)) {
      sendJson(res, 500, { error: "erro interno simulado" });
      return;
    }

    if (!hasSupportedMagicBytes(body)) {
      sendJson(res, 400, { error: "arquivo ilegível" });
      return;
    }

    const abortController = new AbortController();
    const onDisconnect = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    req.on("aborted", onDisconnect);
    res.on("close", onDisconnect);

    try {
      await enqueue(async () => {
        if (abortController.signal.aborted) return;

        const delayMs = resolveDelayMs(markerText, defaultDelayMs, slowDelayMs);
        const completed = await sleepAbortable(delayMs, abortController.signal);
        if (!completed || abortController.signal.aborted) return;

        const fixture = selectFixturePayload(markerText, fixturesDir);
        const pages = maxPages > 0 ? fixture.pages.slice(0, maxPages) : fixture.pages;

        if (format === "json") {
          sendJson(res, 200, { pages });
        } else if (format === "text") {
          sendText(
            res,
            200,
            "text/plain; charset=utf-8",
            pages.map((p) => p.text).join("\n\n"),
          );
        } else {
          sendText(
            res,
            200,
            "text/markdown; charset=utf-8",
            pages.map((p) => p.markdown).join("\n\n"),
          );
        }
      });
    } finally {
      req.off("aborted", onDisconnect);
      res.off("close", onDisconnect);
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, host, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;

  return {
    url: `http://${host}:${actualPort}`,
    port: actualPort,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      }),
  };
}

function isExecutedAsCli(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isExecutedAsCli()) {
  const port = Number(process.env.OCR_STUB_PORT || DEFAULT_PORT);
  startOcrStubServer({ port })
    .then((stub) => {
      console.info(`[ocr-stub] ouvindo em ${stub.url}`);
      const shutdown = async () => {
        await stub.close();
        process.exit(0);
      };
      process.once("SIGINT", () => void shutdown());
      process.once("SIGTERM", () => void shutdown());
    })
    .catch((err) => {
      console.error("[ocr-stub] falha ao iniciar:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
