import { describe, expect, it } from "vitest";
import {
  addDaysISO,
  daysUntilISO,
  FILE_NOTICE_DAYS,
  receiptCutoff,
  receiptDaysLeft,
  RECEIPT_RETENTION_DAYS,
  warrantyFileDeleteOn,
} from "./receipt-retention";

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

describe("prazo do arquivo da nota de garantia", () => {
  it("soma e conta dias entre datas", () => {
    expect(addDaysISO("2026-12-20", 15)).toBe("2027-01-04");
    expect(daysUntilISO("2026-12-25", "2026-12-02")).toBe(23);
    expect(daysUntilISO("2026-12-01", "2026-12-02")).toBe(-1);
  });

  it("apaga no fim da garantia quando ela ainda está longe", () => {
    expect(warrantyFileDeleteOn("2027-06-30", "2026-12-02")).toBe("2027-06-30");
  });

  it("garante ao menos 15 dias de aviso quando a garantia já acabou ou está acabando", () => {
    expect(FILE_NOTICE_DAYS).toBe(15);
    expect(warrantyFileDeleteOn("2026-01-10", "2026-12-02")).toBe("2026-12-17");
    expect(warrantyFileDeleteOn("2026-12-05", "2026-12-02")).toBe("2026-12-17");
  });
});
