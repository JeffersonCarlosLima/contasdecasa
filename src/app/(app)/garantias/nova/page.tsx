import type { Metadata } from "next";
import { isOcrEnabled } from "@/lib/ocr/document-client";
import { listFamily } from "@/lib/family-queries";
import { requireMember } from "@/lib/session";
import { WarrantyForm } from "../_components/WarrantyForm";

export const metadata: Metadata = {
  title: "Adicionar nota — Contas da Casa",
};

export default async function NovaGarantiaPage() {
  const { familyId } = await requireMember();
  const familyData = await listFamily(familyId);
  return (
    <main className="cc-main">
      <div className="cc-wrap">
        <WarrantyForm
          members={familyData.members
            .filter((m) => m.status === "ativo")
            .map((m) => ({ id: m.id, displayName: m.displayName, color: m.color }))}
          ocrEnabled={isOcrEnabled()}
          canEdit
          canDelete={false}
        />
      </div>
    </main>
  );
}
