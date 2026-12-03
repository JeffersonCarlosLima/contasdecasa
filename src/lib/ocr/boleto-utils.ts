import { todayISO } from "@/lib/dates";

const MS_PER_DAY = 86_400_000;
const FEBRABAN_BASE_EPOCH_MS = Date.UTC(1997, 9, 7); // 1997-10-07
const FEBRABAN_RESET_EPOCH_MS = Date.UTC(2025, 1, 22); // 2025-02-22 (reinício no fator 1000)
const FEBRABAN_RESET_FACTOR = 1000;

export interface ParsedDigitableLine {
  valid: boolean;
  boletoType: "bancario" | "arrecadacao";
  digitableLine: string;
  barcode: string;
  amountCents: number | null;
  dueDate: string | null;
  dvErrors: string[];
}

export interface ParsedBarcode {
  valid: boolean;
  boletoType: "bancario" | "arrecadacao";
  barcode: string;
  amountCents: number | null;
  dueDate: string | null;
  dvErrors: string[];
}

export interface ExtractedField<T> {
  value: T;
  confidence?: number;
  lineText?: string;
}

/**
 * Normaliza caracteres frequentemente confundidos pelo OCR em sequências numéricas
 * (O/o → 0, l/I/| → 1) e remove quaisquer caracteres não numéricos.
 */
export function normalizeOcrDigitToken(raw: string): string {
  return raw
    .replace(/[Oo]/g, "0")
    .replace(/[lI|]/g, "1")
    .replace(/\D+/g, "");
}

/**
 * Calcula dígito verificador Módulo 10 (padrão FEBRABAN).
 */
export function calcMod10(digits: string): number {
  let sum = 0;
  let weight = 2;

  for (let i = digits.length - 1; i >= 0; i--) {
    const digit = Number(digits[i]);
    const prod = digit * weight;
    sum += prod > 9 ? Math.floor(prod / 10) + (prod % 10) : prod;
    weight = weight === 2 ? 1 : 2;
  }

  const remainder = sum % 10;
  return remainder === 0 ? 0 : 10 - remainder;
}

/**
 * Calcula dígito verificador geral Módulo 11 para boletos bancários (44 posições).
 * Regra FEBRABAN: se o resto for 0, 1 ou 10, o DV é 1.
 */
export function calcMod11Boleto(digits: string): number {
  let sum = 0;
  let weight = 2;

  for (let i = digits.length - 1; i >= 0; i--) {
    const digit = Number(digits[i]);
    sum += digit * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }

  const remainder = sum % 11;
  if (remainder === 0 || remainder === 1 || remainder === 10) {
    return 1;
  }
  return 11 - remainder;
}

/**
 * Calcula dígito verificador Módulo 11 para boletos de arrecadação/concessionárias.
 * Regra FEBRABAN Arrecadação: se o resto for 0 ou 1, o DV é 0; se for 10, o DV é 1.
 */
export function calcMod11Arrecadacao(digits: string): number {
  let sum = 0;
  let weight = 2;

  for (let i = digits.length - 1; i >= 0; i--) {
    const digit = Number(digits[i]);
    sum += digit * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }

  const remainder = sum % 11;
  if (remainder === 0 || remainder === 1) {
    return 0;
  }
  if (remainder === 10) {
    return 1;
  }
  return 11 - remainder;
}

function formatUtcEpochToIso(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

function isoToUtcEpochMs(isoDate: string): number | null {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const epoch = Date.UTC(year, month - 1, day);
  const check = new Date(epoch);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return epoch;
}

/**
 * Decodifica o fator de vencimento FEBRABAN (0000..9999) para data ISO (YYYY-MM-DD),
 * considerando o reinício do fator em 22/02/2025 no valor 1000.
 * Fator 0000 indica boleto sem vencimento ("à vista") → null.
 */
export function decodeDueFactor(
  factor: number,
  referenceDate: Date = new Date(),
): string | null {
  if (!Number.isInteger(factor) || factor <= 0 || factor > 9999) {
    return null;
  }

  const oldEpochMs = FEBRABAN_BASE_EPOCH_MS + factor * MS_PER_DAY;
  if (factor < FEBRABAN_RESET_FACTOR) {
    return formatUtcEpochToIso(oldEpochMs);
  }

  const newEpochMs = FEBRABAN_RESET_EPOCH_MS + (factor - FEBRABAN_RESET_FACTOR) * MS_PER_DAY;
  const refIso = todayISO(referenceDate);
  const refEpochMs = isoToUtcEpochMs(refIso) ?? Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );

  const distOld = Math.abs(refEpochMs - oldEpochMs);
  const distNew = Math.abs(refEpochMs - newEpochMs);

  return formatUtcEpochToIso(distNew <= distOld ? newEpochMs : oldEpochMs);
}

/**
 * Codifica uma data ISO (YYYY-MM-DD) no fator de vencimento FEBRABAN (4 dígitos).
 * A partir de 2025-02-22 usa o ciclo reiniciado em 1000.
 */
export function encodeDueFactor(isoDate: string): number | null {
  const epochMs = isoToUtcEpochMs(isoDate);
  if (epochMs === null) return null;

  if (epochMs >= FEBRABAN_RESET_EPOCH_MS) {
    const factor = Math.round((epochMs - FEBRABAN_RESET_EPOCH_MS) / MS_PER_DAY) + FEBRABAN_RESET_FACTOR;
    return factor >= 1000 && factor <= 9999 ? factor : null;
  }

  if (epochMs > FEBRABAN_BASE_EPOCH_MS) {
    const factor = Math.round((epochMs - FEBRABAN_BASE_EPOCH_MS) / MS_PER_DAY);
    return factor >= 1 && factor <= 9999 ? factor : null;
  }

  return null;
}

/**
 * Converte linha digitável bancária (47 dígitos) em código de barras (44 dígitos).
 */
export function bancarioDigitableLineToBarcode(digits47: string): string | null {
  if (!/^\d{47}$/.test(digits47)) return null;
  return (
    digits47.slice(0, 4) +
    digits47.slice(32, 33) +
    digits47.slice(33, 47) +
    digits47.slice(4, 9) +
    digits47.slice(10, 20) +
    digits47.slice(21, 31)
  );
}

/**
 * Converte linha digitável de arrecadação/concessionária (48 dígitos) em código de barras (44 dígitos).
 */
export function arrecadacaoDigitableLineToBarcode(digits48: string): string | null {
  if (!/^\d{48}$/.test(digits48)) return null;
  return (
    digits48.slice(0, 11) +
    digits48.slice(12, 23) +
    digits48.slice(24, 35) +
    digits48.slice(36, 47)
  );
}

/**
 * Valida e extrai dados de uma linha digitável bancária (47 dígitos).
 */
export function parseBancarioDigitableLine(
  raw: string,
  referenceDate: Date = new Date(),
): ParsedDigitableLine | null {
  const digits = normalizeOcrDigitToken(raw);
  if (digits.length !== 47) return null;

  const dvErrors: string[] = [];

  const campo1Data = digits.slice(0, 9);
  const campo1Dv = Number(digits[9]);
  if (calcMod10(campo1Data) !== campo1Dv) {
    dvErrors.push("DV do campo 1 inválido");
  }

  const campo2Data = digits.slice(10, 20);
  const campo2Dv = Number(digits[20]);
  if (calcMod10(campo2Data) !== campo2Dv) {
    dvErrors.push("DV do campo 2 inválido");
  }

  const campo3Data = digits.slice(21, 31);
  const campo3Dv = Number(digits[31]);
  if (calcMod10(campo3Data) !== campo3Dv) {
    dvErrors.push("DV do campo 3 inválido");
  }

  const barcode = bancarioDigitableLineToBarcode(digits)!;
  const barcodeWithoutDv = barcode.slice(0, 4) + barcode.slice(5);
  const generalDv = Number(barcode[4]);
  if (calcMod11Boleto(barcodeWithoutDv) !== generalDv) {
    dvErrors.push("DV geral do código de barras inválido");
  }

  const factor = Number(digits.slice(33, 37));
  const amountCents = Number(digits.slice(37, 47));
  const dueDate = decodeDueFactor(factor, referenceDate);

  return {
    valid: dvErrors.length === 0,
    boletoType: "bancario",
    digitableLine: digits,
    barcode,
    amountCents,
    dueDate,
    dvErrors,
  };
}

/**
 * Valida e extrai dados de uma linha digitável de arrecadação/concessionária (48 dígitos).
 * Suporta Módulo 10 (3º dígito 6 ou 7) e Módulo 11 (3º dígito 8 ou 9).
 */
export function parseArrecadacaoDigitableLine(raw: string): ParsedDigitableLine | null {
  const digits = normalizeOcrDigitToken(raw);
  if (digits.length !== 48 || digits[0] !== "8") return null;

  const valueIndicator = digits[2];
  if (valueIndicator !== "6" && valueIndicator !== "7" && valueIndicator !== "8" && valueIndicator !== "9") {
    return null;
  }

  const calcDv = valueIndicator === "6" || valueIndicator === "7" ? calcMod10 : calcMod11Arrecadacao;
  const dvErrors: string[] = [];

  const blocks = [
    { data: digits.slice(0, 11), dv: Number(digits[11]), label: "bloco 1" },
    { data: digits.slice(12, 23), dv: Number(digits[23]), label: "bloco 2" },
    { data: digits.slice(24, 35), dv: Number(digits[35]), label: "bloco 3" },
    { data: digits.slice(36, 47), dv: Number(digits[47]), label: "bloco 4" },
  ];

  for (const block of blocks) {
    if (calcDv(block.data) !== block.dv) {
      dvErrors.push(`DV do ${block.label} inválido`);
    }
  }

  const barcode = arrecadacaoDigitableLineToBarcode(digits)!;
  const barcodeWithoutDv = barcode.slice(0, 3) + barcode.slice(4);
  const generalDv = Number(barcode[3]);
  if (calcDv(barcodeWithoutDv) !== generalDv) {
    dvErrors.push("DV geral do código de barras inválido");
  }

  const hasEffectiveBrlValue = valueIndicator === "6" || valueIndicator === "8";
  const amountCents = hasEffectiveBrlValue ? Number(barcode.slice(4, 15)) : null;

  return {
    valid: dvErrors.length === 0,
    boletoType: "arrecadacao",
    digitableLine: digits,
    barcode,
    amountCents,
    dueDate: null,
    dvErrors,
  };
}

/**
 * Tenta interpretar uma linha digitável (47 bancário ou 48 arrecadação).
 */
export function parseDigitableLine(
  raw: string,
  referenceDate: Date = new Date(),
): ParsedDigitableLine | null {
  const digits = normalizeOcrDigitToken(raw);
  if (digits.length === 47) {
    return parseBancarioDigitableLine(digits, referenceDate);
  }
  if (digits.length === 48 && digits[0] === "8") {
    return parseArrecadacaoDigitableLine(digits);
  }
  return null;
}

/**
 * Valida e extrai dados diretamente de um código de barras de 44 dígitos.
 */
export function parseBarcode(
  raw: string,
  referenceDate: Date = new Date(),
): ParsedBarcode | null {
  const digits = normalizeOcrDigitToken(raw);
  if (digits.length !== 44) return null;

  if (digits[0] === "8") {
    const valueIndicator = digits[2];
    if (valueIndicator !== "6" && valueIndicator !== "7" && valueIndicator !== "8" && valueIndicator !== "9") {
      return null;
    }
    const calcDv = valueIndicator === "6" || valueIndicator === "7" ? calcMod10 : calcMod11Arrecadacao;
    const barcodeWithoutDv = digits.slice(0, 3) + digits.slice(4);
    const dvErrors = calcDv(barcodeWithoutDv) !== Number(digits[3])
      ? ["DV geral do código de barras inválido"]
      : [];
    const hasEffectiveBrlValue = valueIndicator === "6" || valueIndicator === "8";
    return {
      valid: dvErrors.length === 0,
      boletoType: "arrecadacao",
      barcode: digits,
      amountCents: hasEffectiveBrlValue ? Number(digits.slice(4, 15)) : null,
      dueDate: null,
      dvErrors,
    };
  }

  const barcodeWithoutDv = digits.slice(0, 4) + digits.slice(5);
  const dvErrors = calcMod11Boleto(barcodeWithoutDv) !== Number(digits[4])
    ? ["DV geral do código de barras inválido"]
    : [];
  const factor = Number(digits.slice(5, 9));
  const amountCents = Number(digits.slice(9, 19));

  return {
    valid: dvErrors.length === 0,
    boletoType: "bancario",
    barcode: digits,
    amountCents,
    dueDate: decodeDueFactor(factor, referenceDate),
    dvErrors,
  };
}

/**
 * Converte valor monetário em string ("R$ 1.234,56", "1234,56", "0,00") para centavos inteiros
 * usando apenas manipulação de string (sem float).
 */
export function parseBrlStringToCents(raw: string): number | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/R\$/gi, "")
    .replace(/\s+/g, "")
    .trim();

  if (!cleaned) return null;
  if (cleaned.startsWith("-")) return null;

  // Caso padrão brasileiro com vírgula decimal: 1.234,56 ou 123,45 ou 123,4
  if (cleaned.includes(",")) {
    const parts = cleaned.split(",");
    if (parts.length !== 2) return null;
    const intPart = (parts[0] ?? "").replace(/\./g, "");
    const decPart = parts[1] ?? "";
    if (!/^\d+$/.test(intPart || "0") || !/^\d{1,2}$/.test(decPart)) {
      return null;
    }
    const normalizedInt = intPart === "" ? "0" : intPart;
    const normalizedDec = decPart.padEnd(2, "0");
    return Number(`${normalizedInt}${normalizedDec}`);
  }

  // Caso com ponto decimal de exatamente 2 casas (ex: 1234.56)
  const dotDecimalMatch = cleaned.match(/^(\d+)\.(\d{2})$/);
  if (dotDecimalMatch) {
    return Number(`${dotDecimalMatch[1]}${dotDecimalMatch[2]}`);
  }

  // Apenas dígitos inteiros (ex: "100" → 10000 centavos)
  const onlyDigits = cleaned.replace(/\./g, "");
  if (/^\d+$/.test(onlyDigits)) {
    return Number(`${onlyDigits}00`);
  }

  return null;
}

/**
 * Converte data em texto ("dd/mm/yyyy", "dd-mm-yyyy", "dd/mm/yy", "yyyy-mm-dd")
 * para ISO "YYYY-MM-DD", validando dia/mês reais no calendário.
 */
export function parsePtBrDateToIso(raw: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();

  const isoMatch = trimmed.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    return isoToUtcEpochMs(candidate) !== null ? candidate : null;
  }

  const brMatch = trimmed.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  if (!brMatch) return null;

  const day = brMatch[1]!.padStart(2, "0");
  const month = brMatch[2]!.padStart(2, "0");
  const rawYear = brMatch[3]!;
  const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;

  const candidate = `${year}-${month}-${day}`;
  return isoToUtcEpochMs(candidate) !== null ? candidate : null;
}

export interface DigitableLineCandidate {
  parsed: ParsedDigitableLine;
  confidence?: number;
  rawText: string;
  lineIndex: number;
  pageIndex: number;
  box?: number[];
}

function mergeLineBoxes(a?: number[], b?: number[]): number[] | undefined {
  if (a && a.length === 4 && b && b.length === 4) {
    return [
      Math.min(a[0]!, b[0]!),
      Math.min(a[1]!, b[1]!),
      Math.max(a[2]!, b[2]!),
      Math.max(a[3]!, b[3]!),
    ];
  }
  return a ?? b;
}

/**
 * Procura candidatos a linha digitável (47/48 dígitos) ou código de barras (44 dígitos)
 * no texto ou nas linhas OCR, tolerando espaços, pontos, hífens e trocas O/0 e l/1.
 */
export function findDigitableLineCandidates(
  lines: OcrLineInput[],
  referenceDate: Date = new Date(),
): DigitableLineCandidate[] {
  const candidates: Array<{
    rawText: string;
    confidence?: number;
    lineIndex: number;
    pageIndex: number;
    box?: number[];
  }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    candidates.push({
      rawText: line.text,
      confidence: line.conf,
      lineIndex: i,
      pageIndex: line.page ?? 0,
      box: line.box,
    });

    // Caso a linha digitável esteja quebrada em duas linhas consecutivas na mesma página
    if (i + 1 < lines.length) {
      const next = lines[i + 1]!;
      if ((line.page ?? 0) === (next.page ?? 0)) {
        const minConf =
          line.conf !== undefined && next.conf !== undefined
            ? Math.min(line.conf, next.conf)
            : line.conf ?? next.conf;
        candidates.push({
          rawText: `${line.text} ${next.text}`,
          confidence: minConf,
          lineIndex: i,
          pageIndex: line.page ?? 0,
          box: mergeLineBoxes(line.box, next.box),
        });
      }
    }
  }

  const results: DigitableLineCandidate[] = [];
  const seen = new Set<string>();

  const tokenRegex = /(?<![A-Za-zÀ-ÿ])[0-9OolI|]+(?:[\s.\-]+[0-9OolI|]+)*(?![A-Za-zÀ-ÿ])/g;

  for (const candidate of candidates) {
    const matches = candidate.rawText.match(tokenRegex);
    if (!matches) continue;

    for (const match of matches) {
      const alnumOnly = match.replace(/[\s.\-]+/g, "");
      if (alnumOnly.length !== 47 && alnumOnly.length !== 48) continue;

      const realDigitsCount = (alnumOnly.match(/\d/g) ?? []).length;
      if (realDigitsCount / alnumOnly.length < 0.35) continue;

      const parsed = parseDigitableLine(match, referenceDate);
      if (!parsed) continue;

      const key = `${parsed.digitableLine}:${parsed.valid}`;
      if (seen.has(key)) continue;
      seen.add(key);

      results.push({
        parsed,
        confidence: candidate.confidence,
        rawText: match,
        lineIndex: candidate.lineIndex,
        pageIndex: candidate.pageIndex,
        box: candidate.box,
      });
    }
  }

  // Prioriza linhas com DV válido mantendo ordem de aparição no empate
  results.sort((a, b) => Number(b.parsed.valid) - Number(a.parsed.valid));
  return results;
}

export interface OcrLineInput {
  text: string;
  conf?: number;
  box?: number[];
  page?: number;
}

export interface OcrPageInput {
  page: number;
  source: "ocr" | "text" | "hybrid" | "error";
  text?: string;
  lines?: Array<{ box?: number[]; text: string; conf?: number }>;
}

export interface OcrParseInput {
  text?: string;
  lines?: OcrLineInput[];
  pages?: OcrPageInput[];
  hasPartialFailure?: boolean;
}

/**
 * Converte a entrada de OCR (OcrResult ou texto simples) em lista uniforme de linhas.
 */
export function normalizeOcrLines(input: OcrParseInput): OcrLineInput[] {
  if (input.lines && input.lines.length > 0) {
    return input.lines;
  }
  if (input.pages && input.pages.length > 0) {
    const pageGroups = normalizeOcrPages(input);
    return pageGroups.flatMap((group) => group.lines);
  }
  if (!input.text) {
    return [];
  }
  return input.text
    .split(/\r?\n/)
    .map((text) => ({ text: text.trim(), page: 0 }))
    .filter((line) => line.text.length > 0);
}

/**
 * Agrupa as linhas OCR por número de página (ignorando páginas com source="error").
 */
export function normalizeOcrPages(
  input: OcrParseInput,
): Array<{ pageIndex: number; lines: OcrLineInput[] }> {
  if (input.pages && input.pages.length > 0) {
    return input.pages
      .filter((page) => page.source !== "error")
      .slice()
      .sort((a, b) => a.page - b.page)
      .map((page) => {
        const lines: OcrLineInput[] =
          page.lines && page.lines.length > 0
            ? page.lines.map((line) => ({
                text: line.text,
                conf: line.conf,
                box: line.box,
                page: page.page,
              }))
            : (page.text ?? "")
                .split(/\r?\n/)
                .map((text) => ({ text: text.trim(), page: page.page }))
                .filter((line) => line.text.length > 0);
        return { pageIndex: page.page, lines };
      });
  }

  if (input.lines && input.lines.length > 0) {
    const byPage = new Map<number, OcrLineInput[]>();
    for (const line of input.lines) {
      const pageIndex = line.page ?? 0;
      const bucket = byPage.get(pageIndex) ?? [];
      bucket.push({ ...line, page: pageIndex });
      byPage.set(pageIndex, bucket);
    }
    return [...byPage.entries()]
      .sort(([a], [b]) => a - b)
      .map(([pageIndex, lines]) => ({ pageIndex, lines }));
  }

  const fallbackLines = normalizeOcrLines({ text: input.text });
  return fallbackLines.length > 0 ? [{ pageIndex: 0, lines: fallbackLines }] : [];
}

/**
 * Remove acentos e converte para maiúsculas para matching insensível a caixa/diacríticos.
 */
export function stripAccentsUpper(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
}

function minConfidence(a?: number, b?: number): number | undefined {
  if (a !== undefined && b !== undefined) return Math.min(a, b);
  return a ?? b;
}

/**
 * Procura um valor rotulado nas linhas OCR respeitando a prioridade dos rótulos
 * (na mesma linha após o rótulo ou na linha seguinte).
 */
export function extractLabeledField<T>(
  lines: OcrLineInput[],
  labelPatterns: RegExp[],
  extractor: (candidateText: string) => T | null,
  options: { maxNextLines?: number } = {},
): ExtractedField<T> | null {
  const maxNextLines = options.maxNextLines ?? 1;

  for (const pattern of labelPatterns) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const normalized = stripAccentsUpper(line.text);
      const match = normalized.match(pattern);
      if (!match || match.index === undefined) continue;

      const afterLabelRaw = line.text
        .slice(match.index + match[0].length)
        .replace(/^[\s:\-–]+/, "")
        .trim();

      if (afterLabelRaw) {
        const extracted = extractor(afterLabelRaw);
        if (extracted !== null) {
          return {
            value: extracted,
            confidence: line.conf,
            lineText: line.text,
          };
        }
      }

      for (let offset = 1; offset <= maxNextLines && i + offset < lines.length; offset++) {
        const nextLine = lines[i + offset]!;
        const nextExtracted = extractor(nextLine.text.trim());
        if (nextExtracted !== null) {
          return {
            value: nextExtracted,
            confidence: minConfidence(line.conf, nextLine.conf),
            lineText: nextLine.text,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Extrai valor monetário em centavos a partir de um trecho de texto contendo R$ ou vírgula decimal.
 */
export function extractMoneyFromSnippet(snippet: string): number | null {
  const normalized = stripAccentsUpper(snippet);
  if (/\b(EM ABERTO|A DEFINIR|SEM VALOR)\b/.test(normalized)) {
    return 0;
  }

  const brlMatch = snippet.match(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/);
  if (!brlMatch) return null;
  return parseBrlStringToCents(brlMatch[1]!);
}

/**
 * Extrai CPF (11 dígitos) ou CNPJ (14 dígitos) do documento, retornando apenas os dígitos.
 */
export function extractCpfOrCnpj(lines: OcrLineInput[]): ExtractedField<string> | null {
  for (const line of lines) {
    const cnpjMatch = line.text.match(/\b(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\b/);
    if (cnpjMatch) {
      return {
        value: cnpjMatch[1]!.replace(/\D/g, ""),
        confidence: line.conf,
        lineText: line.text,
      };
    }

    const cpfMatch = line.text.match(/\b(\d{3}\.\d{3}\.\d{3}-\d{2})\b/);
    if (cpfMatch) {
      return {
        value: cpfMatch[1]!.replace(/\D/g, ""),
        confidence: line.conf,
        lineText: line.text,
      };
    }

    const normalized = stripAccentsUpper(line.text);
    if (/\b(CNPJ|CPF)\b/.test(normalized)) {
      const bareMatch = line.text.match(/\b(\d{14}|\d{11})\b/);
      if (bareMatch) {
        return {
          value: bareMatch[1]!,
          confidence: line.conf,
          lineText: line.text,
        };
      }
    }
  }

  return null;
}

/**
 * Limpa nome de beneficiário/pagador removendo CPF/CNPJ embutido e pontuação sobrando.
 */
export function cleanEntityName(raw: string): string | null {
  const cleaned = raw
    .replace(/\b(?:CPF|CNPJ)\s*:?\s*\d{2,3}\.?\d{3}\.?\d{3}(?:\/?\d{4})?-?\d{2}\b/gi, " ")
    .replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, " ")
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, " ")
    .replace(/[\s:\-–|/]*(?:\b(?:CNPJ|CPF)(?:\s*\/\s*(?:CNPJ|CPF))?)\s*:?\s*$/gi, " ")
    .replace(/^[\s:\-–|/]+/, "")
    .replace(/[\s:\-–|/]+$/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned.length < 2 || /^\d+$/.test(cleaned)) {
    return null;
  }

  return cleaned;
}

