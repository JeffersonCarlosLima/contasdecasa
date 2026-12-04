"use client";

import { useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import {
  getExpenseSaveMessage,
  type ExpenseSaveKind,
} from "./expense-banner-utils";

export interface ExpenseResultBannerProps {
  kind: ExpenseSaveKind;
  installments?: number;
}

export function ExpenseResultBanner({
  kind,
  installments,
}: ExpenseResultBannerProps) {
  const [visible, setVisible] = useState(true);

  if (!visible) {
    return null;
  }

  function handleDismiss() {
    setVisible(false);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("salva");
      url.searchParams.delete("parcelas");
      const newQuery = url.searchParams.toString();
      const newUrl = url.pathname + (newQuery ? `?${newQuery}` : "");
      window.history.replaceState({}, "", newUrl);
    }
  }

  const message = getExpenseSaveMessage(kind, installments);

  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: "var(--space-3)",
        background: "var(--surface-raised)",
        border: "1px solid var(--line)",
        borderLeft: "4px solid var(--invest)",
        borderRadius: "var(--radius-md)",
        padding: "var(--space-3) var(--space-4)",
        boxShadow: "var(--shadow-card)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--space-3)",
          flex: 1,
          minWidth: 0,
        }}
      >
        <CheckCircle2
          size={20}
          style={{ color: "var(--invest)", flexShrink: 0 }}
          aria-hidden="true"
        />
        <span
          style={{
            font: "400 14px/20px var(--font-sans)",
            color: "var(--ink)",
            wordBreak: "break-word",
          }}
        >
          {message}
        </span>
      </div>

      <button
        type="button"
        className="cc-btn cc-btn--ghost cc-btn--sm"
        onClick={handleDismiss}
        aria-label="Fechar aviso"
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          minWidth: 40,
          minHeight: 40,
          width: 40,
          height: 40,
          margin: "-6px -8px -6px 0",
          padding: 0,
          flexShrink: 0,
        }}
      >
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
