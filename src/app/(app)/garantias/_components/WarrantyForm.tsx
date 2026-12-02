"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { MemberAvatar, type PersonColor } from "@/components/ui/MemberAvatar";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { todayISO } from "@/lib/dates";
import { daysUntilISO, FILE_NOTICE_DAYS } from "@/lib/receipt-retention";
import { addMonths, fullDate, isValidISODate } from "@/lib/warranty/dates";
import type { ExtractedField, ExtractedInvoice } from "@/lib/warranty/extract";
import { MAX_WARRANTY_FILE_BYTES } from "@/lib/warranty/file-type";
import { deleteWarranty, rescanWarranty, saveWarranty, scanWarrantyFile } from "../actions";
import { Modal } from "../../familia/_components/Modal";

export interface WarrantyFormMember {
  id: string;
  displayName: string;
  color: PersonColor;
}

export interface WarrantyFormInitial {
  id: string;
  product: string;
  store: string;
  purchaseDate: string;
  amountCents: number;
  warrantyMonths: number;
  expiresOn: string;
  invoiceNumber: string | null;
  notes: string | null;
  ownerMemberId: string | null;
  /** Nulos quando o arquivo já foi apagado. */
  fileName: string | null;
  fileMime: string | null;
  fileDeleteOn?: string | null;
}

interface Props {
  initial?: WarrantyFormInitial;
  members: WarrantyFormMember[];
  ocrEnabled: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

const QUICK_MONTHS = [3, 6, 12, 24, 36];
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif";
const FILE_ERROR = "Envie um PDF ou uma foto (JPG, PNG ou WebP) de até 10 MB.";

/** HEIC/HEIF (fotos do iPhone) → JPEG no navegador; a OCR não lê HEIC. */
async function normalizeImage(file: File): Promise<File> {
  const isHeic = /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);
  if (!isHeic) return file;
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.9));
  if (!blob) throw new Error("heic");
  return new File([blob], file.name.replace(/\.(heic|heif)$/i, "") + ".jpg", { type: "image/jpeg" });
}

export function WarrantyForm({ initial, members, ocrEnabled, canEdit, canDelete }: Props) {
  const router = useRouter();
  const ids = useId();
  const isEdit = Boolean(initial);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [low, setLow] = useState<ExtractedField[]>([]);
  const [items, setItems] = useState<string[]>([]);
  const [ocrUsed, setOcrUsed] = useState(false);

  const [product, setProduct] = useState(initial?.product ?? "");
  const [store, setStore] = useState(initial?.store ?? "");
  const [purchaseDate, setPurchaseDate] = useState(initial?.purchaseDate ?? "");
  const [amountCents, setAmountCents] = useState<number | null>(initial ? initial.amountCents : null);
  const [months, setMonths] = useState<number | null>(initial?.warrantyMonths ?? 12);
  const [expiresOn, setExpiresOn] = useState(initial?.expiresOn ?? "");
  const [invoiceNumber, setInvoiceNumber] = useState(initial?.invoiceNumber ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [ownerMemberId, setOwnerMemberId] = useState<string | null>(initial?.ownerMemberId ?? null);
  const [moneyKey, setMoneyKey] = useState(0);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, startDelete] = useTransition();

  // Pré-visualização do arquivo escolhido.
  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Vencimento = compra + meses (recalcula a cada mudança de compra ou prazo).
  function recompute(nextDate: string, nextMonths: number | null) {
    if (isValidISODate(nextDate) && nextMonths && nextMonths >= 1) {
      setExpiresOn(addMonths(nextDate, nextMonths));
    }
  }

  function applyScan(data: ExtractedInvoice) {
    if (data.product) setProduct(data.product);
    if (data.store) setStore(data.store);
    if (data.purchaseDate) {
      setPurchaseDate(data.purchaseDate);
      recompute(data.purchaseDate, months);
    }
    if (data.amountCents !== null) {
      setAmountCents(data.amountCents);
      setMoneyKey((k) => k + 1);
    }
    if (data.invoiceNumber) setInvoiceNumber(data.invoiceNumber);
    setItems(data.items);
    setLow(data.lowConfidence);
    setOcrUsed(true);
    setScanNote("Dados lidos da nota. Confira antes de salvar.");
  }

  async function runScan(f: File | null) {
    setScanError(null);
    setScanNote(null);
    setScanning(true);
    try {
      let result;
      if (f) {
        const fd = new FormData();
        fd.set("file", f);
        result = await scanWarrantyFile(fd);
      } else if (initial) {
        result = await rescanWarranty({ id: initial.id });
      } else {
        return;
      }
      if (result.ok) applyScan(result.data);
      else setScanError(result.error);
    } catch {
      setScanError("Não conseguimos ler a nota. Preencha à mão.");
    } finally {
      setScanning(false);
    }
  }

  async function pick(raw: File | undefined | null) {
    if (!raw) return;
    setScanError(null);
    setErrors((e) => ({ ...e, file: "" }));
    let f: File;
    try {
      f = await normalizeImage(raw);
    } catch {
      setErrors((e) => ({ ...e, file: "Não foi possível abrir esta foto. Envie em JPG ou PDF." }));
      return;
    }
    const okType = /^(application\/pdf|image\/(jpeg|png|webp))$/.test(f.type) || /\.(pdf|jpe?g|png|webp)$/i.test(f.name);
    if (!okType || f.size > MAX_WARRANTY_FILE_BYTES || f.size === 0) {
      setErrors((e) => ({ ...e, file: FILE_ERROR }));
      return;
    }
    setFile(f);
    if (ocrEnabled) void runScan(f);
  }

  function submit() {
    setServerError(null);
    const next: Record<string, string> = {};
    if (!isEdit && !file) next.file = "Envie o arquivo da nota fiscal.";
    if (!product.trim()) next.product = "Informe o produto.";
    if (!store.trim()) next.store = "Informe a loja.";
    if (!isValidISODate(purchaseDate)) next.purchaseDate = "Informe a data da compra.";
    if (amountCents === null) next.amountCents = "Informe o valor.";
    if (!months || months < 1) next.months = "Informe o prazo da garantia em meses.";
    if (expiresOn && !isValidISODate(expiresOn)) next.expiresOn = "Data de vencimento inválida.";
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    const fd = new FormData();
    if (initial) fd.set("id", initial.id);
    fd.set("product", product);
    fd.set("store", store);
    fd.set("purchaseDate", purchaseDate);
    fd.set("amountCents", String(amountCents));
    fd.set("warrantyMonths", String(months));
    // Só envia o vencimento se divergir do cálculo; assim o servidor sempre calcula o padrão.
    if (expiresOn && expiresOn !== addMonths(purchaseDate, months!)) fd.set("expiresOn", expiresOn);
    fd.set("invoiceNumber", invoiceNumber);
    fd.set("notes", notes);
    fd.set("ownerMemberId", ownerMemberId ?? "familia");
    if (ocrUsed) fd.set("ocrUsed", "1");
    if (file) fd.set("file", file);

    startSave(async () => {
      const res = await saveWarranty(fd);
      if (!res.ok) {
        setServerError(res.error);
        return;
      }
      router.push("/garantias");
      router.refresh();
    });
  }

  function remove() {
    if (!initial) return;
    startDelete(async () => {
      const res = await deleteWarranty({ id: initial.id });
      if (!res.ok) {
        setConfirmDelete(false);
        setServerError(res.error);
        return;
      }
      router.push("/garantias");
      router.refresh();
    });
  }

  const busy = saving || deleting;
  const disabled = !canEdit || busy;
  const confira = (f: ExtractedField) => (low.includes(f) ? "Confira: leitura com baixa confiança." : undefined);
  const existingUrl = initial?.fileName ? `/garantias/${initial.id}/arquivo` : null;
  const shownUrl = previewUrl ?? existingUrl;
  const shownIsPdf = file ? file.type === "application/pdf" || /\.pdf$/i.test(file.name) : initial?.fileMime === "application/pdf";
  const title = isEdit ? "Editar nota" : "Adicionar nota";

  const fieldErr = (key: string) =>
    errors[key] ? (
      <span className="cc-field__hint cc-field__hint--error" role="alert">
        {errors[key]}
      </span>
    ) : null;

  return (
    <>
      <h1 className="cc-sr-only cc-only-sm">{title}</h1>
      <div className="cc-top cc-hide-sm">
        <div className="cc-top__titles">
          <Link href="/garantias" className="label" style={{ textDecoration: "none" }}>
            ← Garantias
          </Link>
          <h1 className="heading">{title}</h1>
        </div>
      </div>

      {serverError && (
        <div
          role="alert"
          className="cc-field__hint cc-field__hint--error"
          style={{ fontSize: 14, padding: "12px 16px", backgroundColor: "var(--danger-soft)", borderRadius: "var(--radius-md)" }}
        >
          {serverError}
        </div>
      )}
      {!canEdit && (
        <div
          role="status"
          className="cc-field__hint"
          style={{ fontSize: 14, padding: "12px 16px", backgroundColor: "var(--surface-sunken)", borderRadius: "var(--radius-md)" }}
        >
          Só quem lançou a nota ou um administrador pode editá-la.
        </div>
      )}

      <div className="cc-grid2" style={{ alignItems: "start" }}>
        {/* Arquivo */}
        <section className="cc-card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <h2 className="title">Nota fiscal</h2>

          {canEdit && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void pick(e.dataTransfer.files?.[0]);
              }}
              style={{
                border: `2px dashed ${dragging ? "var(--brand)" : "var(--line-strong)"}`,
                borderRadius: "var(--radius-md)",
                padding: "var(--space-5)",
                textAlign: "center",
                display: "flex",
                flexDirection: "column",
                gap: 12,
                alignItems: "center",
                background: dragging ? "var(--brand-soft)" : "transparent",
              }}
            >
              <span className="body cc-muted">
                {isEdit ? (existingUrl ? "Para trocar a nota, envie outro arquivo." : "Para guardar um arquivo de novo, envie-o aqui.") : "Arraste o PDF ou a foto da nota aqui, ou escolha:"}
              </span>
              <div className="cc-filters" style={{ justifyContent: "center" }}>
                <button
                  type="button"
                  className={isEdit ? "cc-btn cc-btn--secondary" : "cc-btn cc-btn--secondary"}
                  disabled={busy || scanning}
                  onClick={() => fileInput.current?.click()}
                >
                  {isEdit ? "Substituir arquivo" : "Escolher arquivo"}
                </button>
                <button
                  type="button"
                  className="cc-btn cc-btn--secondary cc-only-sm"
                  disabled={busy || scanning}
                  onClick={() => cameraInput.current?.click()}
                >
                  Tirar foto
                </button>
              </div>
              <input
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                className="cc-sr-only"
                tabIndex={-1}
                aria-label="Arquivo da nota fiscal"
                onChange={(e) => {
                  void pick(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <input
                ref={cameraInput}
                type="file"
                accept="image/*"
                capture="environment"
                className="cc-sr-only"
                tabIndex={-1}
                aria-label="Tirar foto da nota fiscal"
                onChange={(e) => {
                  void pick(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <span className="caption cc-muted">PDF, JPG, PNG ou WebP, até 10 MB.</span>
            </div>
          )}
          {fieldErr("file")}

          <div role="status" aria-live="polite">
            {scanning && <span className="body">Lendo a nota…</span>}
            {!scanning && scanNote && <span className="body cc-muted">{scanNote}</span>}
          </div>
          {scanError && (
            <span className="cc-field__hint cc-field__hint--error" role="alert">
              {scanError}
            </span>
          )}

          {isEdit && !existingUrl && !file && (
            <span className="body cc-muted" role="status">
              O arquivo desta nota foi apagado depois do fim da garantia. O registro continua aqui.
            </span>
          )}
          {existingUrl && !file && initial?.fileDeleteOn && daysUntilISO(initial.fileDeleteOn, todayISO()) <= FILE_NOTICE_DAYS && (
            <span
              role="status"
              className="cc-field__hint"
              style={{ fontSize: 14, padding: "12px 16px", backgroundColor: "var(--warn-soft, var(--surface-sunken))", borderRadius: "var(--radius-md)" }}
            >
              Este arquivo será apagado em {fullDate(initial.fileDeleteOn)}. Baixe a nota e guarde em outro lugar.
            </span>
          )}

          {shownUrl && (
            <div style={{ border: "1px solid var(--line)", borderRadius: "var(--radius-md)", overflow: "hidden", background: "var(--surface-sunken)" }}>
              {shownIsPdf ? (
                <iframe title="Pré-visualização da nota fiscal" src={shownUrl} style={{ width: "100%", height: 420, border: 0 }} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={shownUrl} alt="Pré-visualização da nota fiscal" style={{ width: "100%", maxHeight: 520, objectFit: "contain", display: "block" }} />
              )}
            </div>
          )}

          <div className="cc-filters">
            {ocrEnabled && canEdit && (file || (isEdit && existingUrl)) && (
              <button
                type="button"
                className="cc-btn cc-btn--secondary cc-btn--sm"
                disabled={busy || scanning}
                onClick={() => void runScan(file)}
              >
                Reler com OCR
              </button>
            )}
            {isEdit && existingUrl && (
              <a
                className="cc-btn cc-btn--ghost cc-btn--sm"
                style={{ textDecoration: "none" }}
                href={`${existingUrl}?baixar=1`}
              >
                Baixar nota
              </a>
            )}
          </div>
          {!ocrEnabled && !isEdit && (
            <span className="caption cc-muted">A leitura automática não está configurada. Preencha os dados à mão.</span>
          )}
        </section>

        {/* Dados */}
        <form
          className="cc-card"
          style={{ display: "flex", flexDirection: "column", gap: 20 }}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <h2 className="title">Dados da compra</h2>

          {items.length > 1 && canEdit && (
            <div className="cc-field cc-field--full">
              <span className="cc-field__label">Produtos encontrados na nota</span>
              <div className="cc-filters" role="group" aria-label="Produtos encontrados na nota">
                {items.map((it) => (
                  <button
                    key={it}
                    type="button"
                    className="cc-chip"
                    aria-pressed={product === it}
                    style={{ minHeight: 40 }}
                    onClick={() => setProduct(it)}
                  >
                    {it}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="cc-form">
            <label className="cc-field cc-field--full" htmlFor={`${ids}-product`}>
              <span className="cc-field__label">Produto</span>
              <span className={`cc-input${errors.product ? " cc-input--error" : ""}`}>
                <input id={`${ids}-product`} className="cc-input__text" value={product} maxLength={160} disabled={disabled}
                  onChange={(e) => setProduct(e.target.value)} placeholder="Ex.: Geladeira Frost Free 400 L" />
              </span>
              {fieldErr("product") ?? (confira("product") && <span className="cc-field__hint">{confira("product")}</span>)}
            </label>

            <label className="cc-field cc-field--full" htmlFor={`${ids}-store`}>
              <span className="cc-field__label">Loja</span>
              <span className={`cc-input${errors.store ? " cc-input--error" : ""}`}>
                <input id={`${ids}-store`} className="cc-input__text" value={store} maxLength={160} disabled={disabled}
                  onChange={(e) => setStore(e.target.value)} />
              </span>
              {fieldErr("store") ?? (confira("store") && <span className="cc-field__hint">{confira("store")}</span>)}
            </label>

            <label className="cc-field" htmlFor={`${ids}-date`}>
              <span className="cc-field__label">Data da compra</span>
              <span className={`cc-input${errors.purchaseDate ? " cc-input--error" : ""}`}>
                <input id={`${ids}-date`} className="cc-input__text" type="date" value={purchaseDate} disabled={disabled}
                  onChange={(e) => {
                    setPurchaseDate(e.target.value);
                    recompute(e.target.value, months);
                  }} />
              </span>
              {fieldErr("purchaseDate") ?? (confira("purchaseDate") && <span className="cc-field__hint">{confira("purchaseDate")}</span>)}
            </label>

            <MoneyInput
              key={moneyKey}
              label="Valor"
              value={amountCents}
              onChange={setAmountCents}
              disabled={disabled}
              error={errors.amountCents}
              hint={confira("amountCents")}
            />

            <label className="cc-field" htmlFor={`${ids}-months`}>
              <span className="cc-field__label">Garantia (meses)</span>
              <span className={`cc-input${errors.months ? " cc-input--error" : ""}`}>
                <input id={`${ids}-months`} className="cc-input__text" inputMode="numeric" value={months ?? ""} disabled={disabled}
                  onChange={(e) => {
                    const n = e.target.value === "" ? null : Math.max(0, Math.min(240, Number(e.target.value.replace(/\D/g, "")) || 0));
                    setMonths(n);
                    recompute(purchaseDate, n);
                  }} />
              </span>
              {fieldErr("months")}
            </label>

            <label className="cc-field" htmlFor={`${ids}-exp`}>
              <span className="cc-field__label">Vence em</span>
              <span className={`cc-input${errors.expiresOn ? " cc-input--error" : ""}`}>
                <input id={`${ids}-exp`} className="cc-input__text" type="date" value={expiresOn} disabled={disabled}
                  onChange={(e) => setExpiresOn(e.target.value)} />
              </span>
              {fieldErr("expiresOn") ?? <span className="cc-field__hint">Calculado: compra + meses de garantia.</span>}
            </label>
          </div>

          <div className="cc-filters" role="group" aria-label="Prazos usuais de garantia">
            {QUICK_MONTHS.map((m) => (
              <button
                key={m}
                type="button"
                className="cc-chip"
                aria-pressed={months === m}
                disabled={disabled}
                style={{ minHeight: 40 }}
                onClick={() => {
                  setMonths(m);
                  recompute(purchaseDate, m);
                }}
              >
                {m} meses
              </button>
            ))}
          </div>

          <label className="cc-field cc-field--full" htmlFor={`${ids}-nf`}>
            <span className="cc-field__label">Número ou chave da NF (opcional)</span>
            <span className="cc-input">
              <input id={`${ids}-nf`} className="cc-input__text cc-num" value={invoiceNumber} maxLength={60} disabled={disabled}
                onChange={(e) => setInvoiceNumber(e.target.value)} />
            </span>
            {confira("invoiceNumber") && <span className="cc-field__hint">{confira("invoiceNumber")}</span>}
          </label>

          <div className="cc-field cc-field--full">
            <span className="cc-field__label">De quem é o produto</span>
            <div className="cc-filters" role="group" aria-label="Dono do produto">
              {members.map((m) => (
                <button key={m.id} type="button" className="cc-chip" aria-pressed={ownerMemberId === m.id}
                  disabled={disabled} style={{ minHeight: 40 }} onClick={() => setOwnerMemberId(m.id)}>
                  <MemberAvatar name={m.displayName} color={m.color} />
                  {m.displayName}
                </button>
              ))}
              <button type="button" className="cc-chip" aria-pressed={ownerMemberId === null}
                disabled={disabled} style={{ minHeight: 40 }} onClick={() => setOwnerMemberId(null)}>
                <MemberAvatar name="Família" color="family" />
                Família
              </button>
            </div>
          </div>

          <label className="cc-field cc-field--full" htmlFor={`${ids}-notes`}>
            <span className="cc-field__label">Observações (opcional)</span>
            <span className="cc-input">
              <input id={`${ids}-notes`} className="cc-input__text" value={notes} maxLength={1000} disabled={disabled}
                onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: garantia estendida de 12 meses" />
            </span>
          </label>

          <div className="cc-formfoot cc-actions--wide">
            {isEdit && canDelete && (
              <button type="button" className="cc-btn cc-btn--danger" style={{ marginRight: "auto", minHeight: 40 }}
                disabled={busy} onClick={() => setConfirmDelete(true)}>
                Excluir nota
              </button>
            )}
            <Link className="cc-btn cc-btn--secondary" href="/garantias"
              style={{ textDecoration: "none", minHeight: 40, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              Cancelar
            </Link>
            <button type="submit" className="cc-btn cc-btn--primary" style={{ minHeight: 40 }} disabled={disabled || scanning}>
              {saving ? "Salvando…" : "Salvar nota"}
            </button>
          </div>
        </form>
      </div>

      <Modal isOpen={confirmDelete} onClose={() => !deleting && setConfirmDelete(false)} title="Excluir nota">
        <p className="body cc-muted" style={{ margin: 0 }}>
          Tem certeza que deseja excluir esta nota? O arquivo também será apagado e não dá para desfazer.
        </p>
        <div className="cc-formfoot" style={{ marginTop: "var(--space-4)" }}>
          <button type="button" className="cc-btn cc-btn--secondary" disabled={deleting} onClick={() => setConfirmDelete(false)}>
            Cancelar
          </button>
          <button type="button" className="cc-btn cc-btn--danger" disabled={deleting} onClick={remove}>
            {deleting ? "Excluindo…" : "Confirmar exclusão"}
          </button>
        </div>
      </Modal>
    </>
  );
}
