import { parseCsv, type MappingConfig } from "@/lib/import";
import type { OcrLine } from "@/lib/ocr/parse-response";
import { isValidISODate } from "@/lib/warranty/dates";

export interface ParsedItem {
  purchaseDate: string;
  description: string;
  amountCents: number;
  installmentNumber: number | null;
  installmentTotal: number | null;
  /** Falso para linhas que não são compras (pagamento, saldo anterior, total). */
  selected: boolean;
  lowConfidence: boolean;
}

const MONEY_END = /(-)?\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})\s*(CR|C|-)?\s*$/i;
const DATE_START = /^(\d{2})\/(\d{2})(?:\/(\d{2}|\d{4}))?\s+(.*)$/;
const MONEY_ONLY = /^\s*(-)?\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})\s*(CR|C|-)?\s*$/i;
const DESC_THEN_DATE_MONEY =
  /^([^\d].*?)\s+(\d{2}\/\d{2})\s+((?:-)?\s*(?:R\$\s*)?(?:\d{1,3}(?:\.\d{3})*|\d+),\d{2}\s*(?:CR|C|-)?\s*)$/i;
const NOT_PURCHASE =
  /saldo anterior|total d[aeo]s?\b|total para\b|^total\b|pagamento\s+(recebido|efetuado|da fatura|on-?line)|pagto\.?\s+antecipado|pgto\.?\s+(recebido|fatura)|pagamento\s+(de\s+)?fatura/i;
const LOW_CONF = 0.85;

function toCents(int: string, frac: string): number {
  return Number(int.replace(/\./g, "")) * 100 + Number(frac);
}

function extractInstallment(raw: string): {
  description: string;
  installmentNumber: number | null;
  installmentTotal: number | null;
} {
  let description = raw.replace(/\s+/g, " ").trim();
  let installmentNumber: number | null = null;
  let installmentTotal: number | null = null;
  const parc =
    /(?:\s*[-–—]\s*)?(?:\bparc(?:ela)?\.?\s*)?(?:\b|(?<=[A-Za-z]))(\d{1,2})\s*\/\s*(\d{1,2})(?=\s*$|\s+[A-Za-z0-9])/i.exec(
      description,
    );
  if (parc) {
    const n = Number(parc[1]);
    const t = Number(parc[2]);
    if (n >= 1 && t >= 2 && n <= t) {
      installmentNumber = n;
      installmentTotal = t;
      const before = description
        .slice(0, parc.index)
        .replace(/\s*[-–—]\s*$/, "")
        .trim();
      const after = description.slice(parc.index + parc[0].length).trim();
      description = after ? `${before} ${after}`.trim() : before;
    }
  }
  return { description, installmentNumber, installmentTotal };
}

/**
 * Reconstrói linhas visuais por página usando as coordenadas `box` ([x1, y1, x2, y2])
 * quando o OCR entrega colunas separadas em blocos distintos (ex.: faturas Bradesco).
 * Trunca caixas laterais após a primeira célula de valor nu (sem `R$` nem `%`).
 */
function reconstructVisualLines(lines: OcrLine[]): OcrLine[] {
  const byPage = new Map<number, Array<{ text: string; conf: number; x1: number; yMid: number; h: number }>>();
  for (const l of lines) {
    if (!l.box || !l.text.trim()) continue;
    const p = l.page ?? 0;
    const list = byPage.get(p) ?? [];
    list.push({
      text: l.text.trim(),
      conf: l.conf,
      x1: l.box[0],
      yMid: (l.box[1] + l.box[3]) / 2,
      h: Math.max(1, l.box[3] - l.box[1]),
    });
    byPage.set(p, list);
  }

  const out: OcrLine[] = [];
  for (const pageItems of byPage.values()) {
    pageItems.sort((a, b) => a.yMid - b.yMid || a.x1 - b.x1);
    const rows: Array<{ yMid: number; h: number; cells: typeof pageItems }> = [];
    for (const it of pageItems) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(it.yMid - last.yMid) <= Math.max(8, last.h * 0.45)) {
        last.cells.push(it);
        last.yMid = last.cells.reduce((s, c) => s + c.yMid, 0) / last.cells.length;
      } else {
        rows.push({ yMid: it.yMid, h: it.h, cells: [it] });
      }
    }

    for (const r of rows) {
      r.cells.sort((a, b) => a.x1 - b.x1);
      const moneyIdx = r.cells.findIndex((c) => MONEY_ONLY.test(c.text) && !/R\$|%/.test(c.text));
      const cells = moneyIdx > 0 ? r.cells.slice(0, moneyIdx + 1) : r.cells;
      let text = cells
        .map((c) => c.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      const descDate = DESC_THEN_DATE_MONEY.exec(text);
      if (descDate && !DATE_START.test(text)) {
        text = `${descDate[2]} ${descDate[1]} ${descDate[3]}`;
      }
      out.push({
        text,
        conf: Math.min(...cells.map((c) => c.conf)),
      });
    }
  }
  return out;
}

function parseLinesLinear(lines: OcrLine[], dueDate: string): ParsedItem[] {
  const dueYear = Number(dueDate.slice(0, 4));
  const dueMonth = Number(dueDate.slice(5, 7));
  const out: ParsedItem[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let text = line.text.trim();
    let conf = line.conf;
    const start = DATE_START.exec(text);
    if (!start) continue;

    // Layout em colunas: o valor veio na linha seguinte.
    if (!MONEY_END.test(text)) {
      const next = lines[i + 1];
      if (next && MONEY_ONLY.test(next.text)) {
        text = `${text} ${next.text.trim()}`;
        conf = Math.min(conf, next.conf);
        i++;
      } else continue;
    }

    const m = DATE_START.exec(text)!;
    const money = MONEY_END.exec(m[4]!);
    if (!money) continue;
    const day = m[1]!;
    const month = m[2]!;
    let year: number;
    if (m[3]) year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    else year = Number(month) > dueMonth ? dueYear - 1 : dueYear;
    const iso = `${year}-${month}-${day}`;
    if (!isValidISODate(iso)) continue;

    let amountCents = toCents(money[2]!, money[3]!);
    const { description, installmentNumber, installmentTotal } = extractInstallment(m[4]!.slice(0, money.index));
    if (!description) continue;
    const negative = Boolean(money[1]) || /^(CR|C|-)$/i.test(money[4] ?? "") || /estorno|cr[eé]dito de/i.test(description);
    if (negative) amountCents = -amountCents;

    out.push({
      purchaseDate: iso,
      description: description.slice(0, 160),
      amountCents,
      installmentNumber,
      installmentTotal,
      selected: !NOT_PURCHASE.test(description),
      lowConfidence: conf < LOW_CONF,
    });
  }
  return out;
}

/**
 * Lê as linhas do OCR de uma fatura e devolve os lançamentos. `dueDate` (AAAA-MM-DD) serve
 * para deduzir o ano: lançamento com mês depois do mês do vencimento é do ano anterior.
 * Se a leitura linear não encontrar itens e houver coordenadas `box`, reconstrói as
 * linhas visuais por faixa vertical (`y`) e ordena por `x`.
 */
export function parseInvoiceItems(lines: OcrLine[], dueDate: string): ParsedItem[] {
  const linear = parseLinesLinear(lines, dueDate);
  if (linear.length > 0) return linear;
  if (lines.some((l) => l.box)) {
    return parseLinesLinear(reconstructVisualLines(lines), dueDate);
  }
  return [];
}

export type ParseCsvInvoiceResult =
  | { ok: true; items: ParsedItem[] }
  | { ok: false; needsMapping: true; headers: string[]; sample: string[][] }
  | { ok: false; error: string };

/**
 * Lê um CSV de fatura reutilizando `parseCsv` (`src/lib/import`).
 * - Layouts pré-definidos (ex.: `nubank-cartao`): `parseCsv` padroniza compras como negativas
 *   e créditos/pagamentos como positivos, então invertemos o sinal para `expense_items`.
 * - Layout mapeado pelo usuário (`mapeado`): em coluna única de valor, compras já vêm positivas
 *   (só invertemos se o mapeamento usar colunas separadas de Crédito/Débito).
 * - Layout não reconhecido: devolve `needsMapping: true` com `headers` e `sample` para o
 *   usuário mapear as colunas no `MappingStep`.
 */
export function parseCsvInvoiceItems(buffer: Uint8Array, mapping?: MappingConfig): ParseCsvInvoiceResult {
  const result = parseCsv(buffer, mapping);
  if (result.warnings.some((w) => w.code === "FILE_TOO_LARGE")) {
    return { ok: false, error: "O arquivo CSV excede o limite máximo de 5 MB." };
  }
  if (result.layout === "desconhecido") {
    const headers = result.headers ?? [];
    if (headers.length === 0) {
      return { ok: false, error: "Não encontramos lançamentos no CSV da fatura. Lance os itens à mão." };
    }
    return {
      ok: false,
      needsMapping: true,
      headers,
      sample: result.sample ?? [],
    };
  }

  const invertSign = result.layout !== "mapeado" || Boolean(mapping?.debitColumn && !mapping?.amountColumn);
  const items: ParsedItem[] = [];
  for (const row of result.rows) {
    if (!isValidISODate(row.date)) continue;
    const amountCents = invertSign ? -row.amountCents : row.amountCents;
    if (amountCents === 0) continue;
    const { description, installmentNumber, installmentTotal } = extractInstallment(row.descriptionOriginal);
    if (!description) continue;
    items.push({
      purchaseDate: row.date,
      description: description.slice(0, 160),
      amountCents,
      installmentNumber,
      installmentTotal,
      selected: !NOT_PURCHASE.test(description),
      lowConfidence: false,
    });
  }

  if (items.length === 0) {
    return { ok: false, error: "Não encontramos lançamentos válidos no CSV da fatura. Lance os itens à mão." };
  }
  return { ok: true, items };
}
