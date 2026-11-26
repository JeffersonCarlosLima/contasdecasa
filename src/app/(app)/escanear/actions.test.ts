import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/session", () => ({
  requireMember: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  isOcrEnabled: vi.fn(() => true),
}));

vi.mock("@/lib/ocr/client", () => ({
  scanDocument: vi.fn(),
}));

vi.mock("@/lib/ocr/match", () => ({
  findMatchingExpenses: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/period", () => ({
  assertMonthOpen: vi.fn().mockResolvedValue(undefined),
  toMonthDate: vi.fn((m: string) => `${m.slice(0, 7)}-01`),
}));

vi.mock("@/app/(app)/despesas/actions", () => ({
  saveExpense: vi.fn(),
  markPaid: vi.fn(),
  deleteExpense: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/db", () => ({
  db: {
    select: vi.fn(),
    update: vi.fn(),
  },
}));

import { db } from "@/db";
import { deleteExpense, markPaid, saveExpense } from "@/app/(app)/despesas/actions";
import { isOcrEnabled } from "@/lib/env";
import { scanDocument } from "@/lib/ocr/client";
import { ocrRateLimiter } from "@/lib/ocr/limits";
import { findMatchingExpenses } from "@/lib/ocr/match";
import { OcrError } from "@/lib/ocr/types";
import { assertMonthOpen } from "@/lib/period";
import { requireMember } from "@/lib/session";
import {
  confirmReceiptMatchAction,
  confirmScannedExpenseAction,
  scanDocumentAction,
} from "./actions";

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const TIFF_LE_BYTES = new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]);
const TIFF_BE_BYTES = new Uint8Array([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08]);
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
const HEIC_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
]);

function makeFormData(bytes: Uint8Array, kind = "boleto", name = "doc.bin", mime = "application/octet-stream") {
  const fd = new FormData();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  fd.set("kind", kind);
  fd.set("file", new File([copy.buffer], name, { type: mime }));
  return fd;
}

function mockSelectWhereLimit(rows: unknown[]) {
  vi.mocked(db.select).mockReturnValueOnce({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(rows),
      }),
    }),
  } as unknown as ReturnType<typeof db.select>);
}

function mockSelectImportRules(rows: unknown[]) {
  vi.mocked(db.select).mockReturnValueOnce({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        orderBy: vi.fn().mockResolvedValue(rows),
      }),
    }),
  } as unknown as ReturnType<typeof db.select>);
}

describe("escanear actions", () => {
  const memberUuid = "a0000000-0000-4000-8000-000000000001";
  const otherMemberUuid = "a0000000-0000-4000-8000-000000000002";
  const categoryUuid = "b0000000-0000-4000-8000-000000000001";
  const expenseUuid = "c0000000-0000-4000-8000-000000000001";

  const mockSessionMember = {
    user: { id: "usr_1" },
    member: { id: memberUuid, role: "membro" as const },
    familyId: "fam_A",
    role: "membro" as const,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.select).mockReset();
    vi.mocked(db.update).mockReset();
    ocrRateLimiter.reset();
    vi.mocked(isOcrEnabled).mockReturnValue(true);
    vi.mocked(requireMember).mockResolvedValue(
      mockSessionMember as unknown as Awaited<ReturnType<typeof requireMember>>
    );
  });

  describe("scanDocumentAction", () => {
    it("retorna NOT_CONFIGURED quando o OCR não está configurado", async () => {
      vi.mocked(isOcrEnabled).mockReturnValueOnce(false);
      const res = await scanDocumentAction(makeFormData(JPEG_BYTES));
      expect(res).toEqual({
        ok: false,
        error: "O leitor de documentos não está configurado no servidor.",
        code: "NOT_CONFIGURED",
      });
      expect(scanDocument).not.toHaveBeenCalled();
    });

    it("valida MIME pelos magic bytes e rejeita arquivo falsificado ou HEIC", async () => {
      const fakeJpg = new TextEncoder().encode("<html>not a jpg</html>");
      const resFake = await scanDocumentAction(
        makeFormData(fakeJpg, "boleto", "fake.jpg", "image/jpeg")
      );
      expect(resFake.ok).toBe(false);
      if (!resFake.ok) {
        expect(resFake.code).toBe("INVALID_FILE");
      }

      const resHeic = await scanDocumentAction(
        makeFormData(HEIC_BYTES, "boleto", "foto.heic", "image/heic")
      );
      expect(resHeic.ok).toBe(false);
      if (!resHeic.ok) {
        expect(resHeic.code).toBe("INVALID_FILE");
        expect(resHeic.error).toContain("HEIC");
      }
      expect(scanDocument).not.toHaveBeenCalled();
    });

    it("aceita JPEG, PNG, WebP, TIFF e PDF pelos magic bytes", async () => {
      const formats: Array<[Uint8Array, string]> = [
        [JPEG_BYTES, "image/jpeg"],
        [PNG_BYTES, "image/png"],
        [WEBP_BYTES, "image/webp"],
        [TIFF_LE_BYTES, "image/tiff"],
        [TIFF_BE_BYTES, "image/tiff"],
        [PDF_BYTES, "application/pdf"],
      ];

      for (const [bytes, expectedMime] of formats) {
        vi.mocked(scanDocument).mockResolvedValueOnce({
          kind: "comprovante",
          pages: [],
          text: "Valor Pago: R$ 50,00\nData: 10/11/2026\nFavorecido: Padaria Central",
          lines: [
            { page: 0, box: [0, 0, 10, 10], text: "Valor Pago: R$ 50,00", conf: 0.99 },
            { page: 0, box: [0, 10, 10, 20], text: "Data: 10/11/2026", conf: 0.99 },
            { page: 0, box: [0, 20, 10, 30], text: "Favorecido: Padaria Central", conf: 0.99 },
          ],
          failedPages: [],
          hasPartialFailure: false,
          durationMs: 100,
        });
        mockSelectWhereLimit([]); // duplicate check
        mockSelectImportRules([]); // import rules

        const res = await scanDocumentAction(makeFormData(bytes, "comprovante"));
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.detectedMime).toBe(expectedMime);
        }
      }
    });

    it("rejeita arquivo acima de 10 MB", async () => {
      const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "grande.pdf", {
        type: "application/pdf",
      });
      const fd = new FormData();
      fd.set("kind", "boleto");
      fd.set("file", big);

      const res = await scanDocumentAction(fd);
      expect(res).toEqual({
        ok: false,
        error: "O arquivo ultrapassa o limite de 10 MB.",
        code: "FILE_TOO_LARGE",
      });
      expect(scanDocument).not.toHaveBeenCalled();
    });

    it("aplica rate limit de 10/min por usuário sem bloquear outros usuários", async () => {
      for (let i = 0; i < 10; i += 1) {
        vi.mocked(scanDocument).mockResolvedValueOnce({
          kind: "comprovante",
          pages: [],
          text: "Valor: R$ 10,00",
          lines: [{ page: 0, box: [0, 0, 10, 10], text: "Valor: R$ 10,00", conf: 0.95 }],
          failedPages: [],
          hasPartialFailure: false,
          durationMs: 50,
        });

        const okRes = await scanDocumentAction(makeFormData(JPEG_BYTES, "comprovante"));
        expect(okRes.ok).toBe(true);
      }

      const blocked = await scanDocumentAction(makeFormData(JPEG_BYTES, "comprovante"));
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.code).toBe("RATE_LIMITED");
      }

      // Outro usuário continua podendo escanear
      vi.mocked(requireMember).mockResolvedValueOnce({
        user: { id: "usr_2" },
        member: { id: otherMemberUuid, role: "membro" as const },
        familyId: "fam_A",
        role: "membro" as const,
      } as unknown as Awaited<ReturnType<typeof requireMember>>);
      vi.mocked(scanDocument).mockResolvedValueOnce({
        kind: "comprovante",
        pages: [],
        text: "Valor: R$ 10,00",
        lines: [{ page: 0, box: [0, 0, 10, 10], text: "Valor: R$ 10,00", conf: 0.95 }],
        failedPages: [],
        hasPartialFailure: false,
        durationMs: 50,
      });

      const otherRes = await scanDocumentAction(makeFormData(JPEG_BYTES, "comprovante"));
      expect(otherRes.ok).toBe(true);
    });

    it("retorna aviso de duplicidade por fingerprint e sugestão de categoria sem falhar", async () => {
      vi.mocked(scanDocument).mockResolvedValueOnce({
        kind: "boleto",
        pages: [],
        text: "Beneficiário: Energisa Tocantins\nVencimento: 20/11/2026\nValor do Documento: R$ 210,50",
        lines: [
          { page: 0, box: [0, 0, 10, 10], text: "Beneficiário: Energisa Tocantins", conf: 0.98 },
          { page: 0, box: [0, 10, 10, 20], text: "Vencimento: 20/11/2026", conf: 0.98 },
          { page: 0, box: [0, 20, 10, 30], text: "Valor do Documento: R$ 210,50", conf: 0.98 },
        ],
        failedPages: [],
        hasPartialFailure: false,
        durationMs: 90,
      });

      const dupRow = {
        id: expenseUuid,
        description: "Energisa Tocantins",
        amountCents: 21050,
        dueDate: "2026-11-20",
        referenceMonth: "2026-11-01",
      };
      mockSelectWhereLimit([dupRow]);
      mockSelectImportRules([
        {
          matchType: "contem",
          pattern: "ENERGISA",
          categoryId: categoryUuid,
          ownerMemberId: null,
          paymentMethodId: null,
          priority: 10,
        },
      ]);

      const res = await scanDocumentAction(makeFormData(PDF_BYTES, "boleto"));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.scan.kind).toBe("boleto");
        expect(res.suggestion.categoryId).toBe(categoryUuid);
        expect(res.suggestion.ownerMemberId).toBe(memberUuid);
        expect(res.duplicateExpense).toEqual(dupRow);
      }
    });

    it("busca candidatos de casamento ao ler um comprovante e não vaza detalhes internos em erro", async () => {
      vi.mocked(scanDocument).mockResolvedValueOnce({
        kind: "comprovante",
        pages: [],
        text: "Pix enviado\nValor: R$ 150,00\nData do pagamento: 12/11/2026\nFavorecido: Internet Fibra",
        lines: [
          { page: 0, box: [0, 0, 10, 10], text: "Pix enviado", conf: 0.99 },
          { page: 0, box: [0, 10, 10, 20], text: "Valor: R$ 150,00", conf: 0.99 },
          { page: 0, box: [0, 20, 10, 30], text: "Data do pagamento: 12/11/2026", conf: 0.99 },
          { page: 0, box: [0, 30, 10, 40], text: "Favorecido: Internet Fibra", conf: 0.99 },
        ],
        failedPages: [],
        hasPartialFailure: false,
        durationMs: 80,
      });
      vi.mocked(findMatchingExpenses).mockResolvedValueOnce([
        {
          id: expenseUuid,
          description: "Internet Fibra",
          amountCents: 15000,
          dueDate: "2026-11-15",
          referenceMonth: "2026-11-01",
          displayStatus: "pendente",
          owner: null,
          category: null,
          paymentMethod: null,
          similarity: 1,
          dateDiffDays: 3,
          confidence: "alta",
          reason: "Mesmo valor · descrição parecida · vencimento a 3 dia(s)",
        },
      ]);
      mockSelectWhereLimit([]);
      mockSelectImportRules([]);

      const res = await scanDocumentAction(makeFormData(PNG_BYTES, "comprovante"));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.matches).toHaveLength(1);
        expect(findMatchingExpenses).toHaveBeenCalledWith(
          expect.objectContaining({
            familyId: "fam_A",
            memberId: memberUuid,
            role: "membro",
          })
        );
      }

      vi.mocked(scanDocument).mockRejectedValueOnce(new OcrError("TIMEOUT"));
      const errRes = await scanDocumentAction(makeFormData(PNG_BYTES, "comprovante"));
      expect(errRes).toEqual({
        ok: false,
        error: "O leitor demorou demais. Tente de novo ou preencha à mão.",
        code: "TIMEOUT",
      });
    });

    it("retorna erro amigável se consulta ao banco falhar durante scanDocumentAction", async () => {
      vi.mocked(scanDocument).mockResolvedValueOnce({
        kind: "boleto",
        pages: [],
        text: "Beneficiário: Energisa\nVencimento: 20/11/2026\nValor: R$ 100,00",
        lines: [
          { page: 0, box: [0, 0, 10, 10], text: "Beneficiário: Energisa", conf: 0.99 },
          { page: 0, box: [0, 10, 10, 20], text: "Vencimento: 20/11/2026", conf: 0.99 },
          { page: 0, box: [0, 20, 10, 30], text: "Valor: R$ 100,00", conf: 0.99 },
        ],
        failedPages: [],
        hasPartialFailure: false,
        durationMs: 70,
      });
      vi.mocked(db.select).mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockRejectedValue(new Error("pg error")),
          }),
        }),
      } as unknown as ReturnType<typeof db.select>);
      mockSelectImportRules([]);

      const res = await scanDocumentAction(makeFormData(PDF_BYTES, "boleto"));
      expect(res).toEqual({
        ok: false,
        error: "Ocorreu um erro ao consultar os dados da família. Tente novamente.",
        code: "UNAVAILABLE",
      });
    });
  });

  describe("confirmScannedExpenseAction", () => {
    it("rejeita valor <= 0 com mensagem amigável", async () => {
      const res = await confirmScannedExpenseAction({
        month: "2026-11",
        description: "Conta de Luz",
        amountCents: 0,
        categoryId: categoryUuid,
        ownerMemberId: memberUuid,
        dueDate: "2026-11-20",
      });

      expect(res).toEqual({
        ok: false,
        error: "Informe um valor maior que zero.",
      });
      expect(saveExpense).not.toHaveBeenCalled();
    });

    it("impede membro comum de lançar despesa em nome de outro membro", async () => {
      const res = await confirmScannedExpenseAction({
        month: "2026-11",
        description: "Conta de Luz",
        amountCents: 12000,
        categoryId: categoryUuid,
        ownerMemberId: otherMemberUuid,
        dueDate: "2026-11-20",
      });

      expect(res).toEqual({
        ok: false,
        error: "Você só pode lançar ou alterar despesas próprias ou da Família.",
      });
      expect(saveExpense).not.toHaveBeenCalled();
    });

    it("impede criar despesa já paga quando paidOn pertence a mês fechado", async () => {
      vi.mocked(assertMonthOpen).mockRejectedValueOnce(
        new Error("O mês 2026-10 está fechado para edição.")
      );

      const res = await confirmScannedExpenseAction({
        month: "2026-11",
        description: "Comprovante antigo",
        amountCents: 8000,
        categoryId: categoryUuid,
        ownerMemberId: memberUuid,
        dueDate: "2026-11-05",
        paid: true,
        paidOn: "2026-10-28",
      });

      expect(res).toEqual({
        ok: false,
        error: "O mês 2026-10 está fechado para edição.",
      });
      expect(saveExpense).not.toHaveBeenCalled();
    });

    it("reutiliza saveExpense e markPaid quando há paidOn e grava fingerprint", async () => {
      mockSelectWhereLimit([]); // sem duplicata prévia
      vi.mocked(saveExpense).mockResolvedValueOnce({ ok: true, id: expenseUuid });
      vi.mocked(markPaid).mockResolvedValueOnce({ ok: true });
      vi.mocked(db.update).mockReturnValueOnce({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      } as unknown as ReturnType<typeof db.update>);

      const res = await confirmScannedExpenseAction({
        month: "2026-11",
        description: "Mercado Central",
        amountCents: 9500,
        categoryId: categoryUuid,
        ownerMemberId: memberUuid,
        dueDate: "2026-11-12",
        paid: true,
        paidOn: "2026-11-12",
        transactionId: "E123456",
      });

      expect(res).toEqual({ ok: true, id: expenseUuid });
      expect(saveExpense).toHaveBeenCalledWith(
        expect.objectContaining({
          paid: false,
          amountCents: 9500,
        })
      );
      expect(markPaid).toHaveBeenCalledWith({
        id: expenseUuid,
        paidOn: "2026-11-12",
      });
    });

    it("avisa sobre duplicidade de fingerprint sem falhar a criação", async () => {
      mockSelectWhereLimit([
        {
          id: "d0000000-0000-4000-8000-000000000099",
          description: "Energisa",
          amountCents: 20000,
          dueDate: "2026-11-20",
          referenceMonth: "2026-11-01",
        },
      ]);
      vi.mocked(saveExpense).mockResolvedValueOnce({ ok: true, id: expenseUuid });

      const res = await confirmScannedExpenseAction({
        month: "2026-11",
        description: "Energisa",
        amountCents: 20000,
        categoryId: categoryUuid,
        ownerMemberId: memberUuid,
        dueDate: "2026-11-20",
        digitableLine: "00190500954014481606906809350314337370000020000",
      });

      expect(res).toEqual({
        ok: true,
        id: expenseUuid,
        duplicateWarning: "Já existia uma despesa com os mesmos dados.",
        duplicateExpenseId: "d0000000-0000-4000-8000-000000000099",
      });
      expect(db.update).not.toHaveBeenCalled();
    });

    it("lida com colisão concorrente 23505 no fingerprint avisando em vez de falhar", async () => {
      mockSelectWhereLimit([]);
      vi.mocked(saveExpense).mockResolvedValueOnce({ ok: true, id: expenseUuid });
      vi.mocked(db.update).mockReturnValueOnce({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockRejectedValue({ code: "23505" }),
        }),
      } as unknown as ReturnType<typeof db.update>);

      const res = await confirmScannedExpenseAction({
        month: "2026-11",
        description: "Energisa",
        amountCents: 20000,
        categoryId: categoryUuid,
        ownerMemberId: memberUuid,
        dueDate: "2026-11-20",
        digitableLine: "00190500954014481606906809350314337370000020000",
      });

      expect(res).toEqual({
        ok: true,
        id: expenseUuid,
        duplicateWarning: "Já existia uma despesa com os mesmos dados.",
      });
    });

    it("faz rollback excluindo a despesa criada se markPaid falhar após saveExpense", async () => {
      mockSelectWhereLimit([]);
      vi.mocked(saveExpense).mockResolvedValueOnce({ ok: true, id: expenseUuid });
      vi.mocked(markPaid).mockResolvedValueOnce({
        ok: false,
        error: "O mês 2026-10 está fechado para edição.",
      });

      const res = await confirmScannedExpenseAction({
        month: "2026-11",
        description: "Mercado Central",
        amountCents: 9500,
        categoryId: categoryUuid,
        ownerMemberId: memberUuid,
        dueDate: "2026-11-12",
        paid: true,
        paidOn: "2026-11-12",
      });

      expect(res).toEqual({
        ok: false,
        error: "O mês 2026-10 está fechado para edição.",
      });
      expect(deleteExpense).toHaveBeenCalledWith(expenseUuid);
    });

    it("retorna mensagem amigável se a consulta de duplicidade falhar no banco", async () => {
      vi.mocked(db.select).mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockRejectedValue(new Error("connection refused")),
          }),
        }),
      } as unknown as ReturnType<typeof db.select>);

      const res = await confirmScannedExpenseAction({
        month: "2026-11",
        description: "Energisa",
        amountCents: 20000,
        categoryId: categoryUuid,
        ownerMemberId: memberUuid,
        dueDate: "2026-11-20",
      });

      expect(res).toEqual({
        ok: false,
        error: "Ocorreu um erro ao verificar duplicidade da despesa.",
      });
      expect(saveExpense).not.toHaveBeenCalled();
    });
  });

  describe("confirmReceiptMatchAction", () => {
    it("retorna mensagem amigável se o banco falhar ao consultar a despesa", async () => {
      vi.mocked(db.select).mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockRejectedValue(new Error("relation does not exist")),
          }),
        }),
      } as unknown as ReturnType<typeof db.select>);

      const res = await confirmReceiptMatchAction({
        expenseId: expenseUuid,
        paidOn: "2026-11-15",
      });

      expect(res).toEqual({
        ok: false,
        error: "Ocorreu um erro ao consultar a despesa.",
      });
      expect(markPaid).not.toHaveBeenCalled();
    });
    it("rejeita despesa inexistente ou de outra família (isolamento por family_id)", async () => {
      mockSelectWhereLimit([]);

      const res = await confirmReceiptMatchAction({
        expenseId: expenseUuid,
        paidOn: "2026-11-15",
      });

      expect(res).toEqual({ ok: false, error: "Despesa não encontrada." });
      expect(markPaid).not.toHaveBeenCalled();
    });

    it("impede confirmar despesa que já está paga", async () => {
      mockSelectWhereLimit([{ id: expenseUuid, status: "pago" }]);

      const res = await confirmReceiptMatchAction({
        expenseId: expenseUuid,
        paidOn: "2026-11-15",
      });

      expect(res).toEqual({ ok: false, error: "Esta despesa já está marcada como paga." });
      expect(markPaid).not.toHaveBeenCalled();
    });

    it("propaga erro de permissão ou mês fechado vindo de markPaid", async () => {
      mockSelectWhereLimit([{ id: expenseUuid, status: "pendente" }]);
      vi.mocked(markPaid).mockResolvedValueOnce({
        ok: false,
        error: "Você só pode alterar despesas próprias ou da Família.",
      });

      const res = await confirmReceiptMatchAction({
        expenseId: expenseUuid,
        paidOn: "2026-11-15",
      });

      expect(res).toEqual({
        ok: false,
        error: "Você só pode alterar despesas próprias ou da Família.",
      });
    });

    it("reutiliza markPaid com paidOn válido e confirma pagamento", async () => {
      mockSelectWhereLimit([{ id: expenseUuid, status: "pendente" }]);
      vi.mocked(markPaid).mockResolvedValueOnce({ ok: true });

      const res = await confirmReceiptMatchAction({
        expenseId: expenseUuid,
        paidOn: "2026-11-15",
      });

      expect(res).toEqual({ ok: true, id: expenseUuid });
      expect(markPaid).toHaveBeenCalledWith({
        id: expenseUuid,
        paidOn: "2026-11-15",
      });
    });
  });
});
