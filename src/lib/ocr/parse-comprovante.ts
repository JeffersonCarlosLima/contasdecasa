import {
  cleanEntityName,
  extractLabeledField,
  extractMoneyFromSnippet,
  normalizeOcrLines,
  parsePtBrDateToIso,
  stripAccentsUpper,
  type OcrLineInput,
  type OcrParseInput,
} from "./boleto-utils";
import {
  comprovanteScanSchema,
  LOW_CONFIDENCE_THRESHOLD,
  type ComprovanteConfidence,
  type ComprovanteMethod,
  type ComprovanteScan,
  type OcrWarning,
} from "./types";

const AMOUNT_LABELS = [
  /\bVALOR\s+PAGO\b/,
  /\bVALOR\s+DA\s+TRANSFERENCIA\b/,
  /\bVALOR\s+DO\s+PAGAMENTO\b/,
  /\bVALOR\s+DO\s+PIX\b/,
  /\bVALOR\s+TOTAL\b/,
  /\bVALOR\s+ORIGINAL\b/,
  /\bVALOR\b/,
];

const PAID_ON_LABELS = [
  /\bDATA\s+DO\s+PAGAMENTO\b/,
  /\bDATA\s+DA\s+TRANSFERENCIA\b/,
  /\bDATA\s+DA\s+TRANSACAO\b/,
  /\bPAGO\s+EM\b/,
  /\bEFETUADO\s+EM\b/,
  /\bREALIZADO\s+EM\b/,
  /\bDATA\s*(?:E|\/)\s*HORA\b/,
  /\bDATA\b/,
];

const PAYEE_LABELS = [
  /\bFAVORECIDO\b/,
  /\bRECEBEDOR\b/,
  /\bBENEFICIARIO\b/,
  /\bDESTINATARIO\b/,
  /\bQUEM\s+RECEBEU\b/,
  /\bNOME\s+DO\s+RECEBEDOR\b/,
  /\bPARA\b/,
];

const PAYER_LABELS = [
  /\bPAGADOR\b/,
  /\bORDENANTE\b/,
  /\bREMETENTE\b/,
  /\bQUEM\s+PAGOU\b/,
  /\bNOME\s+DO\s+PAGADOR\b/,
];

const TRANSACTION_ID_LABELS = [
  /\bID\s+DA\s+TRANSACAO\b/,
  /\bIDENTIFICACAO\s+DA\s+TRANSACAO\b/,
  /\bCODIGO\s+DA\s+TRANSACAO\b/,
  /\bAUTENTICACAO\s+BANCARIA\b/,
  /\bCODIGO\s+DE\s+AUTENTICACAO\b/,
  /\bAUTENTICACAO\b/,
  /\bEND\s*TO\s*END\b/,
  /\bPROTOCOLO\b/,
  /\bNSU\b/,
  /\bCONTROLE\b/,
];

function extractTransactionIdValue(raw: string): string | null {
  const token = raw.trim().match(/^[A-Za-z0-9._\-/]{6,64}/);
  if (!token) return null;
  const value = token[0];
  if (!/\d/.test(value)) return null;
  return value;
}

function extractSectionedName(
  lines: OcrLineInput[],
  sectionRegex: RegExp,
): { value: string; confidence?: number } | null {
  for (let i = 0; i < lines.length; i++) {
    const upper = stripAccentsUpper(lines[i]!.text);
    if (!sectionRegex.test(upper)) continue;

    for (let j = i + 1; j <= Math.min(i + 4, lines.length - 1); j++) {
      const candidateLine = lines[j]!;
      const candidateUpper = stripAccentsUpper(candidateLine.text);
      if (/^(NOME|RAZAO\s+SOCIAL)\b/.test(candidateUpper)) {
        const after = candidateLine.text.replace(/^(?:Nome|Raz[aã]o\s+Social)\s*[:\-–]?\s*/i, "").trim();
        const cleaned = cleanEntityName(after);
        if (cleaned) {
          return { value: cleaned, confidence: candidateLine.conf };
        }
      }
    }
  }
  return null;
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

function extractFallbackDate(lines: OcrLineInput[]) {
  for (const line of lines) {
    const iso = parsePtBrDateToIso(line.text);
    if (iso) {
      return { value: iso, confidence: line.conf };
    }
  }
  return null;
}

function extractFallbackE2EId(lines: OcrLineInput[]) {
  for (const line of lines) {
    const match = line.text.match(/\b(E\d{8}\d{12}[A-Za-z0-9]{11})\b/);
    if (match) {
      return { value: match[1]!, confidence: line.conf };
    }
  }
  return null;
}

function detectMethod(lines: OcrLineInput[]): {
  value: ComprovanteMethod | null;
  confidence?: number;
} {
  for (const line of lines) {
    const upper = stripAccentsUpper(line.text);
    if (/\bPIX\b|\bCHAVE\s+PIX\b|\bE\d{20}[A-Z0-9]{11}\b/.test(upper)) {
      return { value: "pix", confidence: line.conf };
    }
    if (/\bTED\b|\bTRANSFERENCIA\s+ELETRONICA\b/.test(upper)) {
      return { value: "ted", confidence: line.conf };
    }
    if (/\bBOLETO\b|\bLINHA\s+DIGITAVEL\b|\bARRECADACAO\b|\bCONVENIO\b/.test(upper)) {
      return { value: "boleto", confidence: line.conf };
    }
    if (/\bCARTAO\b|\bCREDITO\b|\bDEBITO\b/.test(upper)) {
      return { value: "cartao", confidence: line.conf };
    }
  }
  return { value: null };
}

function computeOverallConfidence(conf: ComprovanteConfidence): number | undefined {
  const values = [
    conf.amountCents,
    conf.paidOn,
    conf.payee,
    conf.payerName,
    conf.transactionId,
    conf.method,
  ].filter((v): v is number => v !== undefined);

  if (values.length === 0) return undefined;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Number((sum / values.length).toFixed(4));
}

function pushLowConfidenceWarnings(
  warnings: OcrWarning[],
  confidence: ComprovanteConfidence,
): void {
  const fields: Array<{ key: keyof ComprovanteConfidence; label: string }> = [
    { key: "amountCents", label: "valor" },
    { key: "paidOn", label: "data do pagamento" },
    { key: "payee", label: "favorecido" },
    { key: "transactionId", label: "identificador da transação" },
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

/**
 * Extrai os campos de um comprovante de pagamento (Pix, TED, boleto, cartão)
 * a partir do resultado do OCR.
 */
export function parseComprovante(input: OcrParseInput): ComprovanteScan {
  const lines = normalizeOcrLines(input);
  const warnings: OcrWarning[] = [];

  if (input.hasPartialFailure) {
    warnings.push({
      code: "PAGINA_COM_ERRO",
      message: "Algumas páginas do documento falharam na leitura. Confira todos os campos.",
    });
  }

  const amountField =
    extractLabeledField(lines, AMOUNT_LABELS, extractMoneyFromSnippet) ??
    extractFallbackAmount(lines);

  const paidOnField =
    extractLabeledField(lines, PAID_ON_LABELS, parsePtBrDateToIso) ??
    extractFallbackDate(lines);

  const payeeField =
    extractSectionedName(lines, /\b(QUEM\s+RECEBEU|DADOS\s+DO\s+RECEBEDOR|DADOS\s+DO\s+FAVORECIDO)\b/) ??
    extractLabeledField(lines, PAYEE_LABELS, cleanEntityName);

  const payerField =
    extractSectionedName(lines, /\b(QUEM\s+PAGOU|DADOS\s+DO\s+PAGADOR|DADOS\s+DE\s+ORIGEM)\b/) ??
    extractLabeledField(lines, PAYER_LABELS, cleanEntityName);

  const transactionIdField =
    extractLabeledField(lines, TRANSACTION_ID_LABELS, extractTransactionIdValue) ??
    extractFallbackE2EId(lines);

  const methodField = detectMethod(lines);

  const amountCents = amountField?.value ?? null;
  const paidOn = paidOnField?.value ?? null;
  const payee = payeeField?.value ?? null;

  if (amountCents === 0) {
    warnings.push({
      code: "VALOR_ZERO",
      field: "amountCents",
      message: "O comprovante indica valor zerado.",
    });
  }

  if (paidOn === null) {
    warnings.push({
      code: "DATA_AUSENTE",
      field: "paidOn",
      message: "Não foi possível identificar a data do pagamento.",
    });
  }

  if (payee === null) {
    warnings.push({
      code: "BENEFICIARIO_AUSENTE",
      field: "payee",
      message: "Não foi possível identificar o favorecido/recebedor.",
    });
  }

  const confidence: ComprovanteConfidence = {
    amountCents: amountField?.confidence,
    paidOn: paidOnField?.confidence,
    payee: payeeField?.confidence,
    payerName: payerField?.confidence,
    transactionId: transactionIdField?.confidence,
    method: methodField.confidence,
  };

  pushLowConfidenceWarnings(warnings, confidence);
  confidence.overall = computeOverallConfidence(confidence);

  return comprovanteScanSchema.parse({
    kind: "comprovante",
    amountCents,
    paidOn,
    payee,
    payerName: payerField?.value ?? null,
    transactionId: transactionIdField?.value ?? null,
    method: methodField.value,
    confidence,
    warnings,
    hasPartialFailure: Boolean(input.hasPartialFailure),
  });
}
