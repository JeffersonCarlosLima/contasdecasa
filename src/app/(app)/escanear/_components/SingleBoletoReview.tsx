"use client";

import { useId, useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { confirmScannedExpensesAction } from "@/app/(app)/escanear/actions";
import {
  filterAvailablePaymentMethods,
  suggestCardDueDateAndMonth,
} from "@/app/(app)/despesas/_form/helpers";
import { CategoryChip } from "@/components/ui/CategoryChip";
import { MemberAvatar } from "@/components/ui/MemberAvatar";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { cx } from "@/components/ui/cx";
import {
  buildOwnerHint,
  getBoletoInstallmentCaption,
  toConfirmScannedExpenseInput,
  validateBoletoDraft,
  type BoletoDraftItem,
  type BoletoReviewSharedProps,
} from "./boleto-helpers";

export interface SingleBoletoReviewProps extends BoletoReviewSharedProps {
  initialDraft: BoletoDraftItem;
}

export function SingleBoletoReview({
  initialDraft,
  currentMember,
  defaultSplitRule,
  categories,
  paymentMethods,
  members,
  closedMonths,
  onChangeDocument,
  onCancel,
  onSuccess,
}: SingleBoletoReviewProps) {
  const descId = useId();
  const dateId = useId();
  const notesId = useId();

  const [draft, setDraft] = useState<BoletoDraftItem>(initialDraft);
  const [dueDateManuallyEdited, setDueDateManuallyEdited] = useState(
    Boolean(initialDraft.dueDate)
  );
  const [referenceMonthManuallyEdited, setReferenceMonthManuallyEdited] = useState(
    Boolean(initialDraft.dueDate)
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, startTransition] = useTransition();

  const closedMonthSet = new Set(closedMonths);
  const availablePaymentMethods = filterAvailablePaymentMethods(paymentMethods);
  const installmentCaption = getBoletoInstallmentCaption(draft);

  const hasPayeeWarning =
    draft.warnings.some(
      (w) =>
        (w.field === "payee" && w.code === "BAIXA_CONFIANCA") ||
        w.code === "BENEFICIARIO_AUSENTE"
    ) || !draft.description;
  const hasAmountWarning = draft.warnings.some(
    (w) =>
      (w.field === "amountCents" && w.code === "BAIXA_CONFIANCA") ||
      w.code === "VALOR_ZERO" ||
      w.code === "VALOR_DIVERGENTE"
  );
  const hasDueDateWarning = draft.warnings.some(
    (w) =>
      (w.field === "dueDate" && w.code === "BAIXA_CONFIANCA") ||
      w.code === "VENCIMENTO_AUSENTE" ||
      w.code === "VENCIMENTO_DIVERGENTE"
  );
  const hasLowConfidenceOrMissing =
    draft.hasLowConfidence ||
    draft.warnings.some(
      (w) =>
        w.code === "VALOR_ZERO" ||
        w.code === "VENCIMENTO_AUSENTE" ||
        w.code === "BENEFICIARIO_AUSENTE" ||
        w.code === "DV_INVALIDO"
    ) ||
    draft.amountCents === null ||
    !draft.dueDate ||
    !draft.description;

  const handlePaymentMethodChange = (newId: string | null) => {
    setDraft((prev) => {
      const selectedPm = paymentMethods.find((pm) => pm.id === newId);
      const suggestion = suggestCardDueDateAndMonth({
        selectedPaymentMethod: selectedPm,
        isEdit: false,
        dueDateManuallyEdited,
      });

      return {
        ...prev,
        paymentMethodId: newId,
        ...(suggestion?.dueDate && !dueDateManuallyEdited
          ? { dueDate: suggestion.dueDate }
          : {}),
        ...(suggestion && !referenceMonthManuallyEdited
          ? { referenceMonth: suggestion.referenceMonth }
          : {}),
      };
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);

    const nextErrors = validateBoletoDraft(draft, closedMonthSet);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    startTransition(async () => {
      try {
        const payload = toConfirmScannedExpenseInput(draft, currentMember.id);
        const result = await confirmScannedExpensesAction([payload]);
        if (!result.ok) {
          setServerError(result.error);
          return;
        }

        onSuccess({
          month: result.month,
          kind: "boleto",
          count: result.count,
          hasDuplicateWarning: result.duplicateWarnings.length > 0,
        });
      } catch (err) {
        setServerError(
          err instanceof Error
            ? err.message
            : "Ocorreu um erro ao lançar a despesa."
        );
      }
    });
  };

  return (
    <form
      className="cc-card"
      style={{ display: "flex", flexDirection: "column", gap: 20 }}
      onSubmit={handleSubmit}
    >
      <div className="cc-card__head" style={{ marginBottom: 0 }}>
        <h2 className="title">Conferir boleto</h2>
        <button
          type="button"
          className="cc-btn cc-btn--secondary cc-btn--sm"
          style={{ minHeight: 40 }}
          disabled={isSubmitting}
          onClick={onChangeDocument}
        >
          Trocar documento
        </button>
      </div>

      {/* Avisos de OCR / divergência / duplicidade */}
      {(draft.hasPartialFailure ||
        draft.hasDivergence ||
        hasLowConfidenceOrMissing ||
        draft.duplicateWarning) && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
          {draft.hasPartialFailure && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "var(--space-2)",
                padding: "var(--space-3) var(--space-4)",
                backgroundColor: "var(--pending-soft)",
                color: "var(--pending)",
                borderRadius: "var(--radius-md)",
                font: "500 14px/20px var(--font-sans)",
              }}
            >
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>
                Algumas páginas do documento não puderam ser lidas. Confira os campos preenchidos.
              </span>
            </div>
          )}

          {draft.hasDivergence && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "var(--space-2)",
                padding: "var(--space-3) var(--space-4)",
                backgroundColor: "var(--pending-soft)",
                color: "var(--pending)",
                borderRadius: "var(--radius-md)",
                font: "500 14px/20px var(--font-sans)",
              }}
            >
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>
                O valor ou vencimento da linha digitável difere do texto lido. Usamos os dados da linha; confira antes de salvar.
              </span>
            </div>
          )}

          {hasLowConfidenceOrMissing && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "var(--space-2)",
                padding: "var(--space-3) var(--space-4)",
                backgroundColor: "var(--pending-soft)",
                color: "var(--pending)",
                borderRadius: "var(--radius-md)",
                font: "500 14px/20px var(--font-sans)",
              }}
            >
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>Confira os campos marcados antes de lançar.</span>
            </div>
          )}

          {draft.duplicateWarning && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "var(--space-2)",
                padding: "var(--space-3) var(--space-4)",
                backgroundColor: "var(--pending-soft)",
                color: "var(--pending)",
                borderRadius: "var(--radius-md)",
                font: "500 14px/20px var(--font-sans)",
              }}
            >
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>
                {draft.duplicateWarning} Confira antes de lançar para não duplicar.
              </span>
            </div>
          )}
        </div>
      )}

      {(serverError || errors.closedMonth) && (
        <div
          role="alert"
          style={{
            padding: "var(--space-3) var(--space-4)",
            backgroundColor: "var(--danger-soft)",
            border: "1px solid var(--danger)",
            borderRadius: "var(--radius-md)",
            color: "var(--danger)",
            font: "500 14px/20px var(--font-sans)",
          }}
        >
          {serverError ?? errors.closedMonth}
        </div>
      )}

      <div className="cc-form">
        <label className="cc-field cc-field--full" htmlFor={descId}>
          <span className="cc-field__label">Descrição</span>
          <span className={cx("cc-input", errors.description && "cc-input--error")}>
            <input
              id={descId}
              className="cc-input__text"
              value={draft.description}
              disabled={isSubmitting}
              onChange={(e) => {
                const value = e.target.value;
                setDraft((prev) => ({ ...prev, description: value }));
                if (errors.description) {
                  setErrors((prev) => ({ ...prev, description: undefined }));
                }
              }}
              placeholder="Ex.: Conta de luz"
            />
          </span>
          {errors.description ? (
            <span className="cc-field__hint cc-field__hint--error" role="alert">
              {errors.description}
            </span>
          ) : (
            hasPayeeWarning && (
              <span className="cc-field__hint">Confira este dado no boleto.</span>
            )
          )}
        </label>

        <MoneyInput
          label="Valor"
          value={draft.amountCents}
          disabled={isSubmitting}
          hint={
            hasAmountWarning
              ? "Valor de cada parcela. Confira este dado no boleto."
              : "Valor de cada parcela."
          }
          error={errors.amount}
          onChange={(cents) => {
            setDraft((prev) => ({ ...prev, amountCents: cents }));
            if (errors.amount) {
              setErrors((prev) => ({ ...prev, amount: undefined }));
            }
          }}
        />

        <label className="cc-field" htmlFor={dateId}>
          <span className="cc-field__label">Vencimento</span>
          <span className={cx("cc-input", errors.dueDate && "cc-input--error")}>
            <input
              id={dateId}
              className="cc-input__text"
              type="date"
              value={draft.dueDate}
              disabled={isSubmitting}
              onChange={(e) => {
                const value = e.target.value;
                setDueDateManuallyEdited(true);
                if (value) {
                  setReferenceMonthManuallyEdited(true);
                }
                setDraft((prev) => ({
                  ...prev,
                  dueDate: value,
                  referenceMonth: value ? value.slice(0, 7) : prev.referenceMonth,
                }));
                if (errors.dueDate || errors.closedMonth) {
                  setErrors((prev) => ({
                    ...prev,
                    dueDate: undefined,
                    closedMonth: undefined,
                  }));
                }
              }}
            />
          </span>
          {errors.dueDate ? (
            <span className="cc-field__hint cc-field__hint--error" role="alert">
              {errors.dueDate}
            </span>
          ) : (
            hasDueDateWarning && (
              <span className="cc-field__hint">Confira este dado no boleto.</span>
            )
          )}
        </label>
      </div>

      <fieldset
        style={{
          border: 0,
          padding: 0,
          margin: 0,
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <legend className="cc-field__label" style={{ marginBottom: 8 }}>
          Tipo de despesa
        </legend>
        <div className="cc-filters" role="radiogroup" aria-label="Tipo de despesa">
          {categories.map((cat) => (
            <CategoryChip
              key={cat.id}
              color={cat.color}
              pressed={draft.categoryId === cat.id}
              disabled={isSubmitting}
              style={{ minHeight: "40px" }}
              onClick={() => {
                setDraft((prev) => ({ ...prev, categoryId: cat.id }));
                if (errors.categoryId) {
                  setErrors((prev) => ({ ...prev, categoryId: undefined }));
                }
              }}
            >
              {cat.name}
            </CategoryChip>
          ))}
          <Link
            className="cc-chip"
            href="/tipos"
            style={{
              textDecoration: "none",
              color: "var(--brand-ink)",
              minHeight: "40px",
              display: "inline-flex",
              alignItems: "center",
            }}
          >
            + Novo tipo
          </Link>
        </div>
        {errors.categoryId && (
          <span className="cc-field__hint cc-field__hint--error" role="alert">
            {errors.categoryId}
          </span>
        )}
      </fieldset>

      <div className="cc-form">
        <div className="cc-field cc-field--full">
          <span className="cc-field__label">De quem é a despesa</span>
          <div className="cc-filters" role="group" aria-label="Dono da despesa">
            {members.map((m) => {
              const isSelected = draft.ownerMemberId === m.id;
              const isYou = m.id === currentMember.id;
              const isMemberRestricted = currentMember.role === "membro" && !isYou;

              return (
                <button
                  key={m.id}
                  type="button"
                  className="cc-chip"
                  aria-pressed={isSelected}
                  disabled={isSubmitting || isMemberRestricted}
                  title={
                    isMemberRestricted
                      ? "Disponível para administrador ou dono"
                      : undefined
                  }
                  style={{ minHeight: "40px" }}
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, ownerMemberId: m.id }))
                  }
                >
                  <MemberAvatar name={m.displayName} color={m.color} />
                  {m.displayName}
                  {isYou ? " (você)" : ""}
                </button>
              );
            })}

            <button
              type="button"
              className="cc-chip"
              aria-pressed={draft.ownerMemberId === null}
              disabled={isSubmitting}
              style={{ minHeight: "40px" }}
              onClick={() =>
                setDraft((prev) => ({ ...prev, ownerMemberId: null }))
              }
            >
              <MemberAvatar name="Família" color="family" />
              Família (dividir)
            </button>
          </div>
          <span className="cc-field__hint">
            {buildOwnerHint({
              ownerMemberId: draft.ownerMemberId,
              members,
              defaultSplitRule,
              currentMemberName: currentMember.displayName,
            })}
          </span>
        </div>

        <label className="cc-field">
          <span className="cc-field__label">Forma de pagamento</span>
          <select
            className="cc-select focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
            style={{ height: 44 }}
            disabled={isSubmitting}
            value={draft.paymentMethodId ?? ""}
            onChange={(e) => handlePaymentMethodChange(e.target.value || null)}
          >
            <option value="">Boleto / Pix</option>
            {availablePaymentMethods.map((pm) => (
              <option key={pm.id} value={pm.id}>
                {pm.name}
              </option>
            ))}
          </select>
        </label>

        <div className="cc-field">
          <span className="cc-field__label">Status</span>
          <SegmentedControl
            options={[
              { value: "pendente", label: "Pendente" },
              { value: "pago", label: "Pago" },
            ]}
            value={draft.isPaid ? "pago" : "pendente"}
            disabled={isSubmitting}
            onChange={(val) => {
              const paid = val === "pago";
              setDraft((prev) => ({
                ...prev,
                isPaid: paid,
                paidByMemberId: paid
                  ? prev.paidByMemberId ?? currentMember.id
                  : null,
              }));
            }}
            label="Status"
          />
        </div>

        <label className="cc-field">
          <span className="cc-field__label">Quem pagou (quando pago)</span>
          <select
            className="cc-select focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
            style={{ height: 44 }}
            disabled={isSubmitting || !draft.isPaid}
            value={draft.paidByMemberId ?? ""}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                paidByMemberId: e.target.value || null,
              }))
            }
          >
            <option value="" disabled={draft.isPaid}>
              {draft.isPaid ? "Selecione quem pagou" : "Disponível quando pago"}
            </option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
                {m.id === currentMember.id ? " (você)" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div
        className="cc-card"
        style={{
          background: "var(--surface-sunken)",
          border: 0,
          boxShadow: "none",
          padding: 16,
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <label className="cc-check" style={{ minHeight: "40px" }}>
          <input
            type="checkbox"
            checked={draft.isInstallment}
            disabled={isSubmitting}
            onChange={(e) => {
              const checked = e.target.checked;
              setDraft((prev) => ({
                ...prev,
                isInstallment: checked,
                isRecurring: checked ? false : prev.isRecurring,
              }));
            }}
          />
          Compra parcelada
        </label>

        {draft.isInstallment && (
          <>
            <div className="cc-form">
              <label className="cc-field">
                <span className="cc-field__label">Parcela atual</span>
                <span
                  className={cx(
                    "cc-input",
                    errors.installmentCurrent && "cc-input--error"
                  )}
                >
                  <input
                    className="cc-input__text"
                    inputMode="numeric"
                    value={draft.installmentCurrent}
                    disabled={isSubmitting}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      setDraft((prev) => ({
                        ...prev,
                        installmentCurrent: isNaN(val) ? "" : Math.max(1, val),
                      }));
                      if (errors.installmentCurrent) {
                        setErrors((prev) => ({
                          ...prev,
                          installmentCurrent: undefined,
                        }));
                      }
                    }}
                  />
                </span>
                {errors.installmentCurrent && (
                  <span className="cc-field__hint cc-field__hint--error" role="alert">
                    {errors.installmentCurrent}
                  </span>
                )}
              </label>

              <label className="cc-field">
                <span className="cc-field__label">Total de parcelas</span>
                <span
                  className={cx(
                    "cc-input",
                    errors.installmentTotal && "cc-input--error"
                  )}
                >
                  <input
                    className="cc-input__text"
                    inputMode="numeric"
                    value={draft.installmentTotal}
                    disabled={isSubmitting}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      setDraft((prev) => ({
                        ...prev,
                        installmentTotal: isNaN(val) ? "" : Math.max(1, val),
                      }));
                      if (errors.installmentTotal) {
                        setErrors((prev) => ({
                          ...prev,
                          installmentTotal: undefined,
                        }));
                      }
                    }}
                  />
                </span>
                {errors.installmentTotal && (
                  <span className="cc-field__hint cc-field__hint--error" role="alert">
                    {errors.installmentTotal}
                  </span>
                )}
              </label>
            </div>

            {installmentCaption && (
              <span className="caption cc-muted">{installmentCaption}</span>
            )}
          </>
        )}

        <label className="cc-check" style={{ minHeight: "40px" }}>
          <input
            type="checkbox"
            checked={draft.isRecurring}
            disabled={isSubmitting}
            onChange={(e) => {
              const checked = e.target.checked;
              setDraft((prev) => ({
                ...prev,
                isRecurring: checked,
                isInstallment: checked ? false : prev.isInstallment,
              }));
            }}
          />
          Repetir todo mês (despesa recorrente)
        </label>
      </div>

      <label className="cc-field cc-field--full" htmlFor={notesId}>
        <span className="cc-field__label">Observação (opcional)</span>
        <span className="cc-input">
          <input
            id={notesId}
            className="cc-input__text"
            value={draft.notes}
            disabled={isSubmitting}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, notes: e.target.value }))
            }
            placeholder="Ex.: inclui seguro"
            maxLength={500}
          />
        </span>
      </label>

      <div className="cc-formfoot cc-actions--wide">
        <button
          type="button"
          className="cc-btn cc-btn--secondary"
          disabled={isSubmitting}
          onClick={onCancel}
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="cc-btn cc-btn--primary"
          disabled={isSubmitting}
        >
          {isSubmitting ? "Lançando…" : "Lançar despesa"}
        </button>
      </div>
    </form>
  );
}
