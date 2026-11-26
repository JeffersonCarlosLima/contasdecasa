import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getOcrEnv, isOcrEnabled } from "./env";

describe("env (OCR)", () => {
  const originalUrl = process.env.OCR_API_URL;
  const originalToken = process.env.OCR_API_TOKEN;
  const originalTimeout = process.env.OCR_API_TIMEOUT_MS;

  afterEach(() => {
    if (originalUrl === undefined) delete process.env.OCR_API_URL;
    else process.env.OCR_API_URL = originalUrl;

    if (originalToken === undefined) delete process.env.OCR_API_TOKEN;
    else process.env.OCR_API_TOKEN = originalToken;

    if (originalTimeout === undefined) delete process.env.OCR_API_TIMEOUT_MS;
    else process.env.OCR_API_TIMEOUT_MS = originalTimeout;
  });

  it("usa os valores padrão quando as variáveis não estão definidas", () => {
    delete process.env.OCR_API_URL;
    delete process.env.OCR_API_TOKEN;
    delete process.env.OCR_API_TIMEOUT_MS;

    const env = getOcrEnv();
    expect(env).toEqual({
      url: "https://ocr.rootflow.pro",
      token: undefined,
      timeoutMs: 60_000,
    });
    expect(isOcrEnabled()).toBe(false);
  });

  it("habilita OCR apenas quando OCR_API_TOKEN não está vazio", () => {
    process.env.OCR_API_TOKEN = "   ";
    expect(isOcrEnabled()).toBe(false);

    process.env.OCR_API_TOKEN = "token-teste-valido";
    expect(isOcrEnabled()).toBe(true);
  });

  it("remove barra final da OCR_API_URL e converte OCR_API_TIMEOUT_MS", () => {
    process.env.OCR_API_URL = "https://ocr.exemplo.com/";
    process.env.OCR_API_TOKEN = "token-123";
    process.env.OCR_API_TIMEOUT_MS = "45000";

    const env = getOcrEnv();
    expect(env.url).toBe("https://ocr.exemplo.com");
    expect(env.timeoutMs).toBe(45_000);
    expect(isOcrEnabled()).toBe(true);
  });

  it("retorna false em isOcrEnabled e falha em getOcrEnv quando URL ou timeout são inválidos", () => {
    process.env.OCR_API_TOKEN = "token-123";
    process.env.OCR_API_URL = "ftp://invalido";
    expect(() => getOcrEnv()).toThrow();
    expect(isOcrEnabled()).toBe(false);

    process.env.OCR_API_URL = "https://ocr.rootflow.pro";
    process.env.OCR_API_TIMEOUT_MS = "500";
    expect(() => getOcrEnv()).toThrow();
    expect(isOcrEnabled()).toBe(false);
  });
});
