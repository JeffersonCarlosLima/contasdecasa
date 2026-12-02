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
