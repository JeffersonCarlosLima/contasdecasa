import Link from "next/link";
import { MonthSwitcher } from "@/components/ui/MonthSwitcher";
import { parseMonthParam, type DisplayStatus } from "@/lib/dates";
import { isOcrEnabled } from "@/lib/env";
import { listExpenses } from "@/lib/expense-queries";
import { listCategories } from "@/lib/catalog-queries";
import { listFamily } from "@/lib/family-queries";
import { isMonthClosed } from "@/lib/period";
import { requireMember } from "@/lib/session";
import { formatBRL } from "@/lib/money";
import {
  ExpenseListView,
  ExpenseResultBanner,
  ImportBatchBanner,
  ScanResultBanner,
  formatSplitNames,
  getBatchSummaryForPage,
  parseExpenseSaveKind,
  type ScanSuccessKind,
  type ViewMode,
} from "./_list";

interface DespesasPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function DespesasPage({ searchParams }: DespesasPageProps) {
  const sp = await searchParams;
  const mesParam = typeof sp.mes === "string" ? sp.mes : undefined;
  const month = parseMonthParam(mesParam);
  const mode: ViewMode = sp.modo === "data" ? "data" : "pessoa";
  const statusParam =
    typeof sp.status === "string" &&
    ["pago", "pendente", "atrasado"].includes(sp.status)
      ? (sp.status as DisplayStatus)
      : null;
  const categoryParam = typeof sp.tipo === "string" ? sp.tipo : null;
  const memberParam = typeof sp.membro === "string" ? sp.membro : null;
  const loteParam = typeof sp.lote === "string" ? sp.lote : undefined;
  const scanParam =
    typeof sp.scan === "string" &&
    ["boleto", "boletos", "receipt-matched", "receipt-created"].includes(sp.scan)
      ? (sp.scan as ScanSuccessKind)
      : null;
  const scanCountRaw = typeof sp.qtd === "string" ? Number(sp.qtd) : undefined;
  const scanCount =
    scanCountRaw !== undefined && Number.isInteger(scanCountRaw) && scanCountRaw > 0
      ? scanCountRaw
      : undefined;
  const scanDuplicateWarning = sp.duplicada === "1";
  const salvaKind = parseExpenseSaveKind(sp.salva);
  const parcelasRaw = typeof sp.parcelas === "string" ? Number(sp.parcelas) : undefined;
  const salvaInstallments =
    parcelasRaw !== undefined && Number.isInteger(parcelasRaw) && parcelasRaw > 0
      ? parcelasRaw
      : undefined;

  const ocrEnabled = isOcrEnabled();
  const { familyId } = await requireMember();

  const [expenseData, categories, familyData, closed, batchSummary] =
    await Promise.all([
      listExpenses(familyId, month, {
        categoryId: categoryParam,
        memberId: memberParam,
        status: statusParam,
      }),
      listCategories(familyId),
      listFamily(familyId),
      isMonthClosed(familyId, month),
      getBatchSummaryForPage(familyId, loteParam, month),
    ]);

  const activeMembers = familyData.members.filter(
    (m) => m.status !== "removido"
  );
  const splitDescription = formatSplitNames(activeMembers);

  const count = expenseData.totals.count;
  const countLabel = count === 1 ? "lançamento" : "lançamentos";

  return (
    <main className="cc-main">
      <div className="cc-wrap">
        {batchSummary && <ImportBatchBanner summary={batchSummary} />}
        {salvaKind && (
          <ExpenseResultBanner kind={salvaKind} installments={salvaInstallments} />
        )}
        {scanParam && (
          <ScanResultBanner
            kind={scanParam}
            count={scanCount}
            hasDuplicateWarning={scanDuplicateWarning}
          />
        )}

        <div className="cc-top">
          <div className="cc-top__titles">
            <h1 className="heading cc-sr-only-sm">Despesas da família</h1>
            <span className="body cc-muted">
              {count} {countLabel} · {formatBRL(expenseData.totals.totalCents)} ·{" "}
              {formatBRL(expenseData.totals.pendingCents)} pendentes
            </span>
          </div>

          <div className="cc-actions cc-actions--top">
            <MonthSwitcher
              month={month}
              basePath="/despesas"
              closed={closed}
            />
            {ocrEnabled && (
              <Link
                className="cc-btn cc-btn--secondary"
                href={`/escanear?mes=${month}`}
                aria-label="Escanear boleto ou comprovante"
                style={{ textDecoration: "none" }}
              >
                {/* celular: rótulo curto para caber lado a lado com "Importar extrato" */}
                <span className="cc-hide-sm">Escanear boleto ou comprovante</span>
                <span className="cc-only-sm" aria-hidden="true">Escanear</span>
              </Link>
            )}
            <Link
              className={`cc-btn cc-btn--secondary${ocrEnabled ? "" : " cc-span-sm"}`}
              href="/importar"
              style={{ textDecoration: "none" }}
            >
              Importar extrato
            </Link>
            <Link
              className="cc-btn cc-btn--primary cc-hide-sm"
              href="/despesas/nova"
              style={{ textDecoration: "none" }}
            >
              Lançar despesa
            </Link>
          </div>
        </div>

        <ExpenseListView
          mode={mode}
          month={month}
          currentStatus={statusParam}
          currentCategory={categoryParam}
          currentMember={memberParam}
          categories={categories}
          members={activeMembers.map((m) => ({
            id: m.id,
            displayName: m.displayName,
            color: m.color,
          }))}
          items={expenseData.items}
          groups={expenseData.groups}
          closed={closed}
          splitDescription={splitDescription}
        />
      </div>
    </main>
  );
}
