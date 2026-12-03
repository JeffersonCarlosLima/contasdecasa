"use client";

import { AlertCircle, AlertTriangle } from "lucide-react";
import { formatBRL } from "@/lib/money";
import type { ComprovanteScan } from "@/lib/ocr/types";
import {
  formatClosedMonthAlert,
  formatFullDatePtBr,
  formatReceiptMethod,
  hasReceiptConfidenceWarning,
  isDateInClosedMonth,
} from "./receipt-helpers";

export interface ReceiptSummaryCardProps {
  scan: ComprovanteScan;
  closedMonths: string[];
  onChangeDocument: () => void;
  disabled?: boolean;
}

export function ReceiptSummaryCard({
  scan,
  closedMonths,
  onChangeDocument,
  disabled = false,
}: ReceiptSummaryCardProps) {
  const showConfidenceWarning = hasReceiptConfidenceWarning(scan);
  const isPaidOnClosed = isDateInClosedMonth(scan.paidOn, closedMonths);
  const methodLabel = formatReceiptMethod(scan.method);

  return (
    <section
      className="cc-card"
      aria-label="Pagamento lido"
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}
    >
      <div className="cc-card__head" style={{ marginBottom: 0 }}>
        <h2 className="title">Pagamento lido</h2>
        <button
          type="button"
          className="cc-btn cc-btn--secondary cc-btn--sm"
          style={{ minHeight: 40 }}
          onClick={onChangeDocument}
          disabled={disabled}
        >
          Trocar documento
        </button>
      </div>

      {showConfidenceWarning && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-2)",
            padding: "var(--space-3) var(--space-4)",
            borderRadius: "var(--radius-md)",
            background: "var(--pending-soft)",
            color: "var(--pending)",
            border: "1px solid var(--pending)",
            font: "500 14px/20px var(--font-sans)",
          }}
        >
          <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span>Confira os dados lidos do comprovante.</span>
        </div>
      )}

      {isPaidOnClosed && scan.paidOn && (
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
          <span>{formatClosedMonthAlert(scan.paidOn)}</span>
        </div>
      )}

      <div className="cc-form">
        <div className="cc-field">
          <span className="cc-field__label">Valor pago</span>
          <span className="title cc-num">
            {scan.amountCents !== null
              ? formatBRL(scan.amountCents)
              : "Não identificado"}
          </span>
        </div>

        <div className="cc-field">
          <span className="cc-field__label">Data do pagamento</span>
          <span className="body">{formatFullDatePtBr(scan.paidOn)}</span>
        </div>

        <div className="cc-field">
          <span className="cc-field__label">Favorecido / Recebedor</span>
          <span className="body">{scan.payee ?? "Não identificado"}</span>
        </div>

        {(methodLabel || scan.transactionId) && (
          <div className="cc-field">
            <span className="cc-field__label">
              {methodLabel ? "Meio e autenticação" : "Autenticação / ID"}
            </span>
            <span className="body" style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "baseline" }}>
              {methodLabel && <span>{methodLabel}</span>}
              {scan.transactionId && (
                <span className="caption cc-muted" style={{ wordBreak: "break-all" }}>
                  {methodLabel ? `· ID ${scan.transactionId}` : scan.transactionId}
                </span>
              )}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
