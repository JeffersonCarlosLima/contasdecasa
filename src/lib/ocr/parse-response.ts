export interface OcrLine {
  text: string;
  conf: number;
}

export interface OcrDocument {
  text: string;
  lines: OcrLine[];
}

/** Converte o JSON da Indra OCR (`format=json`) em linhas simples. Páginas com erro são ignoradas. */
export function parseOcrJson(payload: unknown): OcrDocument {
  const pages =
    payload && typeof payload === "object" && Array.isArray((payload as { pages?: unknown }).pages)
      ? ((payload as { pages: unknown[] }).pages as Array<Record<string, unknown>>)
      : [];
  const lines: OcrLine[] = [];
  const texts: string[] = [];
  for (const page of pages) {
    if (!page || page.source === "error") continue;
    if (typeof page.text === "string" && page.text.trim()) texts.push(page.text);
    const raw = Array.isArray(page.lines) ? (page.lines as Array<Record<string, unknown>>) : [];
    if (raw.length > 0) {
      for (const l of raw) {
        if (typeof l.text === "string" && l.text.trim()) {
          lines.push({ text: l.text.trim(), conf: typeof l.conf === "number" ? l.conf : 1 });
        }
      }
    } else if (typeof page.text === "string") {
      for (const t of page.text.split(/\r?\n/)) {
        if (t.trim()) lines.push({ text: t.trim(), conf: 1 });
      }
    }
  }
  return { text: texts.join("\n\n"), lines };
}
