"use client";

import { useId, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { AlertCircle, AlertTriangle } from "lucide-react";
import {
  confirmScannedExpenseAction,
  type DuplicateExpenseWarning,
  type ScanSuggestion,
} from "@/app/(app)/escanear/actions";
import { CategoryChip } from "@/components/ui/CategoryChip";
import { MemberAvatar } from "@/components/ui/MemberAvatar";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { cx } from "@/components/ui/cx";
import { todayISO } from "@/lib/dates";
import type { ComprovanteScan } from "@/lib/ocr/types";
import {
  buildReceiptCreateInitialValues,
  filterAvailablePaymentMethods,
  formatFamilyHint,
  formatInstallmentCaption,
  getReceiptCreateClosedMonthAlert,
  normalizeReceiptMembers,
  suggestCardDueDateAndMonth,
  validateReceiptCreateForm,
  type CategoryOption,
  type ReceiptReviewMemberInput,
  type ReceiptReviewSuccessResult,
} from "./receipt-helpers";

export interface ReceiptCreateFormProps {
  scan: ComprovanteScan;
  suggestion: ScanSuggestion;
  duplicateExpense: DuplicateExpenseWarning | null;
  currentMember: {
    id: string;
    displayName: string;
    role: "dono" | "admin" | "membro";
  };
  defaultSplitRule: string;
  categories: CategoryOption[];
  paymentMethods: Array<{
    id: string;
    name: string;
    type: string;
    archived: boolean;
    closingDay: number | null;
    dueDay: number | null;
  }>;
  members: ReceiptReviewMemberInput[];
  closedMonths: string[];
  hasMatches: boolean;
  onBackToMatches: () => void;
  onCancel: () => void;
  onSuccess: (result: ReceiptReviewSuccessResult) => void;
}

export function ReceiptCreateForm({
  scan,
  suggestion,
  duplicateExpense,
  currentMember,
  defaultSplitRule,
  categories,
  paymentMethods,
  members: rawMembers,
  closedMonths,
  hasMatches,
  onBackToMatches,
  onCancel,
  onSuccess,
}: ReceiptCreateFormProps) {
  const descId = useId();
  const dueDateId = useId();
  const paidOnId = useId();
  const notesId = useId();

  const members = useMemo(
    () => normalizeReceiptMembers(rawMembers),
    [rawMembers]
  );

  const initialValues = useMemo(
    () =>
      buildReceiptCreateInitialValues({
        scan,
        suggestion,
        categories,
        currentMemberId: currentMember.id,
      }),
    [scan, suggestion, categories, currentMember.id]
  );

  const [description, setDescription] = useState(initialValues.description);
  const [amountCents, setAmountCents] = useState<number | null>(
    initialValues.amountCents
  );
  const [dueDate, setDueDate] = useState(initialValues.dueDate);
  const [paidOn, setPaidOn] = useState(initialValues.paidOn);
  const [referenceMonth, setReferenceMonth] = useState(
    initialValues.referenceMonth
  );
  const [dueDateManuallyEdited, setDueDateManuallyEdited] = useState(false);
  const [referenceMonthManuallyEdited, setReferenceMonthManuallyEdited] =
    useState(false);
  const [categoryId, setCategoryId] = useState(initialValues.categoryId);
  const [ownerMemberId, setOwnerMemberId] = useState<string | null>(
    initialValues.ownerMemberId
  );
  const [paymentMethodId, setPaymentMethodId] = useState<string | null>(
    initialValues.paymentMethodId
  );
  const [isPaid, setIsPaid] = useState(initialValues.isPaid);
  const [paidByMemberId, setPaidByMemberId] = useState<string | null>(
    initialValues.paidByMemberId
  );

  const [isInstallment, setIsInstallment] = useState(false);
  const [installmentCurrent, setInstallmentCurrent] = useState<number | "">(1);
  const [installmentTotal, setInstallmentTotal] = useState<number | "">(2);
  const [isRecurring, setIsRecurring] = useState(false);
  const [notes, setNotes] = useState(initialValues.notes);

  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, startTransition] = useTransition();

  const splitMembers = useMemo(
    () => members.filter((m) => m.participatesInSplit && m.status === "ativo"),
    [members]
  );

  const familyHint = useMemo(
    () =>
      formatFamilyHint({
        splitMembers,
        defaultSplitRule,
        currentUserName: currentMember.displayName,
      }),
    [splitMembers, defaultSplitRule, currentMember.displayName]
  );

  const installmentCaption = useMemo(() => {
    if (!isInstallment) return "";
    const curr =
      typeof installmentCurrent === "number" ? installmentCurrent : 0;
    const tot = typeof installmentTotal === "number" ? installmentTotal : 0;
    return formatInstallmentCaption({
      dueDate: dueDate || initialValues.dueDate,
      current: curr,
      total: tot,
      amountCents,
    });
  }, [
    isInstallment,
    installmentCurrent,
    installmentTotal,
    dueDate,
    initialValues.dueDate,
    amountCents,
  ]);

  const availablePaymentMethods = useMemo(
    () => filterAvailablePaymentMethods(paymentMethods, null),
    [paymentMethods]
  );

  const targetMonth = referenceMonth || dueDate.slice(0, 7);
  const closedAlertMessage = useMemo(
    () =>
      getReceiptCreateClosedMonthAlert({
        isPaid,
        paidOn,
        targetMonth,
        closedMonths,
      }),
    [isPaid, paidOn, targetMonth, closedMonths]
  );

  const handlePaymentMethodChange = (newPaymentMethodId: string | null) => {
    setPaymentMethodId(newPaymentMethodId);

    if (newPaymentMethodId) {
      const selectedPm = paymentMethods.find(
        (pm) => pm.id === newPaymentMethodId
      );
      const cardSuggestion = suggestCardDueDateAndMonth({
        selectedPaymentMethod: selectedPm,
        isEdit: false,
        dueDateManuallyEdited,
      });

      if (cardSuggestion) {
        if (cardSuggestion.dueDate && !dueDateManuallyEdited) {
          setDueDate(cardSuggestion.dueDate);
          setErrors((prev) => ({ ...prev, dueDate: undefined }));
        }
        if (!referenceMonthManuallyEdited) {
          setReferenceMonth(cardSuggestion.referenceMonth);
        }
      }
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setServerError(null);

    const nextErrors = validateReceiptCreateForm({
      description,
      amountCents,
      dueDate,
      referenceMonth,
      categoryId,
      isPaid,
      paidOn,
      isInstallment,
      installmentCurrent,
      installmentTotal,
      closedMonths,
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const month = targetMonth || todayISO().slice(0, 7);

    startTransition(async () => {
      try {
        const result = await confirmScannedExpenseAction({
          month,
          description: description.trim(),
          amountCents: amountCents!,
          categoryId,
          ownerMemberId,
          paymentMethodId: paymentMethodId || null,
          dueDate,
          paid: isPaid,
          paidByMemberId: isPaid ? paidByMemberId || currentMember.id : null,
          paidOn: isPaid ? paidOn : null,
          installment: isInstallment
            ? {
                current: Number(installmentCurrent),
                total: Number(installmentTotal),
              }
            : null,
          recurring: isRecurring,
          notes: notes.trim() || null,
          sourceKind: "comprovante",
          transactionId: scan.transactionId ?? null,
        });

        if (!result.ok) {
          setServerError(result.error);
          return;
        }

        onSuccess({
          month,
          kind: "receipt-created",
          duplicateWarning: result.duplicateWarning,
        });
      } catch (err) {
        setServerError(
          err instanceof Error
            ? err.message
            : "Ocorreu um erro ao salvar a despesa."
        );
      }
    });
  };

  return (
    <form
      className="cc-card"
      style={{ display: "flex", flexDirection: "column", gap: 20 }}
      onSubmit={handleSubmit}
      noValidate
    >
      <div className="cc-card__head" style={{ marginBottom: 0, flexWrap: "wrap" }}>
        <h2 className="title">Criar despesa já paga</h2>
        <button
          type="button"
          className="cc-btn cc-btn--secondary cc-btn--sm"
          style={{ minHeight: 40 }}
          onClick={onBackToMatches}
          disabled={isSubmitting}
        >
          {hasMatches ? "Voltar às sugestões" : "Voltar"}
        </button>
      </div>

      {duplicateExpense && (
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
          <span>
            Já existe uma despesa parecida neste mês. Confira antes de lançar para não duplicar.
          </span>
        </div>
      )}

      {closedAlertMessage && (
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
          <span>{closedAlertMessage}</span>
        </div>
      )}

      {serverError && (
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
          <span>{serverError}</span>
        </div>
      )}

      <div className="cc-form">
        <label className="cc-field cc-field--full" htmlFor={descId}>
          <span className="cc-field__label">Descrição</span>
          <span className={cx("cc-input", errors.description && "cc-input--error")}>
            <input
              id={descId}
              className="cc-input__text"
              value={description}
              disabled={isSubmitting}
              aria-invalid={Boolean(errors.description)}
              onChange={(e) => {
                setDescription(e.target.value);
                if (errors.description) {
                  setErrors((prev) => ({ ...prev, description: undefined }));
                }
              }}
              placeholder="Ex.: Companhia de Água"
            />
          </span>
          {errors.description && (
            <span className="cc-field__hint cc-field__hint--error" role="alert">
              {errors.description}
            </span>
          )}
        </label>

        <MoneyInput
          label="Valor"
          value={amountCents}
          disabled={isSubmitting}
          hint="Valor de cada parcela."
          error={errors.amount}
          onChange={(cents) => {
            setAmountCents(cents);
            if (errors.amount) {
              setErrors((prev) => ({ ...prev, amount: undefined }));
            }
          }}
        />

        <label className="cc-field" htmlFor={dueDateId}>
          <span className="cc-field__label">Vencimento</span>
          <span className={cx("cc-input", errors.dueDate && "cc-input--error")}>
            <input
              id={dueDateId}
              className="cc-input__text"
              type="date"
              value={dueDate}
              disabled={isSubmitting}
              aria-invalid={Boolean(errors.dueDate)}
              onChange={(e) => {
                setDueDate(e.target.value);
                setDueDateManuallyEdited(true);
                if (e.target.value) {
                  setReferenceMonth(e.target.value.slice(0, 7));
                  setReferenceMonthManuallyEdited(true);
                }
                if (errors.dueDate) {
                  setErrors((prev) => ({ ...prev, dueDate: undefined }));
                }
              }}
            />
          </span>
          {errors.dueDate && (
            <span className="cc-field__hint cc-field__hint--error" role="alert">
              {errors.dueDate}
            </span>
          )}
        </label>

        <label className="cc-field" htmlFor={paidOnId}>
          <span className="cc-field__label">Data do pagamento</span>
          <span className={cx("cc-input", errors.paidOn && "cc-input--error")}>
            <input
              id={paidOnId}
              className="cc-input__text"
              type="date"
              value={paidOn}
              max={todayISO()}
              disabled={!isPaid || isSubmitting}
              aria-invalid={Boolean(errors.paidOn)}
              onChange={(e) => {
                setPaidOn(e.target.value);
                if (errors.paidOn) {
                  setErrors((prev) => ({ ...prev, paidOn: undefined }));
                }
              }}
            />
          </span>
          {errors.paidOn ? (
            <span className="cc-field__hint cc-field__hint--error" role="alert">
              {errors.paidOn}
            </span>
          ) : (
            <span className="cc-field__hint">
              {isPaid
                ? "Data registrada no pagamento da despesa."
                : "Disponível quando pago."}
            </span>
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
              pressed={categoryId === cat.id}
              disabled={isSubmitting}
              style={{ minHeight: 40 }}
              onClick={() => {
                setCategoryId(cat.id);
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
              minHeight: 40,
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
              const isSelected = ownerMemberId === m.id;
              const isYou = m.id === currentMember.id;
              const isMemberRestricted =
                currentMember.role === "membro" && !isYou;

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
                  style={{ minHeight: 40 }}
                  onClick={() => setOwnerMemberId(m.id)}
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
              aria-pressed={ownerMemberId === null}
              disabled={isSubmitting}
              style={{ minHeight: 40 }}
              onClick={() => setOwnerMemberId(null)}
            >
              <MemberAvatar name="Família" color="family" />
              Família (dividir)
            </button>
          </div>
          <span className="cc-field__hint">
            {ownerMemberId === null
              ? familyHint
              : `Despesa individual de ${
                  members.find((m) => m.id === ownerMemberId)?.displayName ??
                  "membro"
                }. Lançado por ${currentMember.displayName}.`}
          </span>
        </div>

        <label className="cc-field">
          <span className="cc-field__label">Forma de pagamento</span>
          <select
            className="cc-select focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
            style={{ height: 44 }}
            disabled={isSubmitting}
            value={paymentMethodId ?? ""}
            onChange={(e) => handlePaymentMethodChange(e.target.value || null)}
          >
            <option value="">Boleto / Pix</option>
            {availablePaymentMethods.map((pm) => (
              <option key={pm.id} value={pm.id}>
                {pm.name}
                {pm.archived ? " (arquivada)" : ""}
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
            value={isPaid ? "pago" : "pendente"}
            disabled={isSubmitting}
            onChange={(val) => {
              const paid = val === "pago";
              setIsPaid(paid);
              if (paid && !paidByMemberId) {
                setPaidByMemberId(currentMember.id);
              }
              if (!paid && errors.paidOn) {
                setErrors((prev) => ({ ...prev, paidOn: undefined }));
              }
            }}
            label="Status"
          />
        </div>

        <label className="cc-field">
          <span className="cc-field__label">Quem pagou (quando pago)</span>
          <select
            className="cc-select focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
            style={{ height: 44 }}
            disabled={isSubmitting || !isPaid}
            value={paidByMemberId ?? ""}
            onChange={(e) => setPaidByMemberId(e.target.value || null)}
          >
            <option value="" disabled={isPaid}>
              {isPaid ? "Selecione quem pagou" : "Disponível quando pago"}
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
        <label className="cc-check" style={{ minHeight: 40 }}>
          <input
            type="checkbox"
            checked={isInstallment}
            disabled={isSubmitting}
            onChange={(e) => {
              const checked = e.target.checked;
              setIsInstallment(checked);
              if (checked) {
                setIsRecurring(false);
              }
            }}
          />
          Compra parcelada
        </label>

        {isInstallment && (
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
                    value={installmentCurrent}
                    disabled={isSubmitting}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      setInstallmentCurrent(isNaN(val) ? "" : Math.max(1, val));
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
                    value={installmentTotal}
                    disabled={isSubmitting}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      setInstallmentTotal(isNaN(val) ? "" : Math.max(1, val));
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

        <label className="cc-check" style={{ minHeight: 40 }}>
          <input
            type="checkbox"
            checked={isRecurring}
            disabled={isSubmitting}
            onChange={(e) => {
              const checked = e.target.checked;
              setIsRecurring(checked);
              if (checked) {
                setIsInstallment(false);
              }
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
            value={notes}
            disabled={isSubmitting}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ex.: Pix · ID da transação"
            maxLength={500}
          />
        </span>
      </label>

      <div aria-live="polite" className="caption cc-muted" style={{ minHeight: 16 }}>
        {isSubmitting ? "Salvando despesa…" : ""}
      </div>

      <div className="cc-formfoot cc-actions--wide" style={{ marginTop: 0 }}>
        <button
          type="button"
          className="cc-btn cc-btn--secondary"
          style={{ minHeight: 40 }}
          onClick={onCancel}
          disabled={isSubmitting}
        >
          Cancelar
        </button>

        <button
          type="submit"
          className="cc-btn cc-btn--primary"
          style={{ minHeight: 40 }}
          disabled={isSubmitting || Boolean(closedAlertMessage)}
        >
          {isSubmitting
            ? "Salvando…"
            : isPaid
            ? "Criar despesa já paga"
            : "Lançar despesa"}
        </button>
      </div>
    </form>
  );
}
