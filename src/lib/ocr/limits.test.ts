import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  AsyncSemaphore,
  InMemoryRateLimiter,
  OcrSemaphoreError,
  checkOcrRateLimit,
  getOcrQueueTimeoutMs,
  ocrGlobalSemaphore,
  ocrRateLimiter,
  withOcrSemaphore,
} from "./limits";

describe("ocr limits", () => {
  beforeEach(() => {
    ocrRateLimiter.reset();
  });

  describe("InMemoryRateLimiter", () => {
    it("permite até 10 requisições por minuto por usuário e bloqueia a 11ª", () => {
      const start = 1_700_000_000_000;

      for (let i = 0; i < 10; i += 1) {
        const res = checkOcrRateLimit("user_1", start + i * 1000);
        expect(res.allowed).toBe(true);
        expect(res.remaining).toBe(9 - i);
      }

      const blocked = checkOcrRateLimit("user_1", start + 15_000);
      expect(blocked.allowed).toBe(false);
      expect(blocked.remaining).toBe(0);
      expect(blocked.retryAfterMs).toBe(45_000);

      // Outro usuário não é afetado
      const otherUser = checkOcrRateLimit("user_2", start + 15_000);
      expect(otherUser.allowed).toBe(true);
      expect(otherUser.remaining).toBe(9);
    });

    it("libera novas requisições após expirar a janela de 1 minuto", () => {
      const limiter = new InMemoryRateLimiter({ maxRequests: 2, windowMs: 60_000 });
      const t0 = 1_000_000;

      expect(limiter.check("u1", t0).allowed).toBe(true);
      expect(limiter.check("u1", t0 + 10_000).allowed).toBe(true);
      expect(limiter.check("u1", t0 + 20_000).allowed).toBe(false);

      // Em t0 + 60_000, o primeiro hit expira (cutoff = t0)
      const after = limiter.check("u1", t0 + 60_000);
      expect(after.allowed).toBe(true);
      expect(after.remaining).toBe(0);
    });
  });

  describe("AsyncSemaphore", () => {
    it("aceita apenas concorrência 1 ou 2", () => {
      expect(() => new AsyncSemaphore(0)).toThrow(RangeError);
      expect(() => new AsyncSemaphore(3)).toThrow(RangeError);
      expect(new AsyncSemaphore(1).maxConcurrent).toBe(1);
      expect(new AsyncSemaphore(2).maxConcurrent).toBe(2);
    });

    it("limita execuções simultâneas ao máximo configurado e enfileira excedentes", async () => {
      const sem = new AsyncSemaphore(2);
      let current = 0;
      let peak = 0;
      const order: number[] = [];

      const task = (id: number, delayMs: number) =>
        sem.run(async () => {
          current += 1;
          peak = Math.max(peak, current);
          order.push(id);
          await new Promise((r) => setTimeout(r, delayMs));
          current -= 1;
          return id;
        });

      const results = await Promise.all([
        task(1, 30),
        task(2, 30),
        task(3, 10),
        task(4, 10),
      ]);

      expect(results).toEqual([1, 2, 3, 4]);
      expect(peak).toBe(2);
      expect(sem.getStats()).toEqual({ active: 0, queued: 0, maxConcurrent: 2 });
    });

    it("libera o slot mesmo quando a tarefa falha", async () => {
      const sem = new AsyncSemaphore(1);

      await expect(
        sem.run(async () => {
          throw new Error("falha simulada");
        })
      ).rejects.toThrow("falha simulada");

      expect(sem.getStats()).toEqual({ active: 0, queued: 0, maxConcurrent: 1 });

      const next = await sem.run(async () => "ok");
      expect(next).toBe("ok");
    });

    it("cancela espera na fila quando AbortSignal dispara", async () => {
      const sem = new AsyncSemaphore(1);
      const releaseFirst = await sem.acquire();

      const ac = new AbortController();
      const queuedPromise = sem.acquire({ signal: ac.signal });
      expect(sem.getStats().queued).toBe(1);

      ac.abort();

      await expect(queuedPromise).rejects.toBeInstanceOf(OcrSemaphoreError);
      expect(sem.getStats()).toEqual({ active: 1, queued: 0, maxConcurrent: 1 });

      releaseFirst();
      expect(sem.getStats()).toEqual({ active: 0, queued: 0, maxConcurrent: 1 });
    });

    it("estoura timeout na fila sem vazar vaga", async () => {
      const sem = new AsyncSemaphore(1);
      const releaseFirst = await sem.acquire();

      await expect(sem.acquire({ timeoutMs: 20 })).rejects.toMatchObject({
        code: "QUEUE_TIMEOUT",
      });

      expect(sem.getStats()).toEqual({ active: 1, queued: 0, maxConcurrent: 1 });
      releaseFirst();
      expect(sem.getStats()).toEqual({ active: 0, queued: 0, maxConcurrent: 1 });
    });

    it("usa timeout longo vindo do env OCR_API_TIMEOUT_MS no semáforo global", async () => {
      const prevTimeout = process.env.OCR_API_TIMEOUT_MS;
      try {
        process.env.OCR_API_TIMEOUT_MS = "180000";
        expect(getOcrQueueTimeoutMs()).toBe(180_000);

        vi.useFakeTimers();
        process.env.OCR_API_TIMEOUT_MS = "1000";
        expect(getOcrQueueTimeoutMs()).toBe(1000);

        const r1 = await ocrGlobalSemaphore.acquire();
        const r2 = await ocrGlobalSemaphore.acquire();

        const queued = withOcrSemaphore(async () => "ok");
        const rejection = expect(queued).rejects.toMatchObject({
          code: "QUEUE_TIMEOUT",
        });

        await vi.advanceTimersByTimeAsync(1001);
        await rejection;

        r1();
        r2();
      } finally {
        vi.useRealTimers();
        if (prevTimeout === undefined) {
          delete process.env.OCR_API_TIMEOUT_MS;
        } else {
          process.env.OCR_API_TIMEOUT_MS = prevTimeout;
        }
      }
    });
  });
});
