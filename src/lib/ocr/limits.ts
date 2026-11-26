// shortcut: rate limit e semáforo globais em memória no processo único do servidor Node;
// em ambiente com múltiplas instâncias seria necessário migrar para estado compartilhado (ex.: Redis).

import { getOcrEnv } from "@/lib/env";

const FALLBACK_QUEUE_TIMEOUT_MS = 180_000;

export function getOcrQueueTimeoutMs(): number {
  try {
    return getOcrEnv().timeoutMs;
  } catch {
    return FALLBACK_QUEUE_TIMEOUT_MS;
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export interface RateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
}

const DEFAULT_MAX_REQUESTS = 10;
const DEFAULT_WINDOW_MS = 60_000;

export class InMemoryRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly hits = new Map<string, number[]>();

  constructor(options: RateLimiterOptions = {}) {
    this.maxRequests = options.maxRequests ?? DEFAULT_MAX_REQUESTS;
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  }

  check(key: string, now: number = Date.now()): RateLimitResult {
    const cutoff = now - this.windowMs;
    const prev = this.hits.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      this.hits.set(key, active);
      const oldest = active[0] ?? now;
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(1, oldest + this.windowMs - now),
      };
    }

    active.push(now);
    this.hits.set(key, active);

    // Limpeza oportunista de chaves expiradas para evitar crescimento ilimitado
    if (this.hits.size > 1000) {
      for (const [k, timestamps] of this.hits.entries()) {
        if (k === key) continue;
        const kept = timestamps.filter((ts) => ts > cutoff);
        if (kept.length === 0) {
          this.hits.delete(k);
        } else {
          this.hits.set(k, kept);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterMs: 0,
    };
  }

  reset(key?: string): void {
    if (key) {
      this.hits.delete(key);
    } else {
      this.hits.clear();
    }
  }
}

export interface AcquireOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface Waiter {
  resolve: (release: () => void) => void;
  reject: (err: Error) => void;
  cleanup: () => void;
}

export class OcrSemaphoreError extends Error {
  readonly code: "ABORTED" | "QUEUE_TIMEOUT";

  constructor(code: "ABORTED" | "QUEUE_TIMEOUT", message: string) {
    super(message);
    this.name = "OcrSemaphoreError";
    this.code = code;
  }
}

export class AsyncSemaphore {
  readonly maxConcurrent: number;
  private active = 0;
  private readonly queue: Waiter[] = [];

  constructor(maxConcurrent: number = 2) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 2) {
      throw new RangeError("Concorrência do semáforo OCR deve ser 1 ou 2.");
    }
    this.maxConcurrent = maxConcurrent;
  }

  getStats(): { active: number; queued: number; maxConcurrent: number } {
    return {
      active: this.active,
      queued: this.queue.length,
      maxConcurrent: this.maxConcurrent,
    };
  }

  acquire(options: AcquireOptions = {}): Promise<() => void> {
    if (options.signal?.aborted) {
      return Promise.reject(
        new OcrSemaphoreError("ABORTED", "Leitura cancelada antes de iniciar.")
      );
    }

    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve(this.createReleaser());
    }

    return new Promise<() => void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;

      const onAbort = () => {
        removeWaiter();
        reject(new OcrSemaphoreError("ABORTED", "Leitura cancelada na fila."));
      };

      const cleanup = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        options.signal?.removeEventListener("abort", onAbort);
      };

      const waiter: Waiter = {
        resolve,
        reject,
        cleanup,
      };

      const removeWaiter = () => {
        const idx = this.queue.indexOf(waiter);
        if (idx !== -1) {
          this.queue.splice(idx, 1);
        }
        cleanup();
      };

      if (options.signal) {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
        timer = setTimeout(() => {
          removeWaiter();
          reject(
            new OcrSemaphoreError(
              "QUEUE_TIMEOUT",
              "O leitor está ocupado no momento. Tente novamente em instantes."
            )
          );
        }, options.timeoutMs);
      }

      this.queue.push(waiter);
    });
  }

  async run<T>(fn: () => Promise<T>, options: AcquireOptions = {}): Promise<T> {
    const release = await this.acquire(options);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private createReleaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;

      const next = this.queue.shift();
      if (next) {
        next.cleanup();
        next.resolve(this.createReleaser());
      } else {
        this.active = Math.max(0, this.active - 1);
      }
    };
  }
}

export const ocrRateLimiter = new InMemoryRateLimiter({
  maxRequests: DEFAULT_MAX_REQUESTS,
  windowMs: DEFAULT_WINDOW_MS,
});

export const ocrGlobalSemaphore = new AsyncSemaphore(2);

export function checkOcrRateLimit(userId: string, now?: number): RateLimitResult {
  return ocrRateLimiter.check(userId, now);
}

export function withOcrSemaphore<T>(
  fn: () => Promise<T>,
  options: AcquireOptions = {}
): Promise<T> {
  const timeoutMs =
    options.timeoutMs !== undefined ? options.timeoutMs : getOcrQueueTimeoutMs();
  return ocrGlobalSemaphore.run(fn, {
    ...options,
    timeoutMs,
  });
}
