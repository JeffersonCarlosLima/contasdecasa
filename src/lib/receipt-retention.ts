/** Quanto tempo o arquivo do comprovante de pagamento fica guardado. Depois disso só o registro da despesa continua. */
export const RECEIPT_RETENTION_DAYS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Data limite: comprovantes anexados antes dela já passaram do prazo. */
export function receiptCutoff(now: Date, retentionDays = RECEIPT_RETENTION_DAYS): Date {
  return new Date(now.getTime() - retentionDays * DAY_MS);
}

/** Dias que faltam para o arquivo ser apagado (0 = hoje ou já passou do prazo). */
export function receiptDaysLeft(uploadedAt: Date, now: Date, retentionDays = RECEIPT_RETENTION_DAYS): number {
  const left = Math.ceil((uploadedAt.getTime() + retentionDays * DAY_MS - now.getTime()) / DAY_MS);
  return Math.max(0, left);
}

/** Quantos dias antes de apagar um arquivo o app já avisa (sino de avisos). */
export const FILE_NOTICE_DAYS = 15;

function toUtc(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

/** Soma dias a uma data YYYY-MM-DD. */
export function addDaysISO(iso: string, days: number): string {
  return new Date(toUtc(iso) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Dias entre hoje e uma data YYYY-MM-DD (negativo se já passou). */
export function daysUntilISO(iso: string, today: string): number {
  return Math.round((toUtc(iso) - toUtc(today)) / DAY_MS);
}

/**
 * Dia em que o arquivo da nota de garantia é apagado: quando a garantia termina, mas nunca antes de
 * {@link FILE_NOTICE_DAYS} dias a partir de hoje, para sempre dar tempo de baixar.
 */
export function warrantyFileDeleteOn(expiresOn: string, today: string): string {
  const earliest = addDaysISO(today, FILE_NOTICE_DAYS);
  return expiresOn > earliest ? expiresOn : earliest;
}
