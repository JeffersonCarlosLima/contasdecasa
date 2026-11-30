import { todayISO } from "@/lib/dates";

/** Dias de antecedência para marcar "Vence em breve". */
export const EXPIRING_SOON_DAYS = 90;

export type WarrantyStatus = "vigente" | "vencendo" | "vencida";

function parts(iso: string): [number, number, number] {
  const [y = 0, m = 1, d = 1] = iso.split("-").map(Number);
  return [y, m, d];
}

function toIso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Soma meses a uma data ISO; se o dia não existir no mês final, usa o último dia (31/01 + 1 → 28/02). */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = parts(iso);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return toIso(ny, nm, Math.min(d, last));
}

/** Dias entre duas datas ISO (b − a). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export function warrantyStatus(expiresOn: string, today: string = todayISO()): WarrantyStatus {
  const days = daysBetween(today, expiresOn);
  if (days < 0) return "vencida";
  if (days <= EXPIRING_SOON_DAYS) return "vencendo";
  return "vigente";
}

/** "2026-11-30" → "30/11/2026". */
export function fullDate(iso: string): string {
  const [y, m, d] = parts(iso);
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
}

export function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = parts(value);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
