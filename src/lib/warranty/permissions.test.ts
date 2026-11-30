import { describe, expect, it } from "vitest";
import { canManageWarranty } from "./permissions";

describe("canManageWarranty", () => {
  const w = { createdByMemberId: "a" };
  it("admin e dono podem tudo", () => {
    expect(canManageWarranty({ role: "admin", memberId: "x" }, w)).toBe(true);
    expect(canManageWarranty({ role: "dono", memberId: "x" }, w)).toBe(true);
  });
  it("membro só nas próprias", () => {
    expect(canManageWarranty({ role: "membro", memberId: "a" }, w)).toBe(true);
    expect(canManageWarranty({ role: "membro", memberId: "b" }, w)).toBe(false);
  });
});
