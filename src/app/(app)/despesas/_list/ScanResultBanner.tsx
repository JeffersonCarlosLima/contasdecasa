"use client";

import { useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import {
  getScanSuccessMessage,
  type ScanSuccessKind,
} from "./scan-banner-utils";

export type { ScanSuccessKind } from "./scan-banner-utils";

export interface ScanResultBannerProps {
  kind: ScanSuccessKind;
  count?: number;
  hasDuplicateWarning?: boolean;
}

export function ScanResultBanner({
  kind,
  count,
  hasDuplicateWarning = false,
}: ScanResultBannerProps) {
  const [visible, setVisible] = useState(true);

  if (!visible) {
    return null;
  }

  function handleDismiss() {
    setVisible(false);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("scan");
      url.searchParams.delete("qtd");
      url.searchParams.delete("duplicada");
      const newQuery = url.searchParams.toString();
      const newUrl = url.pathname + (newQuery ? `?${newQuery}` : "");
      window.history.replaceState({}, "", newUrl);
    }
  }

  const message = getScanSuccessMessage(kind, count);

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
          alignItems: "flex-start",
          gap: "var(--space-3)",
          flex: 1,
          minWidth: 0,
        }}
      >
        <CheckCircle2
          size={20}
          style={{ color: "var(--invest)", flexShrink: 0, marginTop: 2 }}
          aria-hidden="true"
        />
        <div
          style={{
            font: "400 14px/20px var(--font-sans)",
            color: "var(--ink)",
            wordBreak: "break-word",
          }}
        >
          <span>{message}</span>
          {hasDuplicateWarning && (
            <span className="cc-muted" style={{ display: "block", marginTop: 2 }}>
              Atenção: já existia uma despesa com os mesmos dados neste mês.
            </span>
          )}
        </div>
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
