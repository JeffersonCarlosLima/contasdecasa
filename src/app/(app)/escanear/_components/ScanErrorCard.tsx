"use client";

import Link from "next/link";
import { AlertCircle } from "lucide-react";

export interface ScanErrorCardProps {
  message: string;
  fileName?: string | null;
  manualHref: string;
  onRetry: () => void;
  onBackToStep1: () => void;
}

export function ScanErrorCard({
  message,
  fileName,
  manualHref,
  onRetry,
  onBackToStep1,
}: ScanErrorCardProps) {
  return (
    <div
      role="alert"
      className="cc-card"
      style={{
        backgroundColor: "var(--danger-soft)",
        borderColor: "var(--danger)",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-4)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          gap: "var(--space-3)",
          color: "var(--danger)",
        }}
      >
        <AlertCircle
          size={20}
          strokeWidth={1.75}
          style={{ flexShrink: 0, marginTop: 2 }}
          aria-hidden="true"
        />
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
          <span className="body" style={{ fontWeight: 600, color: "var(--danger)" }}>
            {message}
          </span>
          {fileName && (
            <span className="caption" style={{ color: "var(--ink)" }}>
              Arquivo mantido: {fileName}{" "}
              <button
                type="button"
                className="cc-btn cc-btn--ghost cc-btn--sm"
                style={{
                  minHeight: 40,
                  padding: "0 var(--space-2)",
                  textDecoration: "underline",
                  verticalAlign: "baseline",
                }}
                onClick={onBackToStep1}
              >
                Trocar arquivo
              </button>
            </span>
          )}
        </div>
      </div>

      <div
        className="cc-formfoot cc-actions--wide"
        style={{ borderTopColor: "var(--line)" }}
      >
        <Link
          href={manualHref}
          className="cc-btn cc-btn--secondary"
          style={{ textDecoration: "none" }}
        >
          Lançar manualmente
        </Link>
        <button
          type="button"
          className="cc-btn cc-btn--primary"
          onClick={onRetry}
        >
          Tentar de novo
        </button>
      </div>
    </div>
  );
}
