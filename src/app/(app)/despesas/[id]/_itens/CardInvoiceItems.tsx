"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { cx } from "@/components/ui/cx";
import { todayISO } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import { reconcile } from "@/lib/card-items/reconcile";
import type { CardItemRow } from "@/lib/card-items/queries";
import { MappingStep } from "@/app/(app)/importar/_upload/MappingStep";
import type { MappingConfig, NeedsMappingData } from "@/app/(app)/importar/_upload/types";
import { saveMapping } from "@/app/(app)/importar/actions";
import {
  deleteCardItem,
  saveCardItems,
  scanCardInvoice,
  type ScanItemsResult,
  updateCardItem,
} from "../itens-actions";

interface Draft {
  key: string;
  purchaseDate: string;
  description: string;
  amountCents: number | null;
  installmentNumber: number | null;
  installmentTotal: number | null;
}

interface ReviewRow extends Draft {
  selected: boolean;
  duplicate: boolean;
  lowConfidence: boolean;
}

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
let seq = 0;
const newKey = () => `k${++seq}`;

function emptyDraft(): Draft {
  return { key: newKey(), purchaseDate: todayISO(), description: "", amountCents: null, installmentNumber: null, installmentTotal: null };
}

const toPayload = (d: Draft) => ({
  purchaseDate: d.purchaseDate,
  description: d.description,
  amountCents: d.amountCents ?? 0,
  installmentNumber: d.installmentNumber,
  installmentTotal: d.installmentTotal,
});

function numOrNull(v: string): number | null {
  const n = Number(v);
  return v.trim() === "" || !Number.isInteger(n) ? null : n;
}

function DraftFields({ d, onChange, disabled }: { d: Draft; onChange: (d: Draft) => void; disabled?: boolean }) {
  return (
    <div className="cc-form">
      <label className="cc-field">
        <span className="cc-field__label">Data da compra</span>
        <span className="cc-input">
          <input type="date" className="cc-input__text" value={d.purchaseDate} disabled={disabled} onChange={(e) => onChange({ ...d, purchaseDate: e.target.value })} />
        </span>
      </label>
      <label className="cc-field">
        <span className="cc-field__label">Descrição</span>
        <span className="cc-input">
          <input className="cc-input__text" value={d.description} disabled={disabled} maxLength={160} onChange={(e) => onChange({ ...d, description: e.target.value })} placeholder="Ex.: Mercado Livre" />
        </span>
      </label>
      <MoneyInput label="Valor" value={d.amountCents} disabled={disabled} hint="Estorno em negativo, ex.: -50,00." onChange={(c) => onChange({ ...d, amountCents: c })} />
      <div className="cc-field">
        <span className="cc-field__label">Parcela (opcional)</span>
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="cc-input"><input aria-label="Parcela atual" inputMode="numeric" className="cc-input__text" value={d.installmentNumber ?? ""} disabled={disabled} onChange={(e) => onChange({ ...d, installmentNumber: numOrNull(e.target.value) })} placeholder="3" /></span>
          <span>de</span>
          <span className="cc-input"><input aria-label="Total de parcelas" inputMode="numeric" className="cc-input__text" value={d.installmentTotal ?? ""} disabled={disabled} onChange={(e) => onChange({ ...d, installmentTotal: numOrNull(e.target.value) })} placeholder="10" /></span>
        </span>
      </div>
    </div>
  );
}

export function CardInvoiceItems({
  expenseId,
  totalCents,
  items,
  canEdit,
}: {
  expenseId: string;
  totalCents: number;
  items: CardItemRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [review, setReview] = useState<{ source: "ocr" | "csv"; rows: ReviewRow[] } | null>(null);
  const [needsMapping, setNeedsMapping] = useState<{ file: File; data: NeedsMappingData; error?: string } | null>(null);
  const [scanning, setScanning] = useState(false);

  const rec = reconcile(totalCents, items);

  function run(task: () => Promise<{ ok: boolean; error?: string }>, onDone: () => void) {
    setError(null);
    startTransition(async () => {
      const r = await task();
      if (!r.ok) return setError(r.error ?? "Não foi possível salvar.");
      onDone();
      router.refresh();
    });
  }

  function saveEditing() {
    if (!editing) return;
    const payload = toPayload(editing.draft);
    run(
      () => (editing.id ? updateCardItem({ id: editing.id, item: payload }) : saveCardItems({ expenseId, source: "manual", items: [payload] })),
      () => setEditing(null),
    );
  }

  function applyScanResult(r: ScanItemsResult, file: File) {
    if (r.ok) {
      setNeedsMapping(null);
      setReview({
        source: r.source,
        rows: r.rows.map((x) => ({
          key: newKey(),
          purchaseDate: x.purchaseDate,
          description: x.description,
          amountCents: x.amountCents,
          installmentNumber: x.installmentNumber,
          installmentTotal: x.installmentTotal,
          selected: x.selected && !x.duplicate,
          duplicate: x.duplicate,
          lowConfidence: x.lowConfidence,
        })),
      });
      return;
    }
    if ("needsMapping" in r) {
      setNeedsMapping({ file, data: { headers: r.headers, sample: r.sample } });
      return;
    }
    if (needsMapping) {
      setNeedsMapping({ ...needsMapping, error: r.error });
    } else {
      setError(r.error);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setScanning(true);
    const fd = new FormData();
    fd.set("file", file);
    const r = await scanCardInvoice(expenseId, fd).catch(() => ({ ok: false as const, error: "Não conseguimos ler a fatura. Lance os itens à mão." }));
    setScanning(false);
    if (fileRef.current) fileRef.current.value = "";
    applyScanResult(r, file);
  }

  async function handleMappingSubmit(config: MappingConfig, name: string) {
    if (!needsMapping) return;
    setScanning(true);
    setNeedsMapping({ ...needsMapping, error: undefined });
    const mapRes = await saveMapping({ name, config }).catch(() => ({ ok: false as const, error: "Não foi possível salvar o mapeamento." }));
    if (!mapRes.ok) {
      setScanning(false);
      setNeedsMapping({ ...needsMapping, error: mapRes.error });
      return;
    }
    const fd = new FormData();
    fd.set("file", needsMapping.file);
    fd.set("mappingId", mapRes.mappingId);
    const r = await scanCardInvoice(expenseId, fd).catch(() => ({ ok: false as const, error: "Não conseguimos ler a fatura com este modelo." }));
    setScanning(false);
    applyScanResult(r, needsMapping.file);
  }

  function patchRow(key: string, patch: Partial<ReviewRow>) {
    setReview((prev) => prev && { ...prev, rows: prev.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) });
  }

  const chosen = review?.rows.filter((r) => r.selected) ?? [];
  const chosenTotal = chosen.reduce((s, r) => s + (r.amountCents ?? 0), 0);

  function confirmReview() {
    if (!review) return;
    run(
      () => saveCardItems({ expenseId, source: review.source, items: chosen.map(toPayload) }),
      () => setReview(null),
    );
  }

  const checkText =
    rec.status === "vazio"
      ? "Nenhum item lançado ainda."
      : rec.status === "confere"
        ? `Itens ${formatBRL(rec.itemsCents)} de ${formatBRL(totalCents)} · confere`
        : rec.status === "faltam"
          ? `Itens ${formatBRL(rec.itemsCents)} de ${formatBRL(totalCents)} · faltam ${formatBRL(rec.diffCents)}`
          : `Itens ${formatBRL(rec.itemsCents)} de ${formatBRL(totalCents)} · passam ${formatBRL(-rec.diffCents)}`;

  return (
    <section className="cc-card" aria-labelledby="itens-fatura" style={{ marginTop: "var(--space-4)", display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12 }}>
        <div>
          <h2 id="itens-fatura" style={{ margin: 0, fontSize: 18 }}>Itens da fatura</h2>
          <p className={cx("cc-muted")} role="status" style={{ margin: "4px 0 0", color: rec.status === "faltam" || rec.status === "excede" ? "var(--warning, var(--danger))" : undefined }}>
            {checkText}
          </p>
          <p className="cc-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>Os itens não somam de novo no mês: só o total da fatura conta.</p>
        </div>
        {canEdit && !review && !needsMapping && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
            <button type="button" className="cc-btn cc-btn--secondary" style={{ minHeight: 40 }} disabled={pending || scanning} onClick={() => setEditing({ id: null, draft: emptyDraft() })}>
              Adicionar item
            </button>
            <button type="button" className="cc-btn cc-btn--primary" style={{ minHeight: 40 }} disabled={pending || scanning} onClick={() => fileRef.current?.click()}>
              {scanning ? "Lendo a fatura…" : "Importar da fatura (PDF, foto ou CSV)"}
            </button>
            <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,.csv,text/csv" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
          </div>
        )}
      </div>

      {error && <div role="alert" className="cc-field__hint cc-field__hint--error" style={{ fontSize: 14 }}>{error}</div>}

      {editing && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <DraftFields d={editing.draft} disabled={pending} onChange={(draft) => setEditing({ ...editing, draft })} />
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="cc-btn cc-btn--ghost" style={{ minHeight: 40 }} disabled={pending} onClick={() => setEditing(null)}>Cancelar</button>
            <button type="button" className="cc-btn cc-btn--primary" style={{ minHeight: 40 }} disabled={pending} onClick={saveEditing}>{pending ? "Salvando…" : "Salvar item"}</button>
          </div>
        </div>
      )}

      {needsMapping && !review ? (
        <MappingStep
          headers={needsMapping.data.headers}
          sample={needsMapping.data.sample}
          onSubmit={handleMappingSubmit}
          onBack={() => setNeedsMapping(null)}
          isSubmitting={scanning}
          error={needsMapping.error}
        />
      ) : review ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <p style={{ margin: 0 }}><strong>Revise os itens lidos.</strong> Corrija o que precisar e desmarque o que não for da fatura.</p>
          <ul className="cc-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {review.rows.map((r) => (
              <li key={r.key} style={{ padding: "var(--space-3) var(--space-4)", borderBottom: "1px solid var(--line)", display: "flex", flexDirection: "column", gap: 8 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 40 }}>
                  <input type="checkbox" checked={r.selected} onChange={(e) => patchRow(r.key, { selected: e.target.checked })} />
                  <span>{r.selected ? "Incluir" : "Não incluir"}</span>
                  {r.duplicate && <span className="cc-badge cc-badge--pending">Já lançado</span>}
                  {r.lowConfidence && <span className="cc-badge cc-badge--late">Confira</span>}
                </label>
                <DraftFields d={r} disabled={!r.selected || pending} onChange={(d) => patchRow(r.key, d)} />
              </li>
            ))}
          </ul>
          <p className="cc-muted" style={{ margin: 0 }}>{chosen.length} de {review.rows.length} itens · {formatBRL(chosenTotal)}</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="cc-btn cc-btn--ghost" style={{ minHeight: 40 }} disabled={pending} onClick={() => setReview(null)}>Cancelar</button>
            <button type="button" className="cc-btn cc-btn--primary" style={{ minHeight: 40 }} disabled={pending || chosen.length === 0} onClick={confirmReview}>
              {pending ? "Salvando…" : `Salvar ${chosen.length} ${chosen.length === 1 ? "item" : "itens"}`}
            </button>
          </div>
        </div>
      ) : items.length === 0 ? (
        <p className="cc-muted" style={{ margin: 0 }}>Importe a fatura ou adicione os lançamentos à mão para conferir o total.</p>
      ) : (
        <ul className="cc-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {items.map((it) => (
            <li key={it.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "var(--space-3) var(--space-4)", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
              <span className="cc-muted cc-num" style={{ minWidth: 44 }}>{dm(it.purchaseDate)}</span>
              <span style={{ flex: 1, minWidth: 140 }}>
                {it.description}
                {it.installmentNumber && it.installmentTotal ? <span className="cc-muted"> · {it.installmentNumber} de {it.installmentTotal}</span> : null}
              </span>
              <span className="cc-num">{formatBRL(it.amountCents)}</span>
              {canEdit && (
                <span style={{ display: "flex", gap: 4 }}>
                  <button type="button" className="cc-btn cc-btn--ghost cc-btn--sm" style={{ minHeight: 40 }} disabled={pending} onClick={() => setEditing({ id: it.id, draft: { key: newKey(), purchaseDate: it.purchaseDate, description: it.description, amountCents: it.amountCents, installmentNumber: it.installmentNumber, installmentTotal: it.installmentTotal } })}>Editar</button>
                  <button type="button" className="cc-btn cc-btn--ghost cc-btn--sm" style={{ minHeight: 40 }} disabled={pending} aria-label={`Excluir ${it.description}`} onClick={() => run(() => deleteCardItem({ id: it.id }), () => undefined)}>Excluir</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
