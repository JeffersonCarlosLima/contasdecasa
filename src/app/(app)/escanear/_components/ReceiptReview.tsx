"use client";

import { useState, useTransition } from "react";
import { AlertCircle } from "lucide-react";
import { confirmReceiptMatchAction } from "@/app/(app)/escanear/actions";
import { ReceiptCreateForm } from "./receipt-create-form";
import {
  getReceiptMatchFooterState,
  isDateInClosedMonth,
  type ReceiptReviewProps,
} from "./receipt-helpers";
import { ReceiptMatchesList } from "./receipt-matches-list";
import { ReceiptSummaryCard } from "./receipt-summary-card";

export type { ReceiptReviewProps } from "./receipt-helpers";

export function ReceiptReview({
  scan,
  matches,
  suggestion,
  duplicateExpense,
  currentMember,
  defaultSplitRule,
  categories,
  paymentMethods,
  members,
  closedMonths,
  initialMonth,
  onChangeDocument,
  onCancel,
  onSuccess,
}: ReceiptReviewProps) {
  const [stepMode, setStepMode] = useState<"match" | "create">("match");
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const hasMatches = matches.length > 0;
  const isPaidOnClosed = isDateInClosedMonth(scan.paidOn, closedMonths);

  const selectedMatch =
    matches.find((m) => m.id === selectedMatchId) ?? null;

  const footerState = getReceiptMatchFooterState({
    hasMatches,
    selectedMatchId: selectedMatch?.id ?? null,
    isPaidOnClosed,
    isPending,
  });

  const handleConfirmMatch = () => {
    if (!selectedMatch || isPaidOnClosed) return;
    setMatchError(null);

    startTransition(async () => {
      try {
        const result = await confirmReceiptMatchAction({
          expenseId: selectedMatch.id,
          paidOn: scan.paidOn,
        });

        if (!result.ok) {
          setMatchError(result.error);
          return;
        }

        const targetMonth =
          selectedMatch.referenceMonth.slice(0, 7) ||
          scan.paidOn?.slice(0, 7) ||
          initialMonth;

        onSuccess({
          month: targetMonth,
          kind: "receipt-matched",
        });
      } catch (err) {
        setMatchError(
          err instanceof Error
            ? err.message
            : "Ocorreu um erro ao marcar a despesa como paga."
        );
      }
    });
  };

  if (stepMode === "create") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
        <ReceiptSummaryCard
          scan={scan}
          closedMonths={closedMonths}
          onChangeDocument={onChangeDocument}
          disabled={isPending}
        />

        <ReceiptCreateForm
          scan={scan}
          suggestion={suggestion}
          duplicateExpense={duplicateExpense}
          currentMember={currentMember}
          defaultSplitRule={defaultSplitRule}
          categories={categories}
          paymentMethods={paymentMethods}
          members={members}
          closedMonths={closedMonths}
          hasMatches={hasMatches}
          onBackToMatches={() => {
            setMatchError(null);
            setStepMode("match");
          }}
          onCancel={onCancel}
          onSuccess={onSuccess}
        />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
      <ReceiptSummaryCard
        scan={scan}
        closedMonths={closedMonths}
        onChangeDocument={onChangeDocument}
        disabled={isPending}
      />

      <ReceiptMatchesList
        matches={matches}
        selectedMatchId={selectedMatchId}
        onSelectMatch={(id) => {
          setSelectedMatchId(id);
          if (matchError) setMatchError(null);
        }}
        currentMember={currentMember}
        disabled={isPending}
      />

      {matchError && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-2)",
            padding: "var(--space-3) var(--space-4)",
            borderRadius: "var(--radius-md)",
            background: "var(--danger-soft)",
            color: "var(--danger)",
            border: "1px solid var(--danger)",
            font: "500 14px/20px var(--font-sans)",
          }}
        >
          <AlertCircle size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span>{matchError}</span>
        </div>
      )}

      <div aria-live="polite" className="caption cc-muted" style={{ minHeight: 16 }}>
        {isPending ? "Marcando despesa como paga…" : ""}
      </div>

      <div className="cc-formfoot cc-actions--wide" style={{ marginTop: 0 }}>
        <button
          type="button"
          className="cc-btn cc-btn--secondary"
          style={{ minHeight: 40 }}
          onClick={onCancel}
          disabled={isPending}
        >
          Cancelar
        </button>

        {footerState.showSecondaryCreate && (
          <button
            type="button"
            className="cc-btn cc-btn--secondary"
            style={{ minHeight: 40 }}
            onClick={() => setStepMode("create")}
            disabled={isPending}
          >
            Criar despesa já paga
          </button>
        )}

        <button
          type="button"
          className="cc-btn cc-btn--primary"
          style={{ minHeight: 40 }}
          onClick={
            footerState.primaryAction === "mark-paid"
              ? handleConfirmMatch
              : () => setStepMode("create")
          }
          disabled={footerState.primaryDisabled}
        >
          {footerState.primaryLabel}
        </button>
      </div>
    </div>
  );
}
