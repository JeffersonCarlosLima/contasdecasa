"use client";

import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Camera, FileText, Loader2, Upload } from "lucide-react";
import { formatFileSize } from "@/app/(app)/importar/_upload/helpers";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

export type ScanDocKindChoice = "boleto" | "comprovante";

export interface ScanUploadStepProps {
  kind: ScanDocKindChoice;
  onKindChange: (kind: ScanDocKindChoice) => void;
  file: File | null;
  previewUrl: string | null;
  fileError: string | null;
  isPreparing: boolean;
  isSubmitting: boolean;
  isQueued: boolean;
  onFileSelect: (file: File | null) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

export function ScanUploadStep({
  kind,
  onKindChange,
  file,
  previewUrl,
  fileError,
  isPreparing,
  isSubmitting,
  isQueued,
  onFileSelect,
  onSubmit,
  onCancel,
}: ScanUploadStepProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const desktopInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const mobileFileInputRef = useRef<HTMLInputElement>(null);

  const busy = isPreparing || isSubmitting;

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (busy) return;
    setIsDragOver(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (busy) return;
    const dropped = e.dataTransfer.files?.[0] ?? null;
    if (dropped) {
      onFileSelect(dropped);
    }
  };

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0] ?? null;
    // Permite re-selecionar o mesmo arquivo após erro/troca
    e.target.value = "";
    if (selected) {
      onFileSelect(selected);
    }
  };

  const handleClearFile = () => {
    if (busy) return;
    onFileSelect(null);
  };

  return (
    <div
      className="cc-card"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
      }}
    >
      <div>
        <SegmentedControl
          label="Tipo de documento"
          options={[
            { value: "boleto", label: "Boleto" },
            { value: "comprovante", label: "Comprovante" },
          ]}
          value={kind}
          onChange={onKindChange}
          disabled={busy}
        />
      </div>

      <div className="cc-field cc-field--full">
        <input
          ref={desktopInputRef}
          type="file"
          accept="application/pdf,image/*,.heic,.heif,.tiff,.tif,.webp"
          style={{ display: "none" }}
          disabled={busy}
          onChange={handleInputChange}
          aria-hidden="true"
          tabIndex={-1}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: "none" }}
          disabled={busy}
          onChange={handleInputChange}
          aria-hidden="true"
          tabIndex={-1}
        />
        <input
          ref={mobileFileInputRef}
          type="file"
          accept="application/pdf,image/*,.heic,.heif,.tiff,.tif,.webp"
          style={{ display: "none" }}
          disabled={busy}
          onChange={handleInputChange}
          aria-hidden="true"
          tabIndex={-1}
        />

        {file ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "var(--space-3)",
              flexWrap: "wrap",
              padding: "var(--space-3) var(--space-4)",
              backgroundColor: "var(--surface-sunken)",
              border: "1px solid var(--line)",
              borderRadius: "var(--radius-md)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "var(--space-3)",
                minWidth: 0,
                flex: 1,
              }}
            >
              {previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewUrl}
                  alt="Prévia do documento selecionado"
                  style={{
                    width: 56,
                    height: 56,
                    objectFit: "cover",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--line)",
                    flexShrink: 0,
                  }}
                />
              ) : (
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: "var(--radius-sm)",
                    backgroundColor: "var(--surface-raised)",
                    border: "1px solid var(--line)",
                    display: "grid",
                    placeItems: "center",
                    flexShrink: 0,
                  }}
                >
                  <FileText
                    size={24}
                    style={{ color: "var(--brand-ink)" }}
                    aria-hidden="true"
                  />
                </div>
              )}

              <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                <span
                  className="label"
                  style={{
                    fontWeight: 600,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {file.name}
                </span>
                <span className="caption cc-muted">{formatFileSize(file.size)}</span>
              </div>
            </div>

            <button
              type="button"
              className="cc-btn cc-btn--secondary cc-btn--sm"
              style={{ minHeight: 40 }}
              disabled={busy}
              onClick={handleClearFile}
            >
              Trocar
            </button>
          </div>
        ) : (
          <>
            {/* Desktop dropzone */}
            <div
              role="button"
              tabIndex={busy ? -1 : 0}
              aria-label="Arraste o boleto ou comprovante aqui ou clique para selecionar"
              className="cc-card cc-hide-sm focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => {
                if (!busy) desktopInputRef.current?.click();
              }}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !busy) {
                  e.preventDefault();
                  desktopInputRef.current?.click();
                }
              }}
              style={{
                border: isDragOver
                  ? "2px dashed var(--brand-ink)"
                  : fileError
                  ? "1px dashed var(--danger)"
                  : "1px dashed var(--line)",
                background: isDragOver ? "var(--surface-sunken)" : "transparent",
                boxShadow: "none",
                padding: "var(--space-6) var(--space-4)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: "var(--space-2)",
                cursor: busy ? "not-allowed" : "pointer",
                transition: "border-color 0.15s ease, background-color 0.15s ease",
                textAlign: "center",
              }}
            >
              <Upload
                size={32}
                strokeWidth={1.75}
                style={{ color: "var(--ink-muted)" }}
                aria-hidden="true"
              />
              <span className="label" style={{ fontWeight: 500, color: "var(--ink)" }}>
                Arraste o boleto ou comprovante aqui ou clique para selecionar
              </span>
              <span className="caption cc-muted">
                PDF, JPG, PNG, WebP, TIFF ou HEIC (até 10 MB)
              </span>
            </div>

            {/* Mobile camera & file buttons */}
            <div
              className="cc-only-sm"
              style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
            >
              <button
                type="button"
                className="cc-btn cc-btn--secondary"
                style={{ width: "100%", minHeight: 44 }}
                disabled={busy}
                onClick={() => cameraInputRef.current?.click()}
              >
                <Camera size={20} strokeWidth={1.75} aria-hidden="true" />
                Tirar foto
              </button>
              <button
                type="button"
                className="cc-btn cc-btn--secondary"
                style={{ width: "100%", minHeight: 44 }}
                disabled={busy}
                onClick={() => mobileFileInputRef.current?.click()}
              >
                <Upload size={20} strokeWidth={1.75} aria-hidden="true" />
                Escolher arquivo
              </button>
            </div>
          </>
        )}

        <span className="cc-field__hint">
          Enquadre o boleto inteiro, com boa luz e sem reflexo.
        </span>

        {fileError && (
          <span role="alert" className="cc-field__hint cc-field__hint--error">
            {fileError}
          </span>
        )}
      </div>

      {(isPreparing || isSubmitting) && (
        <div
          role="status"
          aria-live="polite"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-3)",
            padding: "var(--space-3) var(--space-4)",
            backgroundColor: "var(--surface-sunken)",
            border: "1px solid var(--line)",
            borderRadius: "var(--radius-md)",
          }}
        >
          <Loader2
            size={20}
            strokeWidth={1.75}
            className="animate-spin"
            style={{ color: "var(--brand-ink)", flexShrink: 0 }}
            aria-hidden="true"
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="body" style={{ fontWeight: 600 }}>
              {isPreparing ? "Preparando imagem…" : "Lendo documento…"}
            </span>
            {isSubmitting && isQueued && (
              <span className="caption cc-muted">
                Na fila do leitor. Isso pode levar alguns segundos.
              </span>
            )}
          </div>
        </div>
      )}

      <div className="cc-formfoot cc-actions--wide">
        <button
          type="button"
          className="cc-btn cc-btn--secondary"
          disabled={isPreparing}
          onClick={onCancel}
        >
          Cancelar
        </button>
        <button
          type="button"
          className="cc-btn cc-btn--primary"
          disabled={!file || busy || Boolean(fileError)}
          onClick={onSubmit}
        >
          Ler documento
        </button>
      </div>
    </div>
  );
}
