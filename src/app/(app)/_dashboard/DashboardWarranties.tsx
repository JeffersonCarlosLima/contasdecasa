import Link from "next/link";
import { formatBRL } from "@/lib/money";
import type { WarrantyItem } from "@/lib/warranty-queries";
import { fullDate } from "@/lib/warranty/dates";
import { WarrantyBadge } from "../garantias/_components/WarrantyBadge";

interface DashboardWarrantiesProps {
  items: WarrantyItem[];
  total: number;
}

/** Garantias que vencem nos próximos 90 dias. Some quando não há nenhuma. */
export function DashboardWarranties({ items, total }: DashboardWarrantiesProps) {
  if (items.length === 0) return null;

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <div className="cc-card__head" style={{ margin: 0 }}>
        <h2 className="title">Garantias a vencer</h2>
        <Link className="cc-btn cc-btn--ghost cc-btn--sm" href="/garantias?filtro=vencendo" style={{ textDecoration: "none" }}>
          Ver todas{total > items.length ? ` (${total})` : ""}
        </Link>
      </div>
      <div className="cc-list">
        {items.map((w) => (
          <Link key={w.id} href={`/garantias/${w.id}`} className="cc-expense cc-expense--noicon" style={{ textDecoration: "none", color: "inherit" }}>
            <div className="cc-expense__main">
              <span className="cc-expense__title">{w.product}</span>
              <span className="cc-expense__meta">
                {w.store} · vence em {fullDate(w.expiresOn)}
              </span>
            </div>
            <div className="cc-expense__side">
              <span className="cc-expense__value cc-num">{formatBRL(w.amountCents)}</span>
              <WarrantyBadge status={w.status} />
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
