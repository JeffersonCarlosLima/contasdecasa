import type { Metadata } from "next";
import { listFileNotices } from "@/lib/file-notices";
import { FILE_NOTICE_DAYS, RECEIPT_RETENTION_DAYS } from "@/lib/receipt-retention";
import { requireMember } from "@/lib/session";
import { fullDate } from "@/lib/warranty/dates";

export const metadata: Metadata = {
  title: "Avisos — Contas da Casa",
};

export const dynamic = "force-dynamic";

function when(daysLeft: number): string {
  if (daysLeft === 0) return "hoje";
  if (daysLeft === 1) return "amanhã";
  return `em ${daysLeft} dias`;
}

export default async function AvisosPage() {
  const { familyId } = await requireMember();
  const notices = await listFileNotices(familyId);

  return (
    <main className="cc-main">
      <div className="cc-wrap" style={{ maxWidth: 880 }}>
        <div className="cc-top cc-hide-sm">
          <div className="cc-top__titles">
            <h1 className="heading">Avisos</h1>
            <span className="body cc-muted">
              Arquivos que serão apagados nos próximos {FILE_NOTICE_DAYS} dias. Baixe e guarde em outro lugar.
            </span>
          </div>
        </div>
        <h1 className="cc-sr-only cc-only-sm">Avisos</h1>

        {notices.length === 0 ? (
          <div className="cc-card" role="status">
            <span className="body cc-muted">Nenhum arquivo será apagado nos próximos {FILE_NOTICE_DAYS} dias.</span>
          </div>
        ) : (
          <ul className="cc-card cc-notices" aria-label="Arquivos que serão apagados">
            {notices.map((n) => (
              <li key={`${n.kind}-${n.id}`} className="cc-notice">
                <div className="cc-notice__main">
                  <b className="cc-cell-text">{n.title}</b>
                  <span className="caption cc-muted cc-cell-text">
                    {n.kind === "comprovante" ? "Comprovante de pagamento" : "Nota fiscal"} · {n.fileName}
                  </span>
                  <span className="caption" style={{ color: "var(--danger)" }}>
                    Será apagado {when(n.daysLeft)} ({fullDate(n.deleteOn)})
                  </span>
                </div>
                <div className="cc-notice__actions">
                  <a className="cc-btn cc-btn--secondary cc-btn--sm" href={n.downloadHref} style={{ textDecoration: "none" }}>
                    Baixar
                  </a>
                  <a className="cc-btn cc-btn--ghost cc-btn--sm" href={n.openHref} style={{ textDecoration: "none" }}>
                    Abrir
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}

        <p className="caption cc-muted" style={{ margin: 0 }}>
          Comprovantes de pagamento são apagados {RECEIPT_RETENTION_DAYS} dias depois de anexados. Notas fiscais são
          apagadas quando a garantia termina. O registro da despesa ou da garantia continua; só o arquivo some.
        </p>
      </div>
    </main>
  );
}
