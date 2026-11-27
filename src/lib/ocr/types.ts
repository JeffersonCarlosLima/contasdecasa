import { z } from "zod";

export const LOW_CONFIDENCE_THRESHOLD = 0.8;

export const ocrDocumentKindSchema = z.enum(["boleto", "comprovante", "auto"]);
export type OcrDocumentKind = z.infer<typeof ocrDocumentKindSchema>;

export const ocrErrorCodeSchema = z.enum([
  "NOT_CONFIGURED",
  "UNAUTHORIZED",
  "INVALID_FILE",
  "FILE_TOO_LARGE",
  "TIMEOUT",
  "CANCELED",
  "UNAVAILABLE",
  "INVALID_RESPONSE",
  "UNRECOGNIZED",
]);
export type OcrErrorCode = z.infer<typeof ocrErrorCodeSchema>;

export const OCR_ERROR_MESSAGES: Record<OcrErrorCode, string> = {
  NOT_CONFIGURED: "O leitor de documentos não está configurado no servidor.",
  UNAUTHORIZED: "Falha de autenticação com o leitor de documentos.",
  INVALID_FILE: "Arquivo inválido, ilegível ou protegido por senha.",
  FILE_TOO_LARGE: "Arquivo grande demais. Envie um arquivo menor.",
  TIMEOUT: "O leitor demorou demais. Tente de novo ou preencha à mão.",
  CANCELED: "",
  UNAVAILABLE: "O leitor de documentos está indisponível no momento. Tente novamente em instantes.",
  INVALID_RESPONSE: "Não foi possível interpretar a resposta do leitor de documentos.",
  UNRECOGNIZED: "Não conseguimos ler este documento. Tente uma foto mais nítida ou preencha à mão.",
};

export const ocrErrorPayloadSchema = z.object({
  code: ocrErrorCodeSchema,
  message: z.string(),
});
export type OcrErrorPayload = z.infer<typeof ocrErrorPayloadSchema>;

export class OcrError extends Error {
  readonly code: OcrErrorCode;
  readonly statusCode?: number;
  readonly retryable: boolean;

  constructor(
    code: OcrErrorCode,
    message: string = OCR_ERROR_MESSAGES[code],
    options?: { statusCode?: number; retryable?: boolean; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "OcrError";
    this.code = code;
    this.statusCode = options?.statusCode;
    this.retryable = options?.retryable ?? (code === "UNAVAILABLE" || code === "TIMEOUT");
  }

  toJSON(): OcrErrorPayload {
    return {
      code: this.code,
      message: this.message,
    };
  }
}

export function isOcrError(err: unknown): err is OcrError {
  return err instanceof OcrError;
}

export const indraOcrLineSchema = z.object({
  box: z.array(z.number()).length(4),
  text: z.string(),
  conf: z.number().min(0).max(1),
});
export type IndraOcrLine = z.infer<typeof indraOcrLineSchema>;

export const indraOcrPageSchema = z.object({
  page: z.number().int().nonnegative(),
  source: z.enum(["ocr", "text", "hybrid", "error"]),
  rotation: z.number().optional().default(0),
  note: z.string().nullable().optional(),
  text: z.string().optional().default(""),
  markdown: z.string().optional().default(""),
  lines: z.array(indraOcrLineSchema).optional().default([]),
  blocks: z.array(z.unknown()).optional().default([]),
  timings: z.record(z.string(), z.number()).optional(),
});
export type IndraOcrPage = z.infer<typeof indraOcrPageSchema>;

export const indraOcrResponseSchema = z.object({
  pages: z.array(indraOcrPageSchema),
});
export type IndraOcrResponse = z.infer<typeof indraOcrResponseSchema>;

export const ocrLineWithPageSchema = indraOcrLineSchema.extend({
  page: z.number().int().nonnegative(),
});
export type OcrLineWithPage = z.infer<typeof ocrLineWithPageSchema>;

export const ocrResultSchema = z.object({
  kind: ocrDocumentKindSchema,
  pages: z.array(indraOcrPageSchema),
  text: z.string(),
  lines: z.array(ocrLineWithPageSchema),
  failedPages: z.array(z.number().int().nonnegative()),
  hasPartialFailure: z.boolean(),
  durationMs: z.number().nonnegative(),
});
export type OcrResult = z.infer<typeof ocrResultSchema>;

export const ocrWarningCodeSchema = z.enum([
  "BAIXA_CONFIANCA",
  "PAGINA_COM_ERRO",
  "DV_INVALIDO",
  "VALOR_DIVERGENTE",
  "VENCIMENTO_DIVERGENTE",
  "VALOR_ZERO",
  "VENCIMENTO_AUSENTE",
  "DATA_AUSENTE",
  "BENEFICIARIO_AUSENTE",
]);
export type OcrWarningCode = z.infer<typeof ocrWarningCodeSchema>;

export const ocrWarningSchema = z.object({
  code: ocrWarningCodeSchema,
  field: z.string().optional(),
  message: z.string(),
});
export type OcrWarning = z.infer<typeof ocrWarningSchema>;

const confidenceScoreSchema = z.number().min(0).max(1);

export const boletoConfidenceSchema = z.object({
  amountCents: confidenceScoreSchema.optional(),
  dueDate: confidenceScoreSchema.optional(),
  payee: confidenceScoreSchema.optional(),
  payeeDocument: confidenceScoreSchema.optional(),
  digitableLine: confidenceScoreSchema.optional(),
  overall: confidenceScoreSchema.optional(),
});
export type BoletoConfidence = z.infer<typeof boletoConfidenceSchema>;

export const boletoScanSchema = z.object({
  id: z.string().trim().min(1),
  pageIndex: z.number().int().nonnegative(),
  kind: z.literal("boleto"),
  boletoType: z.enum(["bancario", "arrecadacao"]).nullable(),
  amountCents: z.number().int().nonnegative().nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  payee: z.string().trim().min(1).nullable(),
  payeeDocument: z.string().trim().min(1).nullable(),
  digitableLine: z.string().regex(/^\d{47}$|^\d{48}$/).nullable(),
  barcode: z.string().regex(/^\d{44}$/).nullable(),
  confidence: boletoConfidenceSchema,
  warnings: z.array(ocrWarningSchema).default([]),
  hasPartialFailure: z.boolean().default(false),
});
export type BoletoScan = z.infer<typeof boletoScanSchema>;

export const boletosScanSchema = z.object({
  kind: z.literal("boletos"),
  items: z.array(boletoScanSchema),
  hasPartialFailure: z.boolean().default(false),
});
export type BoletosScan = z.infer<typeof boletosScanSchema>;

export const comprovanteMethodSchema = z.enum(["pix", "ted", "boleto", "cartao"]);
export type ComprovanteMethod = z.infer<typeof comprovanteMethodSchema>;

export const comprovanteConfidenceSchema = z.object({
  amountCents: confidenceScoreSchema.optional(),
  paidOn: confidenceScoreSchema.optional(),
  payee: confidenceScoreSchema.optional(),
  payerName: confidenceScoreSchema.optional(),
  transactionId: confidenceScoreSchema.optional(),
  method: confidenceScoreSchema.optional(),
  overall: confidenceScoreSchema.optional(),
});
export type ComprovanteConfidence = z.infer<typeof comprovanteConfidenceSchema>;

export const comprovanteScanSchema = z.object({
  kind: z.literal("comprovante"),
  amountCents: z.number().int().nonnegative().nullable(),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  payee: z.string().trim().min(1).nullable(),
  payerName: z.string().trim().min(1).nullable().optional(),
  transactionId: z.string().trim().min(1).nullable().optional(),
  method: comprovanteMethodSchema.nullable().optional(),
  confidence: comprovanteConfidenceSchema,
  warnings: z.array(ocrWarningSchema).default([]),
  hasPartialFailure: z.boolean().default(false),
});
export type ComprovanteScan = z.infer<typeof comprovanteScanSchema>;

export const scanResultSchema = z.discriminatedUnion("kind", [
  boletosScanSchema,
  comprovanteScanSchema,
]);
export type ScanResult = z.infer<typeof scanResultSchema>;
