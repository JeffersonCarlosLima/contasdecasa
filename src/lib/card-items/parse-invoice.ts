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
const NOT_PURCHASE =
  /saldo anterior|total d[aeo]s?\b|^total\b|pagamento\s+(recebido|efetuado|da fatura|on-?line)|pgto\.?\s+(recebido|fatura)|pagamento\s+(de\s+)?fatura/i;
const LOW_CONF = 0.85;

function toCents(int: string, frac: string): number {
  return Number(int.replace(/\./g, "")) * 100 + Number(frac);
}

/**
 * Lê as linhas do OCR de uma fatura e devolve os lançamentos. `dueDate` (AAAA-MM-DD) serve
 * para deduzir o ano: lançamento com mês depois do mês do vencimento é do ano anterior.
 */
export function parseInvoiceItems(lines: OcrLine[], dueDate: string): ParsedItem[] {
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

    let description = m[4]!.slice(0, money.index).replace(/\s+/g, " ").trim();
    let amountCents = toCents(money[2]!, money[3]!);
    const negative = Boolean(money[1]) || /^(CR|C|-)$/i.test(money[4] ?? "") || /estorno|cr[eé]dito de/i.test(description);
    if (negative) amountCents = -amountCents;

    let installmentNumber: number | null = null;
    let installmentTotal: number | null = null;
    const parc = /(?:\bparc(?:ela)?\.?\s*)?\b(\d{1,2})\s*\/\s*(\d{1,2})\s*$/i.exec(description);
    if (parc) {
      const n = Number(parc[1]);
      const t = Number(parc[2]);
      if (n >= 1 && t >= 2 && n <= t) {
        installmentNumber = n;
        installmentTotal = t;
        description = description.slice(0, parc.index).trim();
      }
    }
    if (!description) continue;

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
