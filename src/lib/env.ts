import "server-only";
import { z } from "zod";

const DEFAULT_OCR_API_URL = "https://ocr.rootflow.pro";
const DEFAULT_OCR_API_TIMEOUT_MS = 180_000;
const DEFAULT_OCR_MAX_PAGES = 20;

const ocrEnvSchema = z.object({
  OCR_API_URL: z
    .string()
    .trim()
    .transform((v) => (v === "" ? DEFAULT_OCR_API_URL : v.replace(/\/+$/, "")))
    .pipe(
      z
        .string()
        .url("OCR_API_URL deve ser uma URL válida")
        .refine(
          (v) => v.startsWith("https://") || v.startsWith("http://"),
          "OCR_API_URL deve usar http ou https",
        ),
    )
    .default(DEFAULT_OCR_API_URL),
  OCR_API_TOKEN: z
    .string()
    .trim()
    .transform((v) => (v === "" ? undefined : v))
    .optional(),
  OCR_API_TIMEOUT_MS: z
    .preprocess(
      (v) => (v === undefined || v === null || String(v).trim() === "" ? DEFAULT_OCR_API_TIMEOUT_MS : v),
      z.coerce
        .number({ message: "OCR_API_TIMEOUT_MS deve ser um número" })
        .int("OCR_API_TIMEOUT_MS deve ser inteiro")
        .min(1000, "OCR_API_TIMEOUT_MS deve ser >= 1000 ms")
        .max(600_000, "OCR_API_TIMEOUT_MS deve ser <= 600000 ms"),
    )
    .default(DEFAULT_OCR_API_TIMEOUT_MS),
  OCR_MAX_PAGES: z
    .preprocess(
      (v) => (v === undefined || v === null || String(v).trim() === "" ? DEFAULT_OCR_MAX_PAGES : v),
      z.coerce
        .number({ message: "OCR_MAX_PAGES deve ser um número" })
        .int("OCR_MAX_PAGES deve ser inteiro")
        .min(0, "OCR_MAX_PAGES deve ser >= 0")
        .max(200, "OCR_MAX_PAGES deve ser <= 200"),
    )
    .default(DEFAULT_OCR_MAX_PAGES),
});

export interface OcrEnv {
  url: string;
  token: string | undefined;
  timeoutMs: number;
  maxPages: number;
}

export function getOcrEnv(): OcrEnv {
  const parsed = ocrEnvSchema.parse({
    OCR_API_URL: process.env.OCR_API_URL ?? DEFAULT_OCR_API_URL,
    OCR_API_TOKEN: process.env.OCR_API_TOKEN,
    OCR_API_TIMEOUT_MS: process.env.OCR_API_TIMEOUT_MS,
    OCR_MAX_PAGES: process.env.OCR_MAX_PAGES,
  });

  return {
    url: parsed.OCR_API_URL,
    token: parsed.OCR_API_TOKEN,
    timeoutMs: parsed.OCR_API_TIMEOUT_MS,
    maxPages: parsed.OCR_MAX_PAGES,
  };
}

/**
 * Indica se o recurso de leitura de boletos/comprovantes (OCR) está habilitado.
 * Só retorna true quando OCR_API_TOKEN está presente e OCR_API_URL é válida.
 */
export function isOcrEnabled(): boolean {
  try {
    const env = getOcrEnv();
    return Boolean(env.token);
  } catch {
    return false;
  }
}
