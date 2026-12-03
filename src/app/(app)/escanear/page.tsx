import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { families, monthlyPeriods } from "@/db/schema";
import { listCategories, listPaymentMethods } from "@/lib/catalog-queries";
import { parseMonthParam } from "@/lib/dates";
import { isOcrEnabled } from "@/lib/env";
import { listFamily } from "@/lib/family-queries";
import { toMonthKey } from "@/lib/period";
import { requireMember } from "@/lib/session";
import { ScanClient } from "./_components/ScanClient";

export const metadata: Metadata = {
  title: "Escanear documento — Contas da Casa",
};

interface EscanearPageProps {
  searchParams?: Promise<{ mes?: string }>;
}

export default async function EscanearPage({ searchParams }: EscanearPageProps) {
  if (!isOcrEnabled()) {
    redirect("/despesas");
  }

  const { member, familyId } = await requireMember();
  const search = searchParams ? await searchParams : undefined;
  const mes = parseMonthParam(search?.mes);

  const [categories, paymentMethods, familyData, [familyRow], closedRows] =
    await Promise.all([
      listCategories(familyId),
      listPaymentMethods(familyId),
      listFamily(familyId),
      db
        .select({ defaultSplitRule: families.defaultSplitRule })
        .from(families)
        .where(eq(families.id, familyId))
        .limit(1),
      db
        .select({ month: monthlyPeriods.month })
        .from(monthlyPeriods)
        .where(
          and(
            eq(monthlyPeriods.familyId, familyId),
            isNotNull(monthlyPeriods.closedAt)
          )
        ),
    ]);

  const closedMonths = closedRows.map((row) => toMonthKey(row.month));

  return (
    <main className="cc-main">
      <div className="cc-wrap" style={{ maxWidth: 880 }}>
        <ScanClient
          currentMember={{
            id: member.id,
            displayName: member.displayName,
            role: member.role,
          }}
          defaultSplitRule={familyRow?.defaultSplitRule ?? "proporcional"}
          categories={categories.map((c) => ({
            id: c.id,
            name: c.name,
            color: c.color,
          }))}
          paymentMethods={paymentMethods.map((pm) => ({
            id: pm.id,
            name: pm.name,
            type: pm.type,
            archived: pm.archived,
            closingDay: pm.closingDay,
            dueDay: pm.dueDay,
          }))}
          members={familyData.members
            .filter((m) => m.status !== "removido")
            .map((m) => ({
              id: m.id,
              displayName: m.displayName,
              color: m.color,
              participatesInSplit: m.participatesInSplit,
              status: m.status,
            }))}
          closedMonths={closedMonths}
          initialMonth={mes}
        />
      </div>
    </main>
  );
}
