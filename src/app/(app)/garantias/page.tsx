import type { Metadata } from "next";
import Link from "next/link";
import { MemberAvatar, type PersonColor } from "@/components/ui/MemberAvatar";
import { formatBRL } from "@/lib/money";
import { requireMember } from "@/lib/session";
import { warrantyFilterSchema } from "@/lib/validators/garantias";
import { listWarranties } from "@/lib/warranty-queries";
import { fullDate } from "@/lib/warranty/dates";
import { WarrantyBadge } from "./_components/WarrantyBadge";
import { WarrantyFilters } from "./_components/WarrantyFilters";

export const metadata: Metadata = {
  title: "Garantias — Contas da Casa",
};

interface PageProps {
  searchParams: Promise<{ filtro?: string; q?: string }>;
}

export default async function GarantiasPage({ searchParams }: PageProps) {
  const { familyId } = await requireMember();
  const sp = await searchParams;
  const parsed = warrantyFilterSchema.safeParse(sp.filtro);
  const filter = parsed.success ? parsed.data : null;
  const q = (sp.q ?? "").slice(0, 80);

  const items = await listWarranties(familyId, { filter: filter ?? undefined, q: q.trim() || undefined });
  const filtering = filter !== null || q.trim() !== "";

  return (
    <main className="cc-main">
      <div className="cc-wrap">
        <div className="cc-top">
          <div className="cc-top__titles">
            <h1 className="heading">Garantias</h1>
            <span className="body cc-muted">Notas fiscais dos produtos que ainda estão na garantia.</span>
          </div>
          <div className="cc-actions">
            <Link href="/garantias/nova" className="cc-btn cc-btn--primary" style={{ textDecoration: "none" }}>
              Adicionar nota
            </Link>
          </div>
        </div>

        <WarrantyFilters filter={filter} q={q} />

        {items.length === 0 ? (
          <div className="cc-card" style={{ textAlign: "center" }}>
            <p className="body cc-muted" style={{ margin: 0 }}>
              {filtering
                ? "Nenhuma nota encontrada com esse filtro."
                : "Nenhuma nota guardada ainda. Envie o PDF ou uma foto da nota fiscal e o Contas da Casa preenche os dados para você."}
            </p>
          </div>
        ) : (
          <>
            <div className="cc-tablebox cc-hide-sm">
              <table className="cc-table">
                <thead>
                  <tr>
                    <th>Produto</th>
                    <th>Dono</th>
                    <th>Compra</th>
                    <th>Vence em</th>
                    <th style={{ textAlign: "right" }}>Valor</th>
                    <th>Status</th>
                    <th>Nota</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((w) => (
                    <tr key={w.id}>
                      <td>
                        <Link href={`/garantias/${w.id}`} className="label" style={{ textDecoration: "none", color: "inherit" }}>
                          {w.product}
                        </Link>
                        <div className="caption cc-muted">{w.store}</div>
                      </td>
                      <td>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <MemberAvatar
                            name={w.owner?.displayName ?? "Família"}
                            color={w.owner ? (w.owner.color as PersonColor) : "family"}
                          />
                          {w.owner?.displayName ?? "Família"}
                        </span>
                      </td>
                      <td className="cc-num">{fullDate(w.purchaseDate)}</td>
                      <td className="cc-num">{fullDate(w.expiresOn)}</td>
                      <td className="num cc-num">{formatBRL(w.amountCents)}</td>
                      <td>
                        <WarrantyBadge status={w.status} />
                      </td>
                      <td>
                        {!w.hasFile ? (
                          <span className="caption cc-muted">Arquivo apagado</span>
                        ) : (
                        <a
                          href={`/garantias/${w.id}/arquivo`}
                          target="_blank"
                          rel="noopener"
                          className="cc-btn cc-btn--ghost cc-btn--sm"
                          style={{ textDecoration: "none" }}
                          aria-label={`Abrir nota de ${w.product}`}
                        >
                          Abrir
                        </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="cc-list cc-only-sm">
              {items.map((w) => (
                <Link
                  key={w.id}
                  href={`/garantias/${w.id}`}
                  className="cc-expense cc-expense--noicon"
                  style={{ textDecoration: "none", color: "inherit" }}
                >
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
          </>
        )}
      </div>
    </main>
  );
}
