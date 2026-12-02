import Link from "next/link";
import { BellIcon } from "./icons";

export interface NoticeBellProps {
  /** Quantidade de arquivos que serão apagados em breve. */
  count: number;
  active?: boolean;
}

/** Sino de avisos: leva a /avisos e mostra quantos arquivos estão para ser apagados. */
export function NoticeBell({ count, active = false }: NoticeBellProps) {
  const label =
    count > 0
      ? `Avisos: ${count} ${count === 1 ? "arquivo será apagado em breve" : "arquivos serão apagados em breve"}`
      : "Avisos";
  return (
    <Link
      href="/avisos"
      className="cc-bell"
      aria-label={label}
      aria-current={active ? "page" : undefined}
      style={{ textDecoration: "none" }}
    >
      <BellIcon width={22} height={22} />
      {count > 0 && (
        <span className="cc-bell__badge" aria-hidden="true">
          {count > 9 ? "9+" : count}
        </span>
      )}
    </Link>
  );
}
