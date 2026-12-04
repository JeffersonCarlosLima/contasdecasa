"use client";

import { useId, useState } from "react";
import { RECEIPT_RETENTION_DAYS } from "@/lib/receipt-retention";
import { formatBytes, getReceiptEmptyControl, isAcceptableReceipt, RECEIPT_ACCEPT, RECEIPT_ERROR } from "./receipt-utils";

export interface ReceiptFieldProps {
  /** Comprovante já guardado (edição). */
  existing: { name: string; size: number; daysLeft?: number | null } | null;
  /** Só existe na edição: usado no link "Ver". */
  expenseId?: string;
  file: File | null;
  removed: boolean;
  disabled?: boolean;
  onPick: (file: File) => void;
  onClearFile: () => void;
  onRemoveExisting: () => void;
}

/** Anexo do comprovante de pagamento: um arquivo por despesa, opcional. */
export function ReceiptField({
  existing,
  expenseId,
  file,
  removed,
  disabled,
  onPick,
  onClearFile,
  onRemoveExisting,
}: ReceiptFieldProps) {
  const inputId = useId();
  const [error, setError] = useState<string | null>(null);

  const showExisting = !file && existing && !removed;
  const current = file ? { name: file.name, size: file.size } : showExisting ? existing : null;

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0];
    e.target.value = ""; // permite escolher o mesmo arquivo de novo
    if (!picked) return;
    if (!isAcceptableReceipt(picked)) {
      setError(RECEIPT_ERROR);
      return;
    }
    setError(null);
    onPick(picked);
  }

  return (
    <div className="cc-field cc-field--full">
      <span className="cc-field__label">Comprovante de pagamento (opcional)</span>

      {current ? (
        <div className="cc-receipt">
          <svg className="cc-receipt__icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l9-9a3.7 3.7 0 0 1 5.2 5.2l-9 9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2" />
          </svg>
          <span className="cc-receipt__meta">
            <b className="cc-cell-text">{current.name}</b>
            <span className="caption cc-muted">
              {formatBytes(current.size)}
              {file ? " · será anexado ao salvar" : ""}
              {showExisting && existing && typeof existing.daysLeft === "number"
                ? ` · será apagado ${existing.daysLeft === 0 ? "hoje" : existing.daysLeft === 1 ? "em 1 dia" : `em ${existing.daysLeft} dias`}`
                : ""}
            </span>
          </span>
          <span className="cc-receipt__actions">
            {showExisting && expenseId && (
              <a className="cc-btn cc-btn--ghost cc-btn--sm" href={`/despesas/${expenseId}/comprovante`} target="_blank" rel="noopener noreferrer">
                Ver
              </a>
            )}
            {!disabled && (
              <>
                <label className="cc-btn cc-btn--ghost cc-btn--sm" htmlFor={inputId}>
                  Trocar
                </label>
                <button
                  type="button"
                  className="cc-btn cc-btn--ghost cc-btn--sm"
                  onClick={file ? onClearFile : onRemoveExisting}
                >
                  Remover
                </button>
              </>
            )}
          </span>
        </div>
      ) : getReceiptEmptyControl(disabled) === "disabled-button" ? (
        <button
          type="button"
          className="cc-receipt cc-receipt--empty"
          disabled
          aria-disabled="true"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l9-9a3.7 3.7 0 0 1 5.2 5.2l-9 9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2" />
          </svg>
          Anexar comprovante
        </button>
      ) : (
        <label className="cc-receipt cc-receipt--empty" htmlFor={inputId}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l9-9a3.7 3.7 0 0 1 5.2 5.2l-9 9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2" />
          </svg>
          Anexar comprovante
        </label>
      )}

      {/* Escondido só visualmente: continua alcançável pelo teclado através do rótulo. */}
      <input
        id={inputId}
        className="cc-sr-only"
        type="file"
        accept={RECEIPT_ACCEPT}
        disabled={disabled}
        onChange={handleChange}
      />

      {error ? (
        <span className="cc-field__hint cc-field__hint--error" role="alert">
          {error}
        </span>
      ) : (
        <span className="cc-field__hint">PDF ou foto (JPG, PNG, WebP), até 10 MB. O arquivo é apagado {RECEIPT_RETENTION_DAYS} dias depois de anexado; o registro da despesa fica.</span>
      )}
    </div>
  );
}
