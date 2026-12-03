import "server-only";
import { parseOcrJson, type OcrDocument } from "./parse-response";

export type OcrErrorCode = "disabled" | "timeout" | "unavailable" | "invalid" | "too_large" | "unauthorized";

export class OcrError extends Error {
  constructor(
    public code: OcrErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "OcrError";
  }
}

const MESSAGES: Record<OcrErrorCode, string> = {
  disabled: "A leitura automática não está configurada. Preencha à mão.",
  timeout: "O leitor demorou demais. Tente de novo ou preencha à mão.",
  unavailable: "O leitor está indisponível agora. Tente de novo ou preencha à mão.",
  invalid: "Não conseguimos ler este arquivo. Preencha à mão.",
  too_large: "Arquivo grande demais para leitura. Preencha à mão.",
  unauthorized: "A leitura automática não está autorizada. Preencha à mão.",
};

export function isOcrEnabled(): boolean {
  return Boolean(process.env.OCR_API_TOKEN);
}

function config() {
  const token = process.env.OCR_API_TOKEN;
  if (!token) throw new OcrError("disabled", MESSAGES.disabled);
  const url = (process.env.OCR_API_URL || "https://ocr.rootflow.pro").replace(/\/+$/, "");
  const timeout = Number(process.env.OCR_API_TIMEOUT_MS) || 60_000;
  return { token, url, timeout };
}

/** Limita a 1 documento por vez neste processo (a Indra atende um por vez). */
let queue: Promise<unknown> = Promise.resolve();
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function callOnce(body: Buffer, maxPages: number): Promise<OcrDocument> {
  const { token, url, timeout } = config();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(`${url}/ocr?format=json&max_pages=${maxPages}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: new Uint8Array(body),
      signal: ctrl.signal,
    });
    if (res.status === 401) throw new OcrError("unauthorized", MESSAGES.unauthorized);
    if (res.status === 413) throw new OcrError("too_large", MESSAGES.too_large);
    if (res.status === 400) throw new OcrError("invalid", MESSAGES.invalid);
    if (!res.ok) throw new OcrError("unavailable", MESSAGES.unavailable);
    return parseOcrJson(await res.json());
  } catch (err) {
    if (err instanceof OcrError) throw err;
    if (err instanceof Error && err.name === "AbortError") throw new OcrError("timeout", MESSAGES.timeout);
    throw new OcrError("unavailable", MESSAGES.unavailable);
  } finally {
    clearTimeout(timer);
  }
}

/** Lê PDF/imagem na Indra OCR. Um retry só para falha de rede/5xx. Não registra o conteúdo do documento. */
export function scanDocument(body: Buffer, maxPages = 3): Promise<OcrDocument> {
  return serialize(async () => {
    try {
      return await callOnce(body, maxPages);
    } catch (err) {
      if (err instanceof OcrError && err.code === "unavailable") return callOnce(body, maxPages);
      throw err;
    }
  });
}
