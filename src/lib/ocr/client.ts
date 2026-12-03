import "server-only";
import { getOcrEnv } from "@/lib/env";
import {
  indraOcrResponseSchema,
  OcrError,
  type OcrDocumentKind,
  type OcrLineWithPage,
  type OcrResult,
} from "./types";

const MAX_API_FILE_BYTES = 50 * 1024 * 1024;

export interface ScanDocumentOptions {
  signal?: AbortSignal;
  maxPages?: number;
  fetchImpl?: typeof fetch;
}

async function toUint8Array(file: File | Buffer | Uint8Array): Promise<Uint8Array> {
  if (file instanceof Uint8Array) {
    return file;
  }
  const arrayBuffer = await file.arrayBuffer();
  return new Uint8Array(arrayBuffer);
}

function mapClientStatusToError(status: number): OcrError {
  if (status === 401 || status === 403) {
    return new OcrError("UNAUTHORIZED", undefined, { statusCode: status, retryable: false });
  }
  if (status === 413) {
    return new OcrError("FILE_TOO_LARGE", undefined, { statusCode: status, retryable: false });
  }
  if (status === 400 || status === 415 || status === 422) {
    return new OcrError("INVALID_FILE", undefined, { statusCode: status, retryable: false });
  }
  return new OcrError("INVALID_FILE", undefined, { statusCode: status, retryable: false });
}

function isAbortLikeError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.name === "TimeoutError")
  );
}

function describeTypeAtPath(root: unknown, path: ReadonlyArray<PropertyKey>): string {
  let curr: unknown = root;
  for (const key of path) {
    if (curr === null || typeof curr !== "object") {
      return "undefined";
    }
    curr = (curr as Record<PropertyKey, unknown>)[key];
  }
  if (curr === null) return "null";
  if (Array.isArray(curr)) return "array";
  return typeof curr;
}

function summarizeSchemaIssues(
  rawJson: unknown,
  issues: ReadonlyArray<{
    code: string;
    path: ReadonlyArray<PropertyKey>;
    expected?: unknown;
    values?: unknown;
  }>,
) {
  return issues.slice(0, 10).map((issue) => {
    const expected =
      typeof issue.expected === "string"
        ? issue.expected
        : Array.isArray(issue.values)
          ? issue.values.join("|")
          : undefined;
    return {
      path: issue.path.map(String).join(".") || "<root>",
      code: issue.code,
      ...(expected !== undefined ? { expected } : {}),
      received: describeTypeAtPath(rawJson, issue.path),
    };
  });
}

async function executeRequest(params: {
  endpoint: string;
  token: string;
  body: Uint8Array;
  timeoutMs: number;
  externalSignal?: AbortSignal;
  fetchImpl: typeof fetch;
}): Promise<{ response: Response; timedOut: boolean }> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(params.externalSignal?.reason);
  };

  if (params.externalSignal) {
    if (params.externalSignal.aborted) {
      throw new OcrError("CANCELED", "", { retryable: false });
    }
    params.externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("OCR request timeout"));
  }, params.timeoutMs);

  try {
    const response = await params.fetchImpl(params.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.token}`,
      },
      body: params.body as unknown as BodyInit,
      signal: controller.signal,
    });
    return { response, timedOut };
  } catch (err) {
    if (timedOut) {
      throw new OcrError("TIMEOUT", undefined, { retryable: false, cause: err });
    }
    if (params.externalSignal?.aborted) {
      throw new OcrError("CANCELED", "", { retryable: false, cause: err });
    }
    if (isAbortLikeError(err)) {
      throw new OcrError("TIMEOUT", undefined, { retryable: false, cause: err });
    }
    throw new OcrError("UNAVAILABLE", undefined, { retryable: true, cause: err });
  } finally {
    clearTimeout(timer);
    params.externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

/**
 * Envia um documento (PDF ou imagem em bytes crus) para a API Indra OCR no servidor.
 * Faz 1 tentativa extra apenas em erro de rede ou status 5xx.
 */
export async function scanDocument(
  file: File | Buffer | Uint8Array,
  kind: OcrDocumentKind = "auto",
  options: ScanDocumentOptions = {},
): Promise<OcrResult> {
  const env = getOcrEnv();
  if (!env.token) {
    throw new OcrError("NOT_CONFIGURED");
  }
  if (options.signal?.aborted) {
    throw new OcrError("CANCELED", "", { retryable: false });
  }

  const bytes = await toUint8Array(file);
  if (bytes.byteLength === 0) {
    throw new OcrError("INVALID_FILE", "O arquivo está vazio.");
  }
  if (bytes.byteLength > MAX_API_FILE_BYTES) {
    throw new OcrError("FILE_TOO_LARGE");
  }

  const maxPages = options.maxPages ?? env.maxPages;
  const endpoint = `${env.url}/ocr?format=json&max_pages=${encodeURIComponent(String(maxPages))}`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const startedAt = Date.now();

  let response: Response | undefined;
  let lastError: OcrError | undefined;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await executeRequest({
        endpoint,
        token: env.token,
        body: bytes,
        timeoutMs: env.timeoutMs,
        externalSignal: options.signal,
        fetchImpl,
      });

      response = result.response;

      if (response.ok) {
        lastError = undefined;
        break;
      }

      if (response.status >= 400 && response.status < 500) {
        const durationMs = Date.now() - startedAt;
        console.info(`[ocr] status=${response.status} bytes=${bytes.byteLength} durationMs=${durationMs}`);
        throw mapClientStatusToError(response.status);
      }

      lastError = new OcrError("UNAVAILABLE", undefined, {
        statusCode: response.status,
        retryable: true,
      });
    } catch (err) {
      if (err instanceof OcrError) {
        if (!err.retryable || options.signal?.aborted) {
          const durationMs = Date.now() - startedAt;
          console.info(
            `[ocr] error=${err.code} status=${err.statusCode ?? "none"} bytes=${bytes.byteLength} durationMs=${durationMs}`,
          );
          throw err;
        }
        lastError = err;
      } else {
        lastError = new OcrError("UNAVAILABLE", undefined, { retryable: true, cause: err });
      }
    }
  }

  if (lastError) {
    const durationMs = Date.now() - startedAt;
    console.info(
      `[ocr] error=${lastError.code} status=${lastError.statusCode ?? "none"} bytes=${bytes.byteLength} durationMs=${durationMs}`,
    );
    throw lastError;
  }

  if (!response) {
    throw new OcrError("UNAVAILABLE");
  }

  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch (err) {
    throw new OcrError("INVALID_RESPONSE", undefined, { cause: err });
  }

  const parsed = indraOcrResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    console.warn("[ocr] INVALID_RESPONSE", summarizeSchemaIssues(rawJson, parsed.error.issues));
    throw new OcrError("INVALID_RESPONSE");
  }

  const pages = parsed.data.pages;
  const failedPages = pages.filter((p) => p.source === "error").map((p) => p.page);
  const validPages = pages.filter((p) => p.source !== "error");

  const lines: OcrLineWithPage[] = validPages.flatMap((page) =>
    page.lines.map((line) => ({
      ...line,
      page: page.page,
    })),
  );

  const pageTexts = validPages
    .map((page) => {
      const t = page.text.trim();
      if (t) return t;
      return page.lines.map((l) => l.text).join("\n").trim();
    })
    .filter(Boolean);

  const text = pageTexts.join("\n\n");
  const durationMs = Date.now() - startedAt;

  console.info(
    `[ocr] status=${response.status} bytes=${bytes.byteLength} durationMs=${durationMs} pages=${pages.length}`,
  );

  if (pages.length === 0 || (validPages.length === 0 && !text && lines.length === 0)) {
    throw new OcrError("UNRECOGNIZED");
  }

  return {
    kind,
    pages,
    text,
    lines,
    failedPages,
    hasPartialFailure: failedPages.length > 0,
    durationMs,
  };
}
