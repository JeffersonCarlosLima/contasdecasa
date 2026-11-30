import { cx } from "@/components/ui/cx";
import type { WarrantyStatus } from "@/lib/warranty/dates";

const LABEL: Record<WarrantyStatus, string> = {
  vigente: "Na garantia",
  vencendo: "Vence em breve",
  vencida: "Vencida",
};
const BADGE: Record<WarrantyStatus, string> = {
  vigente: "paid",
  vencendo: "pending",
  vencida: "late",
};
const ICON: Record<WarrantyStatus, string> = {
  vigente: "M20 6 9 17l-5-5",
  vencendo: "M12 7v5l3 2",
  vencida: "M12 8v5M12 16.5v.01",
};

/** Status da garantia: sempre ícone + palavra (mesmas classes do StatusBadge). */
export function WarrantyBadge({ status }: { status: WarrantyStatus }) {
  return (
    <span className={cx("cc-badge", `cc-badge--${BADGE[status]}`)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {status !== "vigente" && <circle cx="12" cy="12" r="9" />}
        <path d={ICON[status]} />
      </svg>
      {LABEL[status]}
    </span>
  );
}
