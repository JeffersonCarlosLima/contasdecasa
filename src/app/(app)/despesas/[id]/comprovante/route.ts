import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { expenses, familyMembers } from "@/db/schema";
import { auth } from "@/lib/auth";
import { readWarrantyFile } from "@/lib/warranty/storage";

export const dynamic = "force-dynamic";

/** Entrega o comprovante só para membros ativos da mesma família. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) return new NextResponse("Não encontrado", { status: 404 });

  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return new NextResponse("Não autorizado", { status: 401 });
  const [member] = await db
    .select({ familyId: familyMembers.familyId })
    .from(familyMembers)
    .where(and(eq(familyMembers.userId, session.user.id), eq(familyMembers.status, "ativo")))
    .limit(1);
  if (!member) return new NextResponse("Não autorizado", { status: 401 });

  const [row] = await db
    .select({ key: expenses.receiptKey, name: expenses.receiptName, mime: expenses.receiptMime })
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.familyId, member.familyId), isNull(expenses.deletedAt)))
    .limit(1);
  if (!row?.key || !row.mime) return new NextResponse("Não encontrado", { status: 404 });

  let data: Buffer;
  try {
    data = await readWarrantyFile(member.familyId, row.key);
  } catch {
    return new NextResponse("Arquivo não encontrado", { status: 404 });
  }
  const download = new URL(req.url).searchParams.get("baixar") === "1";
  const ascii = (row.name ?? "comprovante").replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new NextResponse(new Uint8Array(data), {
    headers: {
      "Content-Type": row.mime,
      "Content-Length": String(data.length),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${ascii}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
