import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/session", () => ({ requireMember: vi.fn() }));
vi.mock("@/lib/period", () => ({ assertMonthOpen: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/card-items/queries", () => ({ listCardItems: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/ocr/document-client", () => ({
  isOcrEnabled: vi.fn().mockReturnValue(false),
  scanDocument: vi.fn(),
  OcrError: class OcrError extends Error {},
}));
vi.mock("@/db", () => ({
  db: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
  },
}));

import { db } from "@/db";
import { listCardItems } from "@/lib/card-items/queries";
import { scanDocument } from "@/lib/ocr/document-client";
import { requireMember } from "@/lib/session";
import { saveCardItems, scanCardInvoice } from "./itens-actions";

const EXPENSE_ID = "a0000000-0000-4000-8000-000000000010";
const FAMILY_ID = "f0000000-0000-4000-8000-000000000001";
const MEMBER_ID = "m0000000-0000-4000-8000-000000000001";

function mockCardExpense() {
  const limit = vi.fn().mockResolvedValue([
    {
      id: EXPENSE_ID,
      dueDate: "2026-12-02",
      referenceMonth: "2026-12",
      ownerMemberId: MEMBER_ID,
      methodType: "cartao",
    },
  ]);
  const where = vi.fn().mockReturnValue({ limit });
  const leftJoin = vi.fn().mockReturnValue({ where });
  const from = vi.fn().mockReturnValue({ leftJoin });
  vi.mocked(db.select).mockReturnValue({ from } as unknown as ReturnType<typeof db.select>);
}

describe("itens-actions (CSV)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireMember).mockResolvedValue({
      user: { id: "usr_1" },
      member: { id: MEMBER_ID, role: "admin" },
      familyId: FAMILY_ID,
      role: "admin",
    } as unknown as Awaited<ReturnType<typeof requireMember>>);
    vi.mocked(listCardItems).mockResolvedValue([]);
    mockCardExpense();
  });

  it("rejeita expenseId inválido na validação Zod", async () => {
    const fd = new FormData();
    const res = await scanCardInvoice("nao-e-uuid", fd);
    expect(res).toEqual({ ok: false, error: "ID inválido." });
  });

  it("importa CSV Nubank cartão sem chamar OCR e marca duplicata", async () => {
    vi.mocked(listCardItems).mockResolvedValue([
      {
        id: "item-1",
        purchaseDate: "2026-11-10",
        description: "Supermercado Exemplo",
        amountCents: 24590,
        installmentNumber: null,
        installmentTotal: null,
        source: "manual",
      },
    ]);

    const csv = [
      "date,category,title,amount",
      "2026-11-10,supermercado,Supermercado Exemplo,245.90",
      "2026-11-12,casa,Loja Exemplo - Parcela 2/10,188.17",
      "2026-11-15,pagamento,Pagamento recebido,-1500.00",
    ].join("\n");

    const fd = new FormData();
    fd.set("file", new File([csv], "fatura-nubank.csv", { type: "text/csv" }));

    const res = await scanCardInvoice(EXPENSE_ID, fd);
    expect(scanDocument).not.toHaveBeenCalled();
    expect(listCardItems).toHaveBeenCalledWith(FAMILY_ID, EXPENSE_ID);
    expect(res).toEqual({
      ok: true,
      source: "csv",
      rows: [
        {
          purchaseDate: "2026-11-10",
          description: "Supermercado Exemplo",
          amountCents: 24590,
          installmentNumber: null,
          installmentTotal: null,
          selected: true,
          lowConfidence: false,
          duplicate: true,
        },
        {
          purchaseDate: "2026-11-12",
          description: "Loja Exemplo",
          amountCents: 18817,
          installmentNumber: 2,
          installmentTotal: 10,
          selected: true,
          lowConfidence: false,
          duplicate: false,
        },
        {
          purchaseDate: "2026-11-15",
          description: "Pagamento recebido",
          amountCents: -150000,
          installmentNumber: null,
          installmentTotal: null,
          selected: false,
          lowConfidence: false,
          duplicate: false,
        },
      ],
    });
  });

  it("devolve needsMapping para CSV desconhecido com prólogo e processa quando reenviado com mappingId", async () => {
    const csv = "FATURA MENSAL BRADESCO;;\nData Compra;Estabelecimento;Valor\n15/11/2026;Padaria Central;45,90\n";
    const fd = new FormData();
    fd.set("file", new File([csv], "bradesco-desconhecido.csv", { type: "text/csv" }));

    const res = await scanCardInvoice(EXPENSE_ID, fd);
    expect(scanDocument).not.toHaveBeenCalled();
    expect(res).toEqual({
      ok: false,
      needsMapping: true,
      headers: ["Data Compra", "Estabelecimento", "Valor"],
      sample: [["15/11/2026", "Padaria Central", "45,90"]],
    });

    // Simula segunda chamada após salvar o mapeamento no MappingStep
    const mapLimit = vi.fn().mockResolvedValue([
      {
        config: {
          separator: ";",
          headerSignature: ["Data Compra", "Estabelecimento", "Valor"],
          dateColumn: "Data Compra",
          dateFormat: "dd/mm/yyyy",
          descriptionColumns: ["Estabelecimento"],
          amountColumn: "Valor",
          decimal: ",",
        },
      },
    ]);
    const mapWhere = vi.fn().mockReturnValue({ limit: mapLimit });
    const mapFrom = vi.fn().mockReturnValue({ where: mapWhere });
    vi.mocked(db.select)
      .mockImplementationOnce(() => {
        const limit = vi.fn().mockResolvedValue([
          {
            id: EXPENSE_ID,
            dueDate: "2026-12-02",
            referenceMonth: "2026-12",
            ownerMemberId: MEMBER_ID,
            methodType: "cartao",
          },
        ]);
        const where = vi.fn().mockReturnValue({ limit });
        const leftJoin = vi.fn().mockReturnValue({ where });
        return { from: vi.fn().mockReturnValue({ leftJoin }) } as unknown as ReturnType<typeof db.select>;
      })
      .mockImplementationOnce(() => ({ from: mapFrom }) as unknown as ReturnType<typeof db.select>);

    const fdMapped = new FormData();
    fdMapped.set("file", new File([csv], "bradesco-desconhecido.csv", { type: "text/csv" }));
    fdMapped.set("mappingId", "b0000000-0000-4000-8000-000000000099");

    const mappedRes = await scanCardInvoice(EXPENSE_ID, fdMapped);
    expect(mappedRes).toEqual({
      ok: true,
      source: "csv",
      rows: [
        {
          purchaseDate: "2026-11-15",
          description: "Padaria Central",
          amountCents: 4590,
          installmentNumber: null,
          installmentTotal: null,
          selected: true,
          lowConfidence: false,
          duplicate: false,
        },
      ],
    });
  });

  it("salva itens revisados com source csv e familyId", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    vi.mocked(db.insert).mockReturnValue({ values } as unknown as ReturnType<typeof db.insert>);

    const res = await saveCardItems({
      expenseId: EXPENSE_ID,
      source: "csv",
      items: [
        {
          purchaseDate: "2026-11-12",
          description: "Loja Exemplo",
          amountCents: 18817,
          installmentNumber: 2,
          installmentTotal: 10,
        },
      ],
    });

    expect(res).toEqual({ ok: true });
    expect(values).toHaveBeenCalledWith([
      {
        familyId: FAMILY_ID,
        expenseId: EXPENSE_ID,
        purchaseDate: "2026-11-12",
        description: "Loja Exemplo",
        amountCents: 18817,
        installmentNumber: 2,
        installmentTotal: 10,
        source: "csv",
        createdByMemberId: MEMBER_ID,
      },
    ]);
  });
});
