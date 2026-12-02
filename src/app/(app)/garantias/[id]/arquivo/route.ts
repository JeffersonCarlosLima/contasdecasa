import { NextResponse } from "next/server";
import { z } from "zod";
import { getWarranty } from "@/lib/warranty-queries";
import { readWarrantyFile } from "@/lib/warranty/storage";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { familyMembers } from "@/db/schema";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

/** Entrega o arquivo da nota só para membros ativos da mesma família. */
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

  const warranty = await getWarranty(member.familyId, id);
  if (!warranty) return new NextResponse("Não encontrado", { status: 404 });
  if (!warranty.fileKey || !warranty.fileMime || !warranty.fileName) {
    return new NextResponse("O arquivo desta nota já foi apagado.", { status: 404 });
  }

  let data: Buffer;
  try {
    data = await readWarrantyFile(member.familyId, warranty.fileKey);
  } catch {
    return new NextResponse("Arquivo não encontrado", { status: 404 });
  }
  const download = new URL(req.url).searchParams.get("baixar") === "1";
  const ascii = warranty.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new NextResponse(new Uint8Array(data), {
    headers: {
      "Content-Type": warranty.fileMime,
      "Content-Length": String(data.length),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${ascii}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
