import Link from "next/link";
import { MemberAvatar, type PersonColor } from "@/components/ui/MemberAvatar";
import { BackChevronIcon } from "./icons";
import { NoticeBell } from "./NoticeBell";
import {
  getMobileHeaderTitle,
  isEditExpenseRoute,
  isExpenseFormRoute,
  isWarrantyFormRoute,
} from "./nav-utils";

export interface MobileHeaderProps {
  pathname: string;
  userName: string;
  userColor?: PersonColor;
  noticeCount?: number;
}

export function MobileHeader({
  pathname,
  userName,
  userColor = "person-a",
  noticeCount = 0,
}: MobileHeaderProps) {
  const isExpenseForm = isExpenseFormRoute(pathname);

  if (isExpenseForm) {
    const isEdit = isEditExpenseRoute(pathname);
    const title = isEdit ? "Editar despesa" : "Lançar despesa";

    return (
      <header className="cc-mtop">
        <Link
          href="/despesas"
          className="cc-month__btn"
          aria-label="Voltar"
          style={{ textDecoration: "none", minWidth: 40, minHeight: 40 }}
        >
          <BackChevronIcon />
        </Link>
        <span className="title">{title}</span>
        <span style={{ width: 40 }} aria-hidden="true" />
      </header>
    );
  }

  const title = getMobileHeaderTitle(pathname);

  if (isWarrantyFormRoute(pathname)) {
    return (
      <header className="cc-mtop">
        <Link
          href="/garantias"
          className="cc-month__btn"
          aria-label="Voltar"
          style={{ textDecoration: "none", minWidth: 40, minHeight: 40 }}
        >
          <BackChevronIcon />
        </Link>
        <span className="title">{title}</span>
        <span style={{ width: 40 }} aria-hidden="true" />
      </header>
    );
  }

  return (
    <header className="cc-mtop">
      <span className="cc-logo" style={{ padding: 0, fontSize: "19px" }}>
        {title}
      </span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
        <NoticeBell count={noticeCount} active={pathname === "/avisos"} />
        <Link
          href="/conta"
          className="cc-month__btn"
          aria-label="Minha conta"
          style={{ textDecoration: "none", minWidth: 40, minHeight: 40 }}
        >
          <MemberAvatar name={userName} color={userColor} size="lg" />
        </Link>
      </span>
    </header>
  );
}
