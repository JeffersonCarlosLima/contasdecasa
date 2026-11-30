import type { MemberRole } from "@/lib/session";

/** Admin/dono editam qualquer nota; membro, só as que ele mesmo criou. */
export function canManageWarranty(
  viewer: { role: MemberRole; memberId: string },
  warranty: { createdByMemberId: string },
): boolean {
  return viewer.role === "admin" || viewer.role === "dono" || warranty.createdByMemberId === viewer.memberId;
}
