import type { ReactNode } from "react";
import { requireMember } from "@/lib/session";
import { getShellData } from "@/lib/family-queries";
import { AppShell } from "@/components/app";
import { listFileNotices } from "@/lib/file-notices";

export default async function AppLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { user, member, familyId } = await requireMember();
  const [{ familyName, memberCount }, noticeCount] = await Promise.all([
    getShellData(familyId),
    // O sino nunca deve derrubar a tela: se a consulta falhar, mostra sem contagem.
    listFileNotices(familyId).then((n) => n.length).catch(() => 0),
  ]);

  return (
    <AppShell
      userName={member.displayName || user.name || "Usuário"}
      userColor={member.color ?? "person-a"}
      familyName={familyName}
      memberCount={memberCount}
      noticeCount={noticeCount}
    >
      {children}
    </AppShell>
  );
}
