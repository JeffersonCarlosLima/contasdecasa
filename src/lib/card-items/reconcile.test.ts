import { describe, expect, it } from "vitest";
import { markDuplicates, reconcile } from "./reconcile";

describe("reconcile", () => {
  it("sem itens", () => expect(reconcile(1000, []).status).toBe("vazio"));
  it("confere", () => expect(reconcile(1000, [{ amountCents: 600 }, { amountCents: 400 }])).toMatchObject({ status: "confere", diffCents: 0 }));
  it("faltam", () => expect(reconcile(1000, [{ amountCents: 600 }])).toMatchObject({ status: "faltam", diffCents: 400 }));
  it("excede, com estorno abatendo", () => {
    expect(reconcile(1000, [{ amountCents: 1200 }])).toMatchObject({ status: "excede", diffCents: -200 });
    expect(reconcile(1000, [{ amountCents: 1200 }, { amountCents: -200 }]).status).toBe("confere");
  });
});

describe("markDuplicates", () => {
  const base = { purchaseDate: "2026-11-10", description: "Café  Bom", amountCents: 500 };
  it("compara ignorando caixa, acento e espaços", () => {
    const r = markDuplicates([{ ...base }], [{ ...base, description: "cafe bom" }]);
    expect(r[0]!.duplicate).toBe(true);
  });
  it("trata como multiconjunto", () => {
    const r = markDuplicates([{ ...base }], [{ ...base }, { ...base }]);
    expect(r.map((x) => x.duplicate)).toEqual([true, false]);
  });
});
