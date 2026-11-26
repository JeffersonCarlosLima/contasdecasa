import {
  cleanEntityName,
  extractCpfOrCnpj,
  extractLabeledField,
  extractMoneyFromSnippet,
  findDigitableLineCandidates,
  normalizeOcrLines,
  parsePtBrDateToIso,
  stripAccentsUpper,
  type OcrLineInput,
  type OcrParseInput,
} from "./boleto-utils";
import {
  boletoScanSchema,
  LOW_CONFIDENCE_THRESHOLD,
  type BoletoConfidence,
  type BoletoScan,
  type OcrWarning,
} from "./types";

const DUE_DATE_LABELS = [
  /\bDATA\s+DE\s+VENCIMENTO\b/,
  /\bDATA\s+VENCIMENTO\b/,
  /\bVENCIMENTO\b/,
  /\bVENC\.?\b/,
  /\bVCTO\.?\b/,
];

const AMOUNT_LABELS = [
  /\bVALOR\s+DO\s+DOCUMENTO\b/,
  /\bVALOR\s+COBRADO\b/,
  /\bVALOR\s+A\s+PAGAR\b/,
  /\bVALOR\s+TOTAL\b/,
  /\bVALOR\s+DOCUMENTO\b/,
  /\(\s*=\s*\)\s*VALOR\b/,
  /\bVALOR\s*\(?\s*R\$\s*\)?\b/,
  /\bVALOR\b/,
];

const PAYEE_LABELS = [
  /\bNOME\s+DO\s+BENEFICIARIO\b/,
  /\bBENEFICIARIO\s*\/\s*CEDENTE\b/,
  /\bBENEFICIARIO\b/,
  /\bCEDENTE\b/,
  /\bFAVORECIDO\b/,
  /\bCONCESSIONARIA\b/,
  /\bORGAO\s+RECEBEDOR\b/,
];

const PAYEE_NOISE_PATTERNS = [
  /^PAGAVEL\b/,
  /^ATE\s+O\s+VENCIMENTO\b/,
  /^RECIBO\s+DO\b/,
  /^FICHA\s+DE\s+COMPENSACAO\b/,
  /^AUTENTICACAO\b/,
  /^CORTE\s+AQUI\b/,
  /^CPF\b/,
  /^CNPJ\b/,
];

function isValidPayeeCandidate(value: string): boolean {
  const upper = stripAccentsUpper(value);
  return !PAYEE_NOISE_PATTERNS.some((p) => p.test(upper));
}

function extractPayee(lines: OcrLineInput[]) {
  return extractLabeledField(lines, PAYEE_LABELS, (raw) => {
    const cleaned = cleanEntityName(raw);
    if (!cleaned || !isValidPayeeCandidate(cleaned)) return null;
    return cleaned;
  });
}

function extractFallbackAmount(lines: OcrLineInput[]) {
  for (const line of lines) {
    const match = line.text.match(/R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/);
    if (!match) continue;
    const cents = extractMoneyFromSnippet(match[0]);
    if (cents !== null) {
      return { value: cents, confidence: line.conf };
    }
  }
  return null;
}

function computeOverallConfidence(conf: BoletoConfidence): number | undefined {
  const values = [
    conf.digitableLine,
    conf.amountCents,
    conf.dueDate,
    conf.payee,
    conf.payeeDocument,
  ].filter((v): v is number => v !== undefined);

  if (values.length === 0) return undefined;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Number((sum / values.length).toFixed(4));
}

function pushLowConfidenceWarnings(
  warnings: OcrWarning[],
  confidence: BoletoConfidence,
): void {
  const fields: Array<{ key: keyof BoletoConfidence; label: string }> = [
    { key: "digitableLine", label: "linha digitável" },
    { key: "amountCents", label: "valor" },
    { key: "dueDate", label: "vencimento" },
    { key: "payee", label: "beneficiário" },
    { key: "payeeDocument", label: "CPF/CNPJ do beneficiário" },
  ];

  for (const { key, label } of fields) {
    const score = confidence[key];
    if (score !== undefined && score < LOW_CONFIDENCE_THRESHOLD) {
      warnings.push({
        code: "BAIXA_CONFIANCA",
        field: key,
        message: `Confira o campo ${label} (leitura com baixa confiança).`,
      });
    }
  }
}

export interface ParseBoletoOptions {
  referenceDate?: Date;
}

/**
 * Extrai os campos de um boleto (bancário 47 dígitos ou arrecadação 48 dígitos)
 * a partir da resposta do OCR. Quando a linha digitável tem DV válido,
 * valor e vencimento da linha prevalecem sobre o texto.
 */
export function parseBoleto(
  input: OcrParseInput,
  options: ParseBoletoOptions = {},
): BoletoScan {
  const lines = normalizeOcrLines(input);
  const warnings: OcrWarning[] = [];

  if (input.hasPartialFailure) {
    warnings.push({
      code: "PAGINA_COM_ERRO",
      message: "Algumas páginas do documento falharam na leitura. Confira todos os campos.",
    });
  }

  const lineCandidates = findDigitableLineCandidates(lines, options.referenceDate);
  const validCandidate = lineCandidates.find((c) => c.parsed.valid);
  const invalidCandidate = !validCandidate ? lineCandidates[0] : undefined;

  if (invalidCandidate) {
    warnings.push({
      code: "DV_INVALIDO",
      field: "digitableLine",
      message: "A linha digitável lida apresentou dígito verificador inválido; confira os dados.",
    });
  }

  const textAmount =
    extractLabeledField(lines, AMOUNT_LABELS, extractMoneyFromSnippet) ??
    extractFallbackAmount(lines);

  const textDueDate = extractLabeledField(lines, DUE_DATE_LABELS, parsePtBrDateToIso);
  const payeeField = extractPayee(lines);
  const payeeDocField = extractCpfOrCnpj(lines);

  let boletoType: BoletoScan["boletoType"] = null;
  let digitableLine: string | null = null;
  let barcode: string | null = null;
  let amountCents: number | null = textAmount?.value ?? null;
  let dueDate: string | null = textDueDate?.value ?? null;

  const confidence: BoletoConfidence = {
    payee: payeeField?.confidence,
    payeeDocument: payeeDocField?.confidence,
    amountCents: textAmount?.confidence,
    dueDate: textDueDate?.confidence,
  };

  if (validCandidate) {
    const parsed = validCandidate.parsed;
    boletoType = parsed.boletoType;
    digitableLine = parsed.digitableLine;
    barcode = parsed.barcode;
    confidence.digitableLine = validCandidate.confidence;

    if (parsed.amountCents !== null) {
      if (
        textAmount &&
        textAmount.value !== parsed.amountCents &&
        !(parsed.amountCents === 0 && textAmount.value === 0)
      ) {
        warnings.push({
          code: "VALOR_DIVERGENTE",
          field: "amountCents",
          message: "O valor impresso no texto diverge do valor codificado na linha digitável.",
        });
      }
      amountCents = parsed.amountCents;
      confidence.amountCents = validCandidate.confidence ?? textAmount?.confidence;
    }

    if (parsed.boletoType === "bancario") {
      if (parsed.dueDate !== null) {
        if (textDueDate && textDueDate.value !== parsed.dueDate) {
          warnings.push({
            code: "VENCIMENTO_DIVERGENTE",
            field: "dueDate",
            message: "A data de vencimento no texto diverge do fator da linha digitável.",
          });
        }
        dueDate = parsed.dueDate;
        confidence.dueDate = validCandidate.confidence ?? textDueDate?.confidence;
      } else {
        dueDate = textDueDate?.value ?? null;
      }
    } else {
      // Linha de arrecadação (48 dígitos) não possui fator de vencimento: usa data do texto.
      dueDate = textDueDate?.value ?? null;
    }
  }

  if (amountCents === 0) {
    warnings.push({
      code: "VALOR_ZERO",
      field: "amountCents",
      message: "O boleto está sem valor definido (valor zerado / em aberto).",
    });
  }

  if (dueDate === null) {
    warnings.push({
      code: "VENCIMENTO_AUSENTE",
      field: "dueDate",
      message: "Não foi possível identificar a data de vencimento.",
    });
  }

  pushLowConfidenceWarnings(warnings, confidence);
  confidence.overall = computeOverallConfidence(confidence);

  return boletoScanSchema.parse({
    kind: "boleto",
    boletoType,
    amountCents,
    dueDate,
    payee: payeeField?.value ?? null,
    payeeDocument: payeeDocField?.value ?? null,
    digitableLine,
    barcode,
    confidence,
    warnings,
    hasPartialFailure: Boolean(input.hasPartialFailure),
  });
}
