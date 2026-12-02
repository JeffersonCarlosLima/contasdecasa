import { describe, expect, it } from "vitest";
import { receiptCutoff, receiptDaysLeft, RECEIPT_RETENTION_DAYS } from "./receipt-retention";

const DAY = 24 * 60 * 60 * 1000;

describe("retenção do comprovante", () => {
  it("o prazo padrão é de 60 dias", () => {
    expect(RECEIPT_RETENTION_DAYS).toBe(60);
  });

  it("a data limite fica 60 dias antes de agora", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    expect(receiptCutoff(now).toISOString()).toBe("2026-10-03T12:00:00.000Z");
  });

  it("conta os dias que faltam para apagar", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    expect(receiptDaysLeft(now, now)).toBe(60);
    expect(receiptDaysLeft(new Date(now.getTime() - 59 * DAY), now)).toBe(1);
    expect(receiptDaysLeft(new Date(now.getTime() - 60 * DAY), now)).toBe(0);
    expect(receiptDaysLeft(new Date(now.getTime() - 90 * DAY), now)).toBe(0);
  });
});
