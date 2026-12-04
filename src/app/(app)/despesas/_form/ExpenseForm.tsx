"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CategoryChip } from "@/components/ui/CategoryChip";
import { MemberAvatar } from "@/components/ui/MemberAvatar";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { cx } from "@/components/ui/cx";
import { currentMonth, todayISO } from "@/lib/dates";
import { deleteExpense, saveExpense } from "@/app/(app)/despesas/actions";
import { removeReceipt, uploadReceipt } from "@/app/(app)/despesas/receipt-actions";
import type { SaveExpenseInput } from "@/lib/validators/despesas";
import { ReceiptField } from "./ReceiptField";
import { ScopeModal, type ScopeActionType } from "./ScopeModal";
import {
  buildExpenseSavedRedirect,
  getExpenseSaveMessage,
} from "../_list/expense-banner-utils";
import {
  filterAvailablePaymentMethods,
  formatFamilyHint,
  formatInstallmentCaption,
  getExpenseSubmitLabels,
  getFirstErrorField,
  getValidationSummary,
  SLOW_SUBMIT_NOTICE_MS,
  suggestCardDueDateAndMonth,
  validateExpenseForm,
  type ExpenseFieldKey,
} from "./helpers";
import type { ExpenseFormProps } from "./types";

export function ExpenseForm({
  mode,
  currentMember,
  defaultSplitRule,
  categories,
  paymentMethods,
  members,
  initialExpense,
  initialMonth,
  canEdit = true,
  canDelete = true,
  receiptNotice,
  ocrEnabled = false,
}: ExpenseFormProps) {
  const router = useRouter();
  const descId = useId();
  const dateId = useId();
  const notesId = useId();
  const categoryGroupId = useId();
  const paidById = useId();
  const instCurrentId = useId();
  const instTotalId = useId();

  const descRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const categoryRef = useRef<HTMLDivElement>(null);
  const paidByRef = useRef<HTMLSelectElement>(null);
  const instCurrentRef = useRef<HTMLInputElement>(null);
  const instTotalRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLInputElement>(null);

  const isEdit = mode === "edit";
  const effectiveMonth = initialExpense
    ? initialExpense.referenceMonth.slice(0, 7)
    : initialMonth || currentMonth();

  const defaultDueDate = useMemo(() => {
    if (initialExpense?.dueDate) return initialExpense.dueDate;
    const nowMonth = currentMonth();
    if (effectiveMonth === nowMonth) return todayISO();
    return `${effectiveMonth}-01`;
  }, [initialExpense?.dueDate, effectiveMonth]);

  // Form states
  const [description, setDescription] = useState(initialExpense?.description ?? "");
  const [amountCents, setAmountCents] = useState<number | null>(initialExpense?.amountCents ?? null);
  const [dueDate, setDueDate] = useState(defaultDueDate);
  const [referenceMonth, setReferenceMonth] = useState<string>(effectiveMonth);
  const [dueDateManuallyEdited, setDueDateManuallyEdited] = useState(false);
  const [referenceMonthManuallyEdited, setReferenceMonthManuallyEdited] = useState(false);
  const [categoryId, setCategoryId] = useState<string>(
    initialExpense?.categoryId ?? ""
  );
  const [ownerMemberId, setOwnerMemberId] = useState<string | null>(
    initialExpense ? initialExpense.ownerMemberId : null
  );
  const [paymentMethodId, setPaymentMethodId] = useState<string | null>(
    initialExpense ? initialExpense.paymentMethodId : null
  );
  const [isPaid, setIsPaid] = useState<boolean>(initialExpense?.status === "pago");
  const [paidByMemberId, setPaidByMemberId] = useState<string | null>(
    initialExpense?.paidByMemberId ?? (initialExpense?.status === "pago" ? currentMember.id : null)
  );

  const [isInstallment, setIsInstallment] = useState<boolean>(
    Boolean(initialExpense?.installment)
  );
  const [installmentCurrent, setInstallmentCurrent] = useState<number | "">(
    initialExpense?.installment?.current ?? 1
  );
  const [installmentTotal, setInstallmentTotal] = useState<number | "">(
    initialExpense?.installment?.total ?? 2
  );

  const [isRecurring, setIsRecurring] = useState<boolean>(
    Boolean(initialExpense?.recurring)
  );
  const [notes, setNotes] = useState(initialExpense?.notes ?? "");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptRemoved, setReceiptRemoved] = useState(false);

  // UI / Feedback states
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSubmitting, startTransition] = useTransition();
  const [activeSubmitType, setActiveSubmitType] = useState<"saveAndClose" | "saveAndNew" | null>(null);
  const [slowSubmitNotice, setSlowSubmitNotice] = useState(false);
  const submitting = isSubmitting || activeSubmitType !== null;

  useEffect(() => {
    if (!submitting) {
      setSlowSubmitNotice(false);
      return;
    }
    const timer = setTimeout(() => {
      setSlowSubmitNotice(true);
    }, SLOW_SUBMIT_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [submitting]);

  // Scope modal state
  const isSequence = Boolean(initialExpense?.installment || initialExpense?.recurring);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalAction, setModalAction] = useState<ScopeActionType>("save");
  const [pendingSubmitType, setPendingSubmitType] = useState<"saveAndClose" | "saveAndNew">("saveAndClose");

  // Dynamic hint for "De quem é a despesa"
  const splitMembers = members.filter((m) => m.participatesInSplit && m.status === "ativo");
  const familyHint = useMemo(() => {
    return formatFamilyHint({
      splitMembers,
      defaultSplitRule,
      currentUserName: currentMember.displayName,
    });
  }, [splitMembers, defaultSplitRule, currentMember.displayName]);

  // Dynamic caption for installment block
  const installmentCaption = useMemo(() => {
    if (!isInstallment) return "";
    const curr = typeof installmentCurrent === "number" ? installmentCurrent : 0;
    const tot = typeof installmentTotal === "number" ? installmentTotal : 0;
    return formatInstallmentCaption({
      dueDate: dueDate || defaultDueDate,
      current: curr,
      total: tot,
      amountCents,
    });
  }, [isInstallment, installmentCurrent, installmentTotal, dueDate, defaultDueDate, amountCents]);

  const availablePaymentMethods = useMemo(() => {
    return filterAvailablePaymentMethods(paymentMethods, initialExpense?.paymentMethodId);
  }, [paymentMethods, initialExpense?.paymentMethodId]);

  const handlePaymentMethodChange = (newPaymentMethodId: string | null) => {
    setPaymentMethodId(newPaymentMethodId);

    if (!isEdit && newPaymentMethodId) {
      const selectedPm = paymentMethods.find((pm) => pm.id === newPaymentMethodId);
      const suggestion = suggestCardDueDateAndMonth({
        selectedPaymentMethod: selectedPm,
        isEdit,
        dueDateManuallyEdited,
      });

      if (suggestion) {
        if (suggestion.dueDate && !dueDateManuallyEdited) {
          setDueDate(suggestion.dueDate);
          if (errors.dueDate) {
            setErrors((prev) => ({ ...prev, dueDate: undefined }));
          }
        }
        if (!referenceMonthManuallyEdited) {
          setReferenceMonth(suggestion.referenceMonth);
        }
      }
    }
  };

  const focusErrorField = (field: ExpenseFieldKey | null) => {
    if (!field) return;
    const map: Record<ExpenseFieldKey, HTMLElement | null> = {
      description: descRef.current,
      amount: amountRef.current,
      dueDate: dateRef.current,
      categoryId: categoryRef.current,
      paidByMemberId: paidByRef.current,
      installmentCurrent: instCurrentRef.current,
      installmentTotal: instTotalRef.current,
      notes: notesRef.current,
    };
    const target = map[field];
    if (target) {
      target.focus();
      target.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }
  };

  const validateForm = (): boolean => {
    const nextErrors = validateExpenseForm({
      description,
      amountCents,
      dueDate,
      categoryId,
      isPaid,
      paidByMemberId,
      isInstallment,
      installmentCurrent,
      installmentTotal,
      notes,
    });
    setErrors(nextErrors);
    const firstField = getFirstErrorField(nextErrors);
    if (firstField) {
      focusErrorField(firstField);
      return false;
    }
    return true;
  };

  const executeSave = (scope: "esta" | "proximas" = "esta", submitType: "saveAndClose" | "saveAndNew" = "saveAndClose") => {
    setServerError(null);
    setSuccessMessage(null);

    const month = referenceMonth || dueDate.slice(0, 7);

    const payload: SaveExpenseInput = {
      id: isEdit ? initialExpense?.id : undefined,
      month,
      description: description.trim(),
      amountCents: amountCents!,
      categoryId,
      ownerMemberId,
      paymentMethodId: paymentMethodId || null,
      dueDate,
      paid: isPaid,
      paidByMemberId: isPaid ? (paidByMemberId || currentMember.id) : null,
      installment: isInstallment
        ? {
            current: Number(installmentCurrent),
            total: Number(installmentTotal),
          }
        : null,
      recurring: isRecurring,
      notes: notes.trim() || null,
      scope,
    };

    setActiveSubmitType(submitType);
    startTransition(async () => {
      try {
        const result = await saveExpense(payload, scope);
        if (!result.ok) {
          setServerError(result.error);
          return;
        }

        // Comprovante: grava depois da despesa, que é quem dá o id.
        const savedId = typeof result.id === "string" ? result.id : initialExpense?.id;
        if (savedId && (receiptFile || (receiptRemoved && initialExpense?.receipt))) {
          let receiptError: string | null = null;
          if (receiptFile) {
            const fd = new FormData();
            fd.append("file", receiptFile);
            const up = await uploadReceipt(savedId, fd);
            if (!up.ok) receiptError = up.error;
          } else {
            const rm = await removeReceipt(savedId);
            if (!rm.ok) receiptError = rm.error;
          }
          if (receiptError) {
            // A despesa já foi salva: vai para a edição, onde o comprovante pode ser anexado de novo,
            // em vez de deixar o usuário salvar duas vezes.
            router.push(`/despesas/${savedId}?comprovante=erro`);
            return;
          }
        }

        if (submitType === "saveAndNew") {
          const kind =
            isInstallment && typeof installmentTotal === "number" && installmentTotal > 1
              ? "parcelada"
              : isRecurring
              ? "recorrente"
              : "criada";
          const msg = getExpenseSaveMessage(
            kind,
            typeof installmentTotal === "number" ? installmentTotal : undefined
          );
          setSuccessMessage(`${msg} Você pode lançar outra.`);
          setDescription("");
          setAmountCents(null);
          setDueDate(defaultDueDate);
          setDueDateManuallyEdited(false);
          setReferenceMonth(effectiveMonth);
          setReferenceMonthManuallyEdited(false);
          setPaymentMethodId(null);
          setNotes("");
          setReceiptFile(null);
          setReceiptRemoved(false);
          setIsInstallment(false);
          setIsRecurring(false);
          setErrors({});
          window.scrollTo({ top: 0, behavior: "smooth" });
        } else {
          router.push(
            buildExpenseSavedRedirect({
              month,
              isEdit,
              isInstallment,
              installmentTotal,
              isRecurring,
            })
          );
        }
      } catch {
        setServerError("Não foi possível salvar a despesa. Confira sua conexão e tente novamente.");
      } finally {
        setActiveSubmitType(null);
      }
    });
  };

  const handleSaveClick = (submitType: "saveAndClose" | "saveAndNew") => {
    if (!validateForm()) return;

    if (isEdit && isSequence) {
      setModalAction("save");
      setPendingSubmitType(submitType);
      setModalOpen(true);
    } else {
      executeSave("esta", submitType);
    }
  };

  const handleDeleteClick = () => {
    setModalAction("delete");
    setModalOpen(true);
  };

  const executeDelete = (scope: "esta" | "proximas" = "esta") => {
    if (!initialExpense?.id) return;
    setServerError(null);

    const month = dueDate.slice(0, 7);

    startTransition(async () => {
      try {
        const result = await deleteExpense(initialExpense.id, scope);
        if (!result.ok) {
          setServerError(result.error);
          return;
        }
        router.push(`/despesas?mes=${month}&salva=excluida`);
      } catch {
        setServerError("Não foi possível excluir a despesa. Confira sua conexão e tente novamente.");
      }
    });
  };

  const handleModalConfirm = (scope: "esta" | "proximas") => {
    setModalOpen(false);
    if (modalAction === "save") {
      executeSave(scope, pendingSubmitType);
    } else {
      executeDelete(scope);
    }
  };

  const submitLabels = getExpenseSubmitLabels({
    isEdit,
    submitting,
    activeSubmitType,
  });
  const validationMessages = getValidationSummary(errors);

  const backHref = `/despesas?mes=${effectiveMonth}`;

  return (
    <>
      {/* No celular o título visível está no cabeçalho móvel; o h1 fica só para leitores de tela. */}
      <h1 className="cc-sr-only cc-only-sm">{isEdit ? "Editar despesa" : "Lançar despesa"}</h1>
      <div className="cc-top cc-hide-sm">
        <div className="cc-top__titles">
          <Link href={backHref} className="label" style={{ textDecoration: "none" }}>
            ← Despesas
          </Link>
          <h1 className="heading">{isEdit ? "Editar despesa" : "Lançar despesa"}</h1>
          {!isEdit && ocrEnabled && (
            <Link
              href={`/escanear?mes=${effectiveMonth}`}
              className="label cc-touch-link"
              style={{
                color: "var(--brand-ink)",
                textDecoration: "underline",
                textUnderlineOffset: 3,
              }}
            >
              Preencher a partir de foto ou PDF
            </Link>
          )}
        </div>
      </div>

      {!isEdit && ocrEnabled && (
        <div className="cc-only-sm" style={{ marginBottom: "var(--space-2)" }}>
          <Link
            href={`/escanear?mes=${effectiveMonth}`}
            className="label cc-touch-link"
            style={{
              color: "var(--brand-ink)",
              textDecoration: "underline",
              textUnderlineOffset: 3,
            }}
          >
            Preencher a partir de foto ou PDF
          </Link>
        </div>
      )}

      {serverError && (
        <div
          role="alert"
          className="cc-field__hint cc-field__hint--error"
          style={{
            fontSize: 14,
            padding: "12px 16px",
            backgroundColor: "var(--danger-soft)",
            borderRadius: "var(--radius-md, 8px)",
            marginBottom: "var(--space-3)",
          }}
        >
          {serverError}
        </div>
      )}

      {validationMessages.length > 0 && (
        <div
          role="alert"
          className="cc-field__hint cc-field__hint--error"
          style={{
            fontSize: 14,
            padding: "12px 16px",
            backgroundColor: "var(--danger-soft)",
            borderRadius: "var(--radius-md, 8px)",
            marginBottom: "var(--space-3)",
          }}
        >
          <strong>Confira os campos destacados antes de continuar:</strong>
          <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
            {validationMessages.map((msg) => (
              <li key={msg}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          style={{
            fontSize: 14,
            padding: "12px 16px",
            color: "var(--brand-ink, #28372d)",
            backgroundColor: "var(--surface-sunken, #edeae2)",
            borderRadius: "var(--radius-md, 8px)",
            marginBottom: "var(--space-3)",
            fontWeight: 500,
          }}
        >
          {successMessage}
        </div>
      )}

      {receiptNotice && (
        <div
          role="alert"
          className="cc-field__hint cc-field__hint--error"
          style={{
            fontSize: 14,
            padding: "12px 16px",
            backgroundColor: "var(--danger-soft)",
            borderRadius: "var(--radius-md, 8px)",
            marginBottom: "var(--space-3)",
          }}
        >
          A despesa foi salva, mas o comprovante não foi anexado. Anexe-o de novo abaixo.
        </div>
      )}

      {!canEdit && (
        <div
          role="alert"
          className="cc-field__hint"
          style={{
            fontSize: 14,
            padding: "12px 16px",
            backgroundColor: "var(--surface-sunken, #edeae2)",
            borderRadius: "var(--radius-md, 8px)",
            marginBottom: "var(--space-3)",
          }}
        >
          Você só tem permissão para visualizar esta despesa. Apenas o responsável ou administradores podem editá-la.
        </div>
      )}

      <form
        className="cc-card cc-expform"
        onSubmit={(e) => {
          e.preventDefault();
          handleSaveClick("saveAndClose");
        }}
      >
        <section className="cc-expform__section">
        <h2 className="cc-expform__title">Despesa</h2>
        <div className="cc-expform__group">
        <div className="cc-form">
          <label className="cc-field cc-field--full" htmlFor={descId}>
            <span className="cc-field__label">Descrição</span>
            <span className={cx("cc-input", errors.description && "cc-input--error")}>
              <input
                ref={descRef}
                id={descId}
                className="cc-input__text"
                value={description}
                disabled={!canEdit || submitting}
                aria-invalid={Boolean(errors.description)}
                aria-describedby={errors.description ? `${descId}-error` : undefined}
                onChange={(e) => {
                  setDescription(e.target.value);
                  if (errors.description) {
                    setErrors((prev) => ({ ...prev, description: undefined }));
                  }
                }}
                placeholder="Ex.: Parcela do carro"
              />
            </span>
            {errors.description && (
              <span id={`${descId}-error`} className="cc-field__hint cc-field__hint--error" role="alert">
                {errors.description}
              </span>
            )}
          </label>

          <MoneyInput
            inputRef={amountRef}
            label="Valor"
            value={amountCents}
            disabled={!canEdit || submitting}
            hint="Valor de cada parcela."
            error={errors.amount}
            onChange={(cents) => {
              setAmountCents(cents);
              if (errors.amount) {
                setErrors((prev) => ({ ...prev, amount: undefined }));
              }
            }}
          />

          <label className="cc-field" htmlFor={dateId}>
            <span className="cc-field__label">Vencimento</span>
            <span className={cx("cc-input", errors.dueDate && "cc-input--error")}>
              <input
                ref={dateRef}
                id={dateId}
                className="cc-input__text"
                type="date"
                value={dueDate}
                disabled={!canEdit || submitting}
                aria-invalid={Boolean(errors.dueDate)}
                aria-describedby={errors.dueDate ? `${dateId}-error` : undefined}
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
              <span id={`${dateId}-error`} className="cc-field__hint cc-field__hint--error" role="alert">
                {errors.dueDate}
              </span>
            )}
          </label>
        </div>
        </div>
        </section>

        <section className="cc-expform__section">
        <h2 className="cc-expform__title">Classificação</h2>
        <div className="cc-expform__group">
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
          <div
            ref={categoryRef}
            tabIndex={-1}
            className="cc-filters"
            role="radiogroup"
            aria-label="Tipo de despesa"
            aria-invalid={Boolean(errors.categoryId)}
            aria-describedby={errors.categoryId ? `${categoryGroupId}-error` : undefined}
          >
            {categories.map((cat) => (
              <CategoryChip
                key={cat.id}
                color={cat.color}
                pressed={categoryId === cat.id}
                disabled={!canEdit || submitting}
                style={{ minHeight: "40px" }}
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
                minHeight: "40px",
                display: "inline-flex",
                alignItems: "center",
              }}
            >
              + Novo tipo
            </Link>
          </div>
          {errors.categoryId && (
            <span id={`${categoryGroupId}-error`} className="cc-field__hint cc-field__hint--error" role="alert">
              {errors.categoryId}
            </span>
          )}
        </fieldset>

          <div className="cc-field cc-field--full">
            <span className="cc-field__label">De quem é a despesa</span>
            <div className="cc-filters" role="group" aria-label="Dono da despesa">
              {members.map((m) => {
                const isSelected = ownerMemberId === m.id;
                const isYou = m.id === currentMember.id;
                const isMemberRestricted = currentMember.role === "membro" && !isYou;

                return (
                  <button
                    key={m.id}
                    type="button"
                    className="cc-chip"
                    aria-pressed={isSelected}
                    disabled={!canEdit || isSubmitting || isMemberRestricted}
                    title={isMemberRestricted ? "Disponível para administrador ou dono" : undefined}
                    style={{ minHeight: "40px" }}
                    onClick={() => setOwnerMemberId(m.id)}
                  >
                    <MemberAvatar name={m.displayName} color={m.color} />
                    {m.displayName}{isYou ? " (você)" : ""}
                  </button>
                );
              })}

              <button
                type="button"
                className="cc-chip"
                aria-pressed={ownerMemberId === null}
                disabled={!canEdit || submitting}
                style={{ minHeight: "40px" }}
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
                    members.find((m) => m.id === ownerMemberId)?.displayName ?? "membro"
                  }. Lançado por ${currentMember.displayName}.`}
            </span>
          </div>
        </div>
        </section>

        <section className="cc-expform__section">
        <h2 className="cc-expform__title">Pagamento</h2>
        <div className="cc-expform__group">
        <div className="cc-form">
          <label className="cc-field">
            <span className="cc-field__label">Forma de pagamento</span>
            <select
              className="cc-select"
              style={{ height: 44 }}
              disabled={!canEdit || submitting}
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
              disabled={!canEdit || submitting}
              onChange={(val) => {
                const paid = val === "pago";
                setIsPaid(paid);
                if (paid && !paidByMemberId) {
                  setPaidByMemberId(currentMember.id);
                }
              }}
              label="Status"
            />
          </div>

          {/* Só aparece quando a despesa está paga: menos campos inúteis na tela. */}
          {isPaid && (
          <label className="cc-field" htmlFor={paidById}>
            <span className="cc-field__label">Quem pagou</span>
            <select
              ref={paidByRef}
              id={paidById}
              className="cc-select"
              style={{ height: 44 }}
              disabled={!canEdit || submitting}
              value={paidByMemberId ?? ""}
              aria-invalid={Boolean(errors.paidByMemberId)}
              aria-describedby={errors.paidByMemberId ? `${paidById}-error` : undefined}
              onChange={(e) => {
                setPaidByMemberId(e.target.value || null);
                if (errors.paidByMemberId) {
                  setErrors((prev) => ({ ...prev, paidByMemberId: undefined }));
                }
              }}
            >
              <option value="" disabled>
                Selecione quem pagou
              </option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}{m.id === currentMember.id ? " (você)" : ""}
                </option>
              ))}
            </select>
            {errors.paidByMemberId && (
              <span id={`${paidById}-error`} className="cc-field__hint cc-field__hint--error" role="alert">
                {errors.paidByMemberId}
              </span>
            )}
          </label>
          )}

          <ReceiptField
            existing={initialExpense?.receipt ?? null}
            expenseId={initialExpense?.id}
            file={receiptFile}
            removed={receiptRemoved}
            disabled={!canEdit || submitting}
            onPick={(f) => {
              setReceiptFile(f);
              setReceiptRemoved(false);
            }}
            onClearFile={() => setReceiptFile(null)}
            onRemoveExisting={() => setReceiptRemoved(true)}
          />
        </div>
        </div>
        </section>

        <section className="cc-expform__section">
        <h2 className="cc-expform__title">Repetição</h2>
        <div className="cc-expform__group">
          <label
            className="cc-check cc-switch"
            style={{ cursor: !canEdit ? "default" : "pointer" }}
          >
            <input
              type="checkbox"
              checked={isInstallment}
              disabled={!canEdit || submitting}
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
                <label className="cc-field" htmlFor={instCurrentId}>
                  <span className="cc-field__label">Parcela atual</span>
                  <span className={cx("cc-input", errors.installmentCurrent && "cc-input--error")}>
                    <input
                      ref={instCurrentRef}
                      id={instCurrentId}
                      className="cc-input__text"
                      inputMode="numeric"
                      value={installmentCurrent}
                      disabled={!canEdit || submitting}
                      aria-invalid={Boolean(errors.installmentCurrent)}
                      aria-describedby={errors.installmentCurrent ? `${instCurrentId}-error` : undefined}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setInstallmentCurrent(isNaN(val) ? "" : Math.max(1, val));
                        if (errors.installmentCurrent) {
                          setErrors((prev) => ({ ...prev, installmentCurrent: undefined }));
                        }
                      }}
                    />
                  </span>
                  {errors.installmentCurrent && (
                    <span id={`${instCurrentId}-error`} className="cc-field__hint cc-field__hint--error" role="alert">
                      {errors.installmentCurrent}
                    </span>
                  )}
                </label>

                <label className="cc-field" htmlFor={instTotalId}>
                  <span className="cc-field__label">Total de parcelas</span>
                  <span className={cx("cc-input", errors.installmentTotal && "cc-input--error")}>
                    <input
                      ref={instTotalRef}
                      id={instTotalId}
                      className="cc-input__text"
                      inputMode="numeric"
                      value={installmentTotal}
                      disabled={!canEdit || submitting}
                      aria-invalid={Boolean(errors.installmentTotal)}
                      aria-describedby={errors.installmentTotal ? `${instTotalId}-error` : undefined}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setInstallmentTotal(isNaN(val) ? "" : Math.max(1, val));
                        if (errors.installmentTotal) {
                          setErrors((prev) => ({ ...prev, installmentTotal: undefined }));
                        }
                      }}
                    />
                  </span>
                  {errors.installmentTotal && (
                    <span id={`${instTotalId}-error`} className="cc-field__hint cc-field__hint--error" role="alert">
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

          <label
            className="cc-check cc-switch"
            style={{ cursor: !canEdit ? "default" : "pointer" }}
          >
            <input
              type="checkbox"
              checked={isRecurring}
              disabled={!canEdit || submitting}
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
        </section>

        <section className="cc-expform__section">
        <h2 className="cc-expform__title">Observação (opcional)</h2>
        <div className="cc-expform__group">
        <label className="cc-field cc-field--full" htmlFor={notesId}>
          <span className="cc-field__label cc-sr-only">Observação (opcional)</span>
          <span className={cx("cc-input", errors.notes && "cc-input--error")}>
            <input
              ref={notesRef}
              id={notesId}
              className="cc-input__text"
              value={notes}
              disabled={!canEdit || submitting}
              aria-invalid={Boolean(errors.notes)}
              aria-describedby={errors.notes ? `${notesId}-error` : undefined}
              onChange={(e) => {
                setNotes(e.target.value);
                if (errors.notes) {
                  setErrors((prev) => ({ ...prev, notes: undefined }));
                }
              }}
              placeholder="Ex.: inclui seguro"
              maxLength={500}
            />
          </span>
          {errors.notes && (
            <span id={`${notesId}-error`} className="cc-field__hint cc-field__hint--error" role="alert">
              {errors.notes}
            </span>
          )}
        </label>
        </div>
        </section>

        {slowSubmitNotice && (
          <div
            role="status"
            className="cc-field__hint"
            style={{
              fontSize: 14,
              padding: "12px 16px",
              backgroundColor: "var(--surface-sunken, #edeae2)",
              borderRadius: "var(--radius-md, 8px)",
            }}
          >
            Está demorando mais que o normal. Confira a lista de despesas antes de lançar de novo.{" "}
            <Link href="/despesas" style={{ color: "var(--brand-ink)", textDecoration: "underline" }}>
              Ver despesas
            </Link>
          </div>
        )}

        <div className="cc-formfoot cc-actions--wide">
          {isEdit && canDelete && (
            <button
              type="button"
              className="cc-btn cc-btn--danger cc-hide-sm"
              style={{ marginRight: "auto", minHeight: "40px" }}
              disabled={submitting}
              onClick={handleDeleteClick}
            >
              Excluir despesa
            </button>
          )}

          <Link
            className="cc-btn cc-btn--secondary"
            href={backHref}
            style={{ textDecoration: "none", minHeight: "40px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}
          >
            Cancelar
          </Link>

          {!isEdit && (
            <button
              type="button"
              className="cc-btn cc-btn--secondary cc-hide-sm"
              style={{ minHeight: "40px" }}
              disabled={!canEdit || submitting}
              onClick={() => handleSaveClick("saveAndNew")}
            >
              {submitLabels.saveAndNew}
            </button>
          )}

          <button
            type="submit"
            className="cc-btn cc-btn--primary"
            style={{ minHeight: "40px" }}
            disabled={!canEdit || submitting}
          >
            {submitLabels.saveAndClose}
          </button>
        </div>

        {/* No celular o botão de excluir sai da barra fixa (que fica só com Cancelar e Salvar) e vem por último. */}
        {isEdit && canDelete && (
          <button
            type="button"
            className="cc-btn cc-btn--danger cc-only-sm"
            style={{ minHeight: "44px" }}
            disabled={submitting}
            onClick={handleDeleteClick}
          >
            Excluir despesa
          </button>
        )}
      </form>

      <ScopeModal
        isOpen={modalOpen}
        actionType={modalAction}
        isSequence={isSequence}
        isPending={isSubmitting}
        onClose={() => setModalOpen(false)}
        onConfirm={handleModalConfirm}
      />
    </>
  );
}
