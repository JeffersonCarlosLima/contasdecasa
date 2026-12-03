import {
  cleanEntityName,
  extractCpfOrCnpj,
  extractLabeledField,
  extractMoneyFromSnippet,
  findDigitableLineCandidates,
  normalizeOcrLines,
  normalizeOcrPages,
  parsePtBrDateToIso,
  stripAccentsUpper,
  type DigitableLineCandidate,
  type OcrLineInput,
  type OcrParseInput,
} from "./boleto-utils";
import {
  boletoScanSchema,
  boletosScanSchema,
  LOW_CONFIDENCE_THRESHOLD,
  type BoletoConfidence,
  type BoletoScan,
  type BoletosScan,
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
  /(?<!(?:AGENCIA|CODIGO|COD\.?|AG\.?)(?:\s*[/\-]\s*|\s+(?:DO|DA|DE)\s+|\s+))\bBENEFICIARIO\b/,
  /(?<!(?:AGENCIA|CODIGO|COD\.?|AG\.?)(?:\s*[/\-]\s*|\s+(?:DO|DA|DE)\s+|\s+))\bCEDENTE\b/,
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
  /^(?:AGENCIA|AG\.?)\s*[/\-]\s*(?:CODIGO|COD\.?)\b/,
  /^(?:CODIGO|COD\.?)(?:\s+(?:DO|DA|DE))?\s+(?:BENEFICIARIO|CEDENTE)\b/,
];

const NON_PAYER_SECTION_PATTERN =
  /\b(?:BENEFICIARIO|CEDENTE|FAVORECIDO|CONCESSIONARIA|ORGAO\s+RECEBEDOR|SACADOR|AUTENTICACAO|RECIBO\s+DO\s+SACADO)\b/;

function isPayerLabelLine(normalizedUpper: string): boolean {
  if (/\bRECIBO\s+DO\s+SACADO\b/.test(normalizedUpper)) return false;
  return /\b(?:PAGADOR|SACADO)\b/.test(normalizedUpper);
}

function isValidPayeeCandidate(value: string): boolean {
  if (!/[A-Za-zÀ-ÿ]/.test(value)) return false;
  const upper = stripAccentsUpper(value);
  return !PAYEE_NOISE_PATTERNS.some((p) => p.test(upper));
}

function extractPayee(lines: OcrLineInput[]) {
  return extractLabeledField(
    lines,
    PAYEE_LABELS,
    (raw) => {
      const cleaned = cleanEntityName(raw);
      if (!cleaned || !isValidPayeeCandidate(cleaned)) return null;
      return cleaned;
    },
    { maxNextLines: 2 },
  );
}

function isInSameColumnBlock(payerLine: OcrLineInput, candidateLine: OcrLineInput): boolean {
  if (
    !payerLine.box ||
    payerLine.box.length !== 4 ||
    !candidateLine.box ||
    candidateLine.box.length !== 4
  ) {
    return true;
  }
  return (
    candidateLine.box[2]! >= payerLine.box[0]! - 40 &&
    candidateLine.box[0]! <= payerLine.box[2]! + 350
  );
}

function isSameHorizontalRow(a: OcrLineInput, b: OcrLineInput): boolean {
  if (!a.box || a.box.length !== 4 || !b.box || b.box.length !== 4) {
    return false;
  }
  return Math.abs(boxCenter(a.box).y - boxCenter(b.box).y) <= 20;
}

function collectPayerDocuments(lines: OcrLineInput[]): Set<string> {
  const docs = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const payerLine = lines[i]!;
    const normalized = stripAccentsUpper(payerLine.text);
    if (!isPayerLabelLine(normalized)) continue;

    // Quando o OCR ordena o valor da mesma linha visual imediatamente antes do rótulo "Pagador"
    const startIdx =
      i > 0 &&
      isSameHorizontalRow(payerLine, lines[i - 1]!) &&
      isInSameColumnBlock(payerLine, lines[i - 1]!) &&
      !NON_PAYER_SECTION_PATTERN.test(stripAccentsUpper(lines[i - 1]!.text))
        ? i - 1
        : i;

    let sawDocLabel = /\b(?:CNPJ|CPF)\b/.test(normalized);
    const maxEnd = Math.min(lines.length, i + 6);

    for (let j = startIdx; j < maxEnd; j++) {
      const candidateLine = lines[j]!;
      if (!isInSameColumnBlock(payerLine, candidateLine)) {
        continue;
      }

      const candidateUpper = stripAccentsUpper(candidateLine.text);
      if (j > i && NON_PAYER_SECTION_PATTERN.test(candidateUpper)) {
        break;
      }
      if (/\b(?:CNPJ|CPF)\b/.test(candidateUpper)) {
        sawDocLabel = true;
      }

      const direct = extractCpfOrCnpj([candidateLine]);
      if (direct) {
        docs.add(direct.value);
        break;
      }

      if (sawDocLabel) {
        const bareMatch = candidateLine.text.match(/\b(\d{14}|\d{11})\b/);
        if (bareMatch) {
          docs.add(bareMatch[1]!);
          break;
        }
      }
    }
  }

  return docs;
}

function extractPayeeDocument(lines: OcrLineInput[]) {
  const payerDocs = collectPayerDocuments(lines);
  const candidateLines = lines.filter((line) => {
    const normalized = stripAccentsUpper(line.text);
    if (isPayerLabelLine(normalized)) return false;
    const doc = extractCpfOrCnpj([line]);
    if (doc && payerDocs.has(doc.value)) return false;
    return true;
  });

  for (const pattern of PAYEE_LABELS) {
    for (let i = 0; i < candidateLines.length; i++) {
      const normalized = stripAccentsUpper(candidateLines[i]!.text);
      if (!pattern.test(normalized)) continue;

      const docNearPayee = extractCpfOrCnpj(candidateLines.slice(i, i + 4));
      if (docNearPayee) {
        return docNearPayee;
      }
    }
  }

  return extractCpfOrCnpj(candidateLines);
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

function boxCenter(box: number[]): { x: number; y: number } {
  return {
    x: (box[0]! + box[2]!) / 2,
    y: (box[1]! + box[3]!) / 2,
  };
}

function lineDistanceToCandidate(
  line: OcrLineInput,
  lineIndex: number,
  candidate: DigitableLineCandidate,
): number {
  if (
    line.box &&
    line.box.length === 4 &&
    candidate.box &&
    candidate.box.length === 4
  ) {
    const lc = boxCenter(line.box);
    const cc = boxCenter(candidate.box);
    const dx = (lc.x - cc.x) * 0.3;
    let dy = lc.y - cc.y;

    // Em boletos bancários (47 dígitos), a linha digitável fica no cabeçalho do boleto;
    // linhas muito acima dela pertencem ao boleto anterior em carnês com múltiplos boletos por página.
    if (
      candidate.parsed.boletoType === "bancario" &&
      lc.y < candidate.box[1]! - 40
    ) {
      dy *= 4;
    }

    return Math.hypot(dx, dy);
  }
  return Math.abs(lineIndex - candidate.lineIndex);
}

/**
 * Particiona as linhas de uma página entre os candidatos válidos presentes nela
 * usando proximidade geométrica do box (ou índice da linha quando sem box).
 */
function partitionPageLinesByCandidate(
  pageLines: OcrLineInput[],
  pageCandidates: DigitableLineCandidate[],
): OcrLineInput[][] {
  if (pageCandidates.length <= 1) {
    return [pageLines];
  }

  const buckets: OcrLineInput[][] = pageCandidates.map(() => []);

  for (let i = 0; i < pageLines.length; i++) {
    const line = pageLines[i]!;
    let bestIdx = 0;
    let bestDist = Infinity;

    for (let k = 0; k < pageCandidates.length; k++) {
      const dist = lineDistanceToCandidate(line, i, pageCandidates[k]!);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = k;
      }
    }

    buckets[bestIdx]!.push(line);
  }

  return buckets;
}

function buildBoletoItem(params: {
  id: string;
  pageIndex: number;
  regionLines: OcrLineInput[];
  validCandidate?: DigitableLineCandidate;
  invalidCandidate?: DigitableLineCandidate;
  hasPartialFailure: boolean;
}): BoletoScan {
  const {
    id,
    pageIndex,
    regionLines,
    validCandidate,
    invalidCandidate,
    hasPartialFailure,
  } = params;

  const warnings: OcrWarning[] = [];

  if (hasPartialFailure) {
    warnings.push({
      code: "PAGINA_COM_ERRO",
      message: "Algumas páginas do documento falharam na leitura. Confira todos os campos.",
    });
  }

  if (invalidCandidate) {
    warnings.push({
      code: "DV_INVALIDO",
      field: "digitableLine",
      message: "A linha digitável lida apresentou dígito verificador inválido; confira os dados.",
    });
  }

  const textAmount =
    extractLabeledField(regionLines, AMOUNT_LABELS, extractMoneyFromSnippet) ??
    extractFallbackAmount(regionLines);

  const textDueDate = extractLabeledField(regionLines, DUE_DATE_LABELS, parsePtBrDateToIso);
  const payeeField = extractPayee(regionLines);
  const payeeDocField = extractPayeeDocument(regionLines);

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
    id,
    pageIndex,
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
    hasPartialFailure,
  });
}

export interface ParseBoletoOptions {
  referenceDate?: Date;
}

/**
 * Extrai todos os boletos (bancários 47 dígitos ou arrecadação 48 dígitos)
 * encontrados nas páginas do documento OCR, deduplicando linhas digitáveis repetidas
 * e associando os campos pela página e proximidade geométrica do box de cada linha.
 */
export function parseBoletos(
  input: OcrParseInput,
  options: ParseBoletoOptions = {},
): BoletosScan {
  const hasPartialFailure = Boolean(
    input.hasPartialFailure ||
      input.pages?.some((page) => page.source === "error"),
  );

  const pageGroups = normalizeOcrPages(input);
  const seenDigitableLines = new Set<string>();
  const items: BoletoScan[] = [];

  for (const group of pageGroups) {
    const candidates = findDigitableLineCandidates(group.lines, options.referenceDate);
    const validOnPage = candidates.filter((c) => c.parsed.valid);
    if (validOnPage.length === 0) continue;

    // Particiona usando todos os candidatos válidos da página para que um boleto repetido
    // não "vaze" seu texto para outro boleto vizinho na mesma página.
    const regions = partitionPageLinesByCandidate(group.lines, validOnPage);

    for (let k = 0; k < validOnPage.length; k++) {
      const candidate = validOnPage[k]!;
      const lineKey = candidate.parsed.digitableLine;
      if (seenDigitableLines.has(lineKey)) continue;
      seenDigitableLines.add(lineKey);

      items.push(
        buildBoletoItem({
          id: `boleto-${group.pageIndex}-${lineKey}`,
          pageIndex: group.pageIndex,
          regionLines: regions[k] ?? group.lines,
          validCandidate: candidate,
          hasPartialFailure,
        }),
      );
    }
  }

  if (items.length === 0) {
    const allLines = normalizeOcrLines(input);
    const allCandidates = findDigitableLineCandidates(allLines, options.referenceDate);
    const invalidCandidate = allCandidates[0];
    const fallbackPage = pageGroups[0]?.pageIndex ?? 0;

    items.push(
      buildBoletoItem({
        id: `boleto-${fallbackPage}-0`,
        pageIndex: fallbackPage,
        regionLines: allLines,
        invalidCandidate,
        hasPartialFailure,
      }),
    );
  }

  return boletosScanSchema.parse({
    kind: "boletos",
    items,
    hasPartialFailure,
  });
}

/**
 * Extrai os campos de um único boleto (caso de 1 item retornado por `parseBoletos`).
 */
export function parseBoleto(
  input: OcrParseInput,
  options: ParseBoletoOptions = {},
): BoletoScan {
  return parseBoletos(input, options).items[0]!;
}
