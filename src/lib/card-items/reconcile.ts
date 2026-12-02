export type ReconcileStatus = "vazio" | "confere" | "faltam" | "excede";

export interface Reconciliation {
  itemsCents: number;
  totalCents: number;
  /** total − itens: positivo = faltam itens; negativo = itens passam do total. */
  diffCents: number;
  status: ReconcileStatus;
}

export function sumItems(items: Array<{ amountCents: number }>): number {
  return items.reduce((acc, i) => acc + i.amountCents, 0);
}

/** Compara a soma dos itens com o total da fatura (despesa). Só informa, não bloqueia. */
export function reconcile(totalCents: number, items: Array<{ amountCents: number }>): Reconciliation {
  const itemsCents = sumItems(items);
  const diffCents = totalCents - itemsCents;
  const status: ReconcileStatus =
    items.length === 0 ? "vazio" : diffCents === 0 ? "confere" : diffCents > 0 ? "faltam" : "excede";
  return { itemsCents, totalCents, diffCents, status };
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

export function itemKey(i: {
  purchaseDate: string;
  description: string;
  amountCents: number;
  installmentNumber?: number | null;
}): string {
  return [i.purchaseDate, norm(i.description), i.amountCents, i.installmentNumber ?? ""].join("|");
}

/**
 * Marca como duplicadas as linhas importadas que já existem na fatura. Compara como
 * multiconjunto: dois cafés iguais no mesmo dia só viram duplicata se já houver dois.
 */
export function markDuplicates<T extends Parameters<typeof itemKey>[0]>(
  existing: Array<Parameters<typeof itemKey>[0]>,
  incoming: T[],
): Array<T & { duplicate: boolean }> {
  const counts = new Map<string, number>();
  for (const e of existing) counts.set(itemKey(e), (counts.get(itemKey(e)) ?? 0) + 1);
  return incoming.map((row) => {
    const k = itemKey(row);
    const left = counts.get(k) ?? 0;
    if (left > 0) {
      counts.set(k, left - 1);
      return { ...row, duplicate: true };
    }
    return { ...row, duplicate: false };
  });
}
