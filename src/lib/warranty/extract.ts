import { isValidISODate } from "./dates";
import type { OcrLine } from "@/lib/ocr/parse-response";

export type ExtractedField = "product" | "store" | "purchaseDate" | "amountCents" | "invoiceNumber";

export interface ExtractedInvoice {
  product: string | null;
  store: string | null;
  purchaseDate: string | null;
  amountCents: number | null;
  invoiceNumber: string | null;
  /** Descrições de itens encontradas, para o usuário escolher o produto. */
  items: string[];
  /** Campos lidos com baixa confiança do OCR ("Confira"). */
  lowConfidence: ExtractedField[];
}

const LOW_CONF = 0.85;
const MONEY = /(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})(?!\d)/g;
const HEADER_NOISE =
  /danfe|documento auxiliar|nota fiscal|nf-?e|nfc-?e|cupom|consumidor|chave de acesso|via do|s[eé]rie|protocolo|cnpj|cpf|ie\b|inscri|endere[cç]o|^\s*\d[\d\s.\/-]*$/i;

function moneyToCents(int: string, frac: string): number {
  return Number(int.replace(/\./g, "")) * 100 + Number(frac);
}

function lineMoney(text: string): number[] {
  return [...text.matchAll(MONEY)].map((m) => moneyToCents(m[1]!, m[2]!));
}

/** Dia/mês/ano → ISO, aceitando ano com 2 dígitos. */
function brDateToIso(d: string, m: string, y: string): string | null {
  const year = y.length === 2 ? `20${y}` : y;
  const iso = `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return isValidISODate(iso) ? iso : null;
}

function findAmount(lines: OcrLine[]): { value: number; conf: number } | null {
  const strong = /valor\s*(total|a\s*pagar)|total\s*(da\s*nota|geral|a\s*pagar)|valor\s*pago|^\s*total\b/i;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!strong.test(line.text)) continue;
    // Valor na mesma linha ou na seguinte (layouts em coluna).
    for (const cand of [line, lines[i + 1]]) {
      if (!cand) continue;
      const vals = lineMoney(cand.text);
      if (vals.length > 0) return { value: vals[vals.length - 1]!, conf: Math.min(line.conf, cand.conf) };
    }
  }
  // Sem rótulo claro: maior valor do documento.
  let best: { value: number; conf: number } | null = null;
  for (const l of lines) {
    for (const v of lineMoney(l.text)) {
      if (!best || v > best.value) best = { value: v, conf: l.conf };
    }
  }
  return best && best.conf < 1 ? { ...best, conf: Math.min(best.conf, 0.8) } : best && { ...best, conf: 0.8 };
}

function findDate(lines: OcrLine[]): { value: string; conf: number } | null {
  const re = /(\d{2})[\/.-](\d{2})[\/.-](\d{4}|\d{2})/;
  const labelled = /emiss[aã]o|data\s*(da\s*)?(compra|emiss)/i;
  const order: OcrLine[] = [];
  lines.forEach((l, i) => {
    if (labelled.test(l.text)) {
      order.push(l);
      if (lines[i + 1]) order.push(lines[i + 1]!);
    }
  });
  for (const l of [...order, ...lines]) {
    const m = l.text.match(re);
    if (m) {
      const iso = brDateToIso(m[1]!, m[2]!, m[3]!);
      if (iso) return { value: iso, conf: order.includes(l) ? l.conf : Math.min(l.conf, 0.8) };
    }
  }
  return null;
}

function findInvoiceNumber(lines: OcrLine[], fullText: string): { value: string; conf: number } | null {
  // Chave de acesso: 44 dígitos, com ou sem espaços de 4 em 4.
  const compact = fullText.replace(/(?<=\d)[ .-](?=\d)/g, "");
  const key = compact.match(/(?<!\d)\d{44}(?!\d)/);
  if (key) return { value: key[0], conf: 1 };
  for (const l of lines) {
    const m = l.text.match(/(?:n[ºo°]\.?|n[uú]mero|nf-?e?)\s*[:.]?\s*(\d[\d.]{1,12}\d)\b/i);
    if (m) {
      const digits = m[1]!.replace(/\./g, "").replace(/^0+(?=\d)/, "");
      if (digits) return { value: digits, conf: l.conf };
    }
  }
  return null;
}

function cleanName(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/^[\s:;.,-]+|[\s:;.,-]+$/g, "")
    .trim();
}

function findStore(lines: OcrLine[]): { value: string; conf: number } | null {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (/raz[aã]o\s*social|emitente|nome\s*\/?\s*raz/i.test(l.text)) {
      const after = cleanName(l.text.replace(/.*?(raz[aã]o\s*social|emitente)\s*[:\-]?/i, ""));
      if (after.length >= 3 && !/^\d+$/.test(after)) return { value: after, conf: l.conf };
      const next = lines[i + 1];
      if (next && /[A-Za-zÀ-ú]{3}/.test(next.text)) return { value: cleanName(next.text), conf: next.conf };
    }
  }
  for (const l of lines.slice(0, 8)) {
    if (HEADER_NOISE.test(l.text)) continue;
    if (/[A-Za-zÀ-ú]{4}/.test(l.text) && l.text.length <= 80) return { value: cleanName(l.text), conf: Math.min(l.conf, 0.8) };
  }
  return null;
}

function findItems(lines: OcrLine[]): { value: string; conf: number }[] {
  const start = lines.findIndex((l) => /descri[cç][aã]o|produto|item\b/i.test(l.text) && /c[oó]d|desc|qtd|valor|un/i.test(l.text));
  if (start < 0) return [];
  const out: { value: string; conf: number }[] = [];
  for (const l of lines.slice(start + 1)) {
    if (/valor\s*total|total\s*(da|geral|r\$)|forma\s*de\s*pagamento|tributos|troco/i.test(l.text)) break;
    // Remove código inicial, quantidades, unidades e valores.
    const name = cleanName(
      l.text
        .replace(MONEY, " ")
        .replace(/^\s*\d{1,3}\s+/, "")
        .replace(/^\s*\d{3,14}\s+/, "")
        .replace(/\b\d+([.,]\d+)?\s*(un|und|pc|pç|cx|kg|l)\b/gi, " ")
        .replace(/\b(un|und|pc|cx|kg)\b/gi, " ")
        .replace(/\b\d+([.,]\d+)?\b/g, (n) => (n.length > 4 ? "" : n)),
    );
    if (/[A-Za-zÀ-ú]{3}/.test(name) && name.length >= 4 && name.length <= 120) out.push({ value: name, conf: l.conf });
    if (out.length >= 5) break;
  }
  return out;
}

/** Extrai dados de NF-e/NFC-e/cupom a partir das linhas do OCR. Só sugere: o usuário revisa tudo. */
export function extractInvoice(lines: OcrLine[], fullText = lines.map((l) => l.text).join("\n")): ExtractedInvoice {
  const amount = findAmount(lines);
  const date = findDate(lines);
  const number = findInvoiceNumber(lines, fullText);
  const store = findStore(lines);
  const items = findItems(lines);
  const product = items[0] ?? null;

  const low: ExtractedField[] = [];
  const mark = (field: ExtractedField, found: { conf: number } | null) => {
    if (found && found.conf < LOW_CONF) low.push(field);
  };
  mark("amountCents", amount);
  mark("purchaseDate", date);
  mark("invoiceNumber", number);
  mark("store", store);
  mark("product", product);

  return {
    product: product?.value ?? null,
    store: store?.value ?? null,
    purchaseDate: date?.value ?? null,
    amountCents: amount?.value ?? null,
    invoiceNumber: number?.value ?? null,
    items: items.map((i) => i.value),
    lowConfidence: low,
  };
}
