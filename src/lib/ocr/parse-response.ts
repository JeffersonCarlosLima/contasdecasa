export interface OcrLine {
  text: string;
  conf: number;
  /** Coordenadas `[x1, y1, x2, y2]` na página, quando fornecidas pelo OCR. */
  box?: [number, number, number, number];
  /** Número da página (1-based), quando fornecido pelo OCR. */
  page?: number;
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
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    if (!page || page.source === "error") continue;
    const pageNum = typeof page.page === "number" ? page.page : pIdx + 1;
    if (typeof page.text === "string" && page.text.trim()) texts.push(page.text);
    const raw = Array.isArray(page.lines) ? (page.lines as Array<Record<string, unknown>>) : [];
    if (raw.length > 0) {
      for (const l of raw) {
        if (typeof l.text === "string" && l.text.trim()) {
          const box =
            Array.isArray(l.box) && l.box.length === 4 && l.box.every((n) => typeof n === "number")
              ? (l.box as [number, number, number, number])
              : undefined;
          lines.push({
            text: l.text.trim(),
            conf: typeof l.conf === "number" ? l.conf : 1,
            ...(box ? { box } : {}),
            page: pageNum,
          });
        }
      }
    } else if (typeof page.text === "string") {
      for (const t of page.text.split(/\r?\n/)) {
        if (t.trim()) lines.push({ text: t.trim(), conf: 1, page: pageNum });
      }
    }
  }
  return { text: texts.join("\n\n"), lines };
}
