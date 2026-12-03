import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/session", () => ({
  requireMember: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  isOcrEnabled: vi.fn(() => true),
  getOcrEnv: vi.fn(() => ({
    url: "https://ocr.rootflow.pro",
    token: "tok",
    timeoutMs: 180_000,
    maxPages: 20,
  })),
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

vi.mock("@/app/(app)/despesas/actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/(app)/despesas/actions")>();
  return {
    ...actual,
    markPaid: vi.fn(),
  };
});

vi.mock("@/db", () => ({
  db: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    transaction: vi.fn(),
  },
}));

import { db } from "@/db";
import { markPaid } from "@/app/(app)/despesas/actions";
import { isOcrEnabled } from "@/lib/env";
import { fingerprint } from "@/lib/import/fingerprint";
import { normalizeDescription } from "@/lib/import/normalize";
import { scanDocument } from "@/lib/ocr/client";
import { ocrRateLimiter } from "@/lib/ocr/limits";
import { findMatchingExpenses } from "@/lib/ocr/match";
import { OcrError } from "@/lib/ocr/types";
import { assertMonthOpen } from "@/lib/period";
import { requireMember } from "@/lib/session";
import {
  confirmReceiptMatchAction,
  confirmScannedExpenseAction,
  confirmScannedExpensesAction,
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

function makeFormData(
  bytes: Uint8Array,
  kind = "boleto",
  name = "doc.bin",
  mime = "application/octet-stream"
) {
  const fd = new FormData();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  fd.set("kind", kind);
  fd.set("file", new File([copy.buffer], name, { type: mime }));
  return fd;
}

function mockSelectWhere(rows: unknown[]) {
  vi.mocked(db.select).mockReturnValueOnce({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockResolvedValue(rows),
    }),
  } as unknown as ReturnType<typeof db.select>);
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
  const expenseUuid2 = "c0000000-0000-4000-8000-000000000002";

  const mockSessionMember = {
    user: { id: "usr_1" },
    member: { id: memberUuid, role: "membro" as const },
    familyId: "fam_A",
    role: "membro" as const,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.select).mockReset();
    vi.mocked(db.insert).mockReset();
    vi.mocked(db.update).mockReset();
    vi.mocked(db.transaction).mockReset();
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
        mockSelectWhere([]);
        mockSelectImportRules([]);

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

    it("devolve { kind: 'boletos', items } com duplicateWarning por item e sugestão por importRules", async () => {
      vi.mocked(scanDocument).mockResolvedValueOnce({
        kind: "boleto",
        pages: [
          {
            page: 0,
            source: "ocr",
            rotation: 0,
            text: "Beneficiário: Energisa Tocantins\nVencimento: 20/11/2026\nValor do Documento: R$ 210,50",
            markdown: "",
            lines: [
              { box: [0, 0, 100, 20], text: "Beneficiário: Energisa Tocantins", conf: 0.98 },
              { box: [0, 25, 100, 45], text: "Vencimento: 20/11/2026", conf: 0.98 },
              { box: [0, 50, 100, 70], text: "Valor do Documento: R$ 210,50", conf: 0.98 },
            ],
            blocks: [],
          },
          {
            page: 1,
            source: "ocr",
            rotation: 0,
            text: "Beneficiário: BRK Ambiental\nVencimento: 25/11/2026\nValor do Documento: R$ 89,90",
            markdown: "",
            lines: [
              { box: [0, 0, 100, 20], text: "Beneficiário: BRK Ambiental", conf: 0.97 },
              { box: [0, 25, 100, 45], text: "Vencimento: 25/11/2026", conf: 0.97 },
              { box: [0, 50, 100, 70], text: "Valor do Documento: R$ 89,90", conf: 0.97 },
            ],
            blocks: [],
          },
        ],
        text: "Beneficiário: Energisa Tocantins\nVencimento: 20/11/2026\nValor do Documento: R$ 210,50",
        lines: [
          { page: 0, box: [0, 0, 100, 20], text: "Beneficiário: Energisa Tocantins", conf: 0.98 },
          { page: 0, box: [0, 25, 100, 45], text: "Vencimento: 20/11/2026", conf: 0.98 },
          { page: 0, box: [0, 50, 100, 70], text: "Valor do Documento: R$ 210,50", conf: 0.98 },
          { page: 1, box: [0, 0, 100, 20], text: "Beneficiário: BRK Ambiental", conf: 0.97 },
          { page: 1, box: [0, 25, 100, 45], text: "Vencimento: 25/11/2026", conf: 0.97 },
          { page: 1, box: [0, 50, 100, 70], text: "Valor do Documento: R$ 89,90", conf: 0.97 },
        ],
        failedPages: [],
        hasPartialFailure: false,
        durationMs: 90,
      });

      const energisaFp = fingerprint({
        familyId: "fam_A",
        paymentMethodId: null,
        date: "2026-11-20",
        amountCents: 21050,
        descriptionNormalized: normalizeDescription("Energisa Tocantins"),
        externalId: null,
      });

      const dupRow = {
        id: expenseUuid,
        description: "Energisa Tocantins",
        amountCents: 21050,
        dueDate: "2026-11-20",
        referenceMonth: "2026-11-01",
        fingerprint: energisaFp,
      };
      mockSelectWhere([dupRow]);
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
        expect(res.scan.kind).toBe("boletos");
        if (res.scan.kind === "boletos") {
          expect(res.scan.items.length).toBeGreaterThanOrEqual(1);
          const firstItem = res.scan.items[0]!;
          expect(res.itemMetaById[firstItem.id]?.duplicateExpense?.id).toBe(expenseUuid);
          expect(res.itemMetaById[firstItem.id]?.duplicateWarning).toContain("Energisa Tocantins");
          expect(res.itemMetaById[firstItem.id]?.suggestion.categoryId).toBe(categoryUuid);
          expect(res.itemMetaById[firstItem.id]?.suggestion.ownerMemberId).toBe(memberUuid);
        }
      }
    });

    it("processa fixture real varios-boletos.json (3 boletos em 2 páginas, 1 repetido, 1 arrecadação) com duplicateWarning por item", async () => {
      const raw = JSON.parse(
        readFileSync(resolve(process.cwd(), "tests/fixtures/ocr/varios-boletos.json"), "utf8")
      ) as {
        pages: Array<{
          page: number;
          source: "ocr" | "text" | "hybrid" | "error";
          rotation: number;
          note?: string;
          text: string;
          markdown: string;
          lines: Array<{ box: number[]; text: string; conf: number }>;
          blocks: unknown[];
        }>;
      };

      vi.mocked(scanDocument).mockResolvedValueOnce({
        kind: "boleto",
        pages: raw.pages,
        text: raw.pages.map((p) => p.text).join("\n\n"),
        lines: raw.pages.flatMap((p) => p.lines.map((l) => ({ ...l, page: p.page }))),
        failedPages: [],
        hasPartialFailure: false,
        durationMs: 610,
      });

      const aguaFp = fingerprint({
        familyId: "fam_A",
        paymentMethodId: null,
        date: "2026-12-15",
        amountCents: 13260,
        descriptionNormalized: normalizeDescription("COMPANHIA DE AGUA ESTADUAL S/A"),
        externalId: "826900000017326000882026612150000091876543210002",
      });

      mockSelectWhere([
        {
          id: expenseUuid2,
          description: "Água Estadual",
          amountCents: 13260,
          dueDate: "2026-12-15",
          referenceMonth: "2026-12-01",
          fingerprint: aguaFp,
        },
      ]);
      mockSelectImportRules([]);

      const res = await scanDocumentAction(makeFormData(PDF_BYTES, "boleto"));
      expect(res.ok).toBe(true);
      if (res.ok && res.scan.kind === "boletos") {
        expect(res.scan.items).toHaveLength(3);
        expect(res.scan.items.map((i) => i.boletoType)).toEqual([
          "bancario",
          "arrecadacao",
          "bancario",
        ]);
        expect(res.scan.items.map((i) => i.pageIndex)).toEqual([0, 0, 1]);
        expect(res.boletosMeta).toHaveLength(3);
        // Só o boleto da água (índice 1) tem aviso de duplicidade
        expect(res.boletosMeta[0]?.duplicateWarning).toBeNull();
        expect(res.boletosMeta[1]?.duplicateExpense?.id).toBe(expenseUuid2);
        expect(res.boletosMeta[1]?.duplicateWarning).toContain("Água Estadual");
        expect(res.boletosMeta[2]?.duplicateWarning).toBeNull();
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
      mockSelectWhere([]);
      mockSelectImportRules([]);

      const res = await scanDocumentAction(makeFormData(PNG_BYTES, "comprovante"));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.scan.kind).toBe("comprovante");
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
          where: vi.fn().mockRejectedValue(new Error("pg error")),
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

  describe("confirmScannedExpensesAction (lote transacional)", () => {
    it("salva N itens válidos numa única transação e devolve count e month para redirect", async () => {
      const insertValues = vi.fn().mockReturnValue({
        returning: vi
          .fn()
          .mockResolvedValueOnce([{ id: expenseUuid }])
          .mockResolvedValueOnce([{ id: expenseUuid2 }]),
      });

      vi.mocked(db.transaction).mockImplementationOnce(async (cb) => {
        const tx = {
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([]),
            }),
          }),
          insert: vi.fn().mockReturnValue({
            values: insertValues,
          }),
        };
        return cb(tx as never);
      });

      const res = await confirmScannedExpensesAction([
        {
          month: "2026-11",
          description: "Energisa",
          amountCents: 21050,
          categoryId: categoryUuid,
          ownerMemberId: memberUuid,
          dueDate: "2026-11-20",
          digitableLine: "00190500954014481606906809350314337370000021050",
        },
        {
          month: "2026-11",
          description: "BRK Ambiental",
          amountCents: 8990,
          categoryId: categoryUuid,
          ownerMemberId: memberUuid,
          dueDate: "2026-11-25",
          digitableLine: "826700000002899000100000123456789012345678901234",
        },
      ]);

      expect(res).toEqual({
        ok: true,
        count: 2,
        ids: [expenseUuid, expenseUuid2],
        month: "2026-11",
        duplicateWarnings: [],
      });
      expect(db.transaction).toHaveBeenCalledTimes(1);
      expect(insertValues).toHaveBeenCalledTimes(2);
    });

    it("derruba tudo se 1 item for inválido ou de outro dono (tudo ou nada)", async () => {
      const resInvalid = await confirmScannedExpensesAction([
        {
          month: "2026-11",
          description: "Energisa",
          amountCents: 21050,
          categoryId: categoryUuid,
          ownerMemberId: memberUuid,
          dueDate: "2026-11-20",
        },
        {
          month: "2026-11",
          description: "Inválida",
          amountCents: 0,
          categoryId: categoryUuid,
          ownerMemberId: memberUuid,
          dueDate: "2026-11-25",
        },
      ]);

      expect(resInvalid).toEqual({
        ok: false,
        error: "Informe um valor maior que zero.",
      });
      expect(db.transaction).not.toHaveBeenCalled();

      const resOtherOwner = await confirmScannedExpensesAction([
        {
          month: "2026-11",
          description: "Energisa",
          amountCents: 21050,
          categoryId: categoryUuid,
          ownerMemberId: memberUuid,
          dueDate: "2026-11-20",
        },
        {
          month: "2026-11",
          description: "Outro dono",
          amountCents: 5000,
          categoryId: categoryUuid,
          ownerMemberId: otherMemberUuid,
          dueDate: "2026-11-22",
        },
      ]);

      expect(resOtherOwner).toEqual({
        ok: false,
        error: "Você só pode lançar ou alterar despesas próprias ou da Família.",
      });
      expect(db.transaction).not.toHaveBeenCalled();
    });

    it("rejeita lote inteiro se algum item cair em mês fechado", async () => {
      vi.mocked(assertMonthOpen)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("O mês 2026-10 está fechado para edição."));

      const res = await confirmScannedExpensesAction([
        {
          month: "2026-11",
          description: "Atual",
          amountCents: 10000,
          categoryId: categoryUuid,
          ownerMemberId: memberUuid,
          dueDate: "2026-11-15",
        },
        {
          month: "2026-10",
          description: "Fechado",
          amountCents: 8000,
          categoryId: categoryUuid,
          ownerMemberId: memberUuid,
          dueDate: "2026-10-15",
        },
      ]);

      expect(res).toEqual({
        ok: false,
        error: "O mês 2026-10 está fechado para edição.",
      });
      expect(db.transaction).not.toHaveBeenCalled();
    });

    it("detecta duplicidade por fingerprint dentro da família sem falhar e mantém isolamento", async () => {
      const existingFp = fingerprint({
        familyId: "fam_A",
        paymentMethodId: null,
        date: "2026-11-20",
        amountCents: 20000,
        descriptionNormalized: normalizeDescription("Energisa"),
        externalId: "00190500954014481606906809350314337370000020000",
      });

      const insertValues = vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValueOnce([{ id: expenseUuid }]),
      });

      vi.mocked(db.transaction).mockImplementationOnce(async (cb) => {
        const tx = {
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([
                { id: "d0000000-0000-4000-8000-000000000099", fingerprint: existingFp },
              ]),
            }),
          }),
          insert: vi.fn().mockReturnValue({
            values: insertValues,
          }),
        };
        return cb(tx as never);
      });

      const res = await confirmScannedExpensesAction([
        {
          month: "2026-11",
          description: "Energisa",
          amountCents: 20000,
          categoryId: categoryUuid,
          ownerMemberId: memberUuid,
          dueDate: "2026-11-20",
          digitableLine: "00190500954014481606906809350314337370000020000",
        },
      ]);

      expect(res).toEqual({
        ok: true,
        count: 1,
        ids: [expenseUuid],
        month: "2026-11",
        duplicateWarnings: [
          {
            index: 0,
            existingExpenseId: "d0000000-0000-4000-8000-000000000099",
            message: "Já existia uma despesa com os mesmos dados.",
          },
        ],
      });
      // Garante que o insert gravou fingerprint null para não colidir no índice único parcial
      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          familyId: "fam_A",
          fingerprint: null,
        })
      );
    });
  });

  describe("confirmScannedExpenseAction (1 item)", () => {
    it("cria despesa já paga com paidOn delegando para o fluxo em lote", async () => {
      const insertValues = vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValueOnce([{ id: expenseUuid }]),
      });

      vi.mocked(db.transaction).mockImplementationOnce(async (cb) => {
        const tx = {
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([]),
            }),
          }),
          insert: vi.fn().mockReturnValue({
            values: insertValues,
          }),
        };
        return cb(tx as never);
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
        transactionId: "E123456",
      });

      expect(res).toEqual({ ok: true, id: expenseUuid });
      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          familyId: "fam_A",
          status: "pago",
          paidAt: new Date("2026-11-12T12:00:00Z"),
          paidByMemberId: memberUuid,
        })
      );
    });

    it("impede criar despesa já paga quando paidOn pertence a mês fechado", async () => {
      vi.mocked(assertMonthOpen)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("O mês 2026-10 está fechado para edição."));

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
      expect(db.transaction).not.toHaveBeenCalled();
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
