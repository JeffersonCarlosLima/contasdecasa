import { describe, expect, it } from "vitest";
import { addMonths, daysBetween, fullDate, isValidISODate, warrantyStatus } from "./dates";

describe("warranty dates", () => {
  it("soma meses com ajuste de fim de mês", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonths("2026-11-12", 12)).toBe("2027-11-12");
    expect(addMonths("2026-11-12", 25)).toBe("2028-12-12");
  });
  it("calcula status", () => {
    expect(warrantyStatus("2026-11-29", "2026-11-30")).toBe("vencida");
    expect(warrantyStatus("2026-11-30", "2026-11-30")).toBe("vencendo");
    expect(warrantyStatus("2027-02-28", "2026-11-30")).toBe("vencendo");
    expect(warrantyStatus("2027-03-01", "2026-11-30")).toBe("vigente");
  });
  it("auxiliares", () => {
    expect(daysBetween("2026-11-30", "2026-12-01")).toBe(1);
    expect(fullDate("2026-11-05")).toBe("05/11/2026");
    expect(isValidISODate("2026-02-30")).toBe(false);
  });
});
