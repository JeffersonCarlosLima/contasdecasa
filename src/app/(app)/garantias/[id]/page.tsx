import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { isOcrEnabled } from "@/lib/ocr/document-client";
import { listFamily } from "@/lib/family-queries";
import { requireMember } from "@/lib/session";
import { getWarranty } from "@/lib/warranty-queries";
import { canManageWarranty } from "@/lib/warranty/permissions";
import { WarrantyForm } from "../_components/WarrantyForm";

export const metadata: Metadata = {
  title: "Editar nota — Contas da Casa",
};

export default async function GarantiaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const { familyId, member, role } = await requireMember();
  const warranty = await getWarranty(familyId, id);
  if (!warranty) notFound();
  const familyData = await listFamily(familyId);
  const canManage = canManageWarranty({ role, memberId: member.id }, warranty);

  return (
    <main className="cc-main">
      <div className="cc-wrap">
        <WarrantyForm
          initial={{
            id: warranty.id,
            product: warranty.product,
            store: warranty.store,
            purchaseDate: warranty.purchaseDate,
            amountCents: warranty.amountCents,
            warrantyMonths: warranty.warrantyMonths,
            expiresOn: warranty.expiresOn,
            invoiceNumber: warranty.invoiceNumber,
            notes: warranty.notes,
            ownerMemberId: warranty.owner?.id ?? null,
            fileName: warranty.fileName,
            fileMime: warranty.fileMime,
            fileDeleteOn: warranty.fileDeleteOn,
          }}
          members={familyData.members
            .filter((m) => m.status === "ativo")
            .map((m) => ({ id: m.id, displayName: m.displayName, color: m.color }))}
          ocrEnabled={isOcrEnabled()}
          canEdit={canManage}
          canDelete={canManage}
        />
      </div>
    </main>
  );
}
