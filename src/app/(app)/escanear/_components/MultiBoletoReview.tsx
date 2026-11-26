"use client";

import { useMemo, useState, useTransition } from "react";
import { AlertTriangle } from "lucide-react";
import { confirmScannedExpensesAction } from "@/app/(app)/escanear/actions";
import { filterAvailablePaymentMethods } from "@/app/(app)/despesas/_form/helpers";
import { CategoryChip } from "@/components/ui/CategoryChip";
import { MemberAvatar } from "@/components/ui/MemberAvatar";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { cx } from "@/components/ui/cx";
import { shortDate } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import {
  applyBulkPatchToDrafts,
  buildOwnerHint,
  summarizeBoletoDrafts,
  toConfirmScannedExpenseInput,
  validateBoletoDraft,
  type BoletoDraftItem,
  type BoletoReviewSharedProps,
} from "./boleto-helpers";

export interface MultiBoletoReviewProps extends BoletoReviewSharedProps {
  initialDrafts: BoletoDraftItem[];
  hasPartialFailure: boolean;
}

export function MultiBoletoReview({
  initialDrafts,
  hasPartialFailure,
  currentMember,
  defaultSplitRule,
  categories,
  paymentMethods,
  members,
  closedMonths,
  onChangeDocument,
  onCancel,
  onSuccess,
}: MultiBoletoReviewProps) {
  const [drafts, setDrafts] = useState<BoletoDraftItem[]>(initialDrafts);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, startTransition] = useTransition();

  const closedMonthSet = useMemo(() => new Set(closedMonths), [closedMonths]);
  const availablePaymentMethods = useMemo(
    () => filterAvailablePaymentMethods(paymentMethods),
    [paymentMethods]
  );

  const summary = useMemo(
    () => summarizeBoletoDrafts(drafts, closedMonthSet),
    [drafts, closedMonthSet]
  );

  const allSelected =
    drafts.length > 0 && summary.selectedCount === drafts.length;

  const toggleSelectAll = () => {
    const nextSelected = !allSelected;
    setDrafts((prev) => prev.map((d) => ({ ...d, selected: nextSelected })));
  };

  const toggleSelectOne = (id: string) => {
    setDrafts((prev) =>
      prev.map((d) => (d.id === id ? { ...d, selected: !d.selected } : d))
    );
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const updateDraft = (
    id: string,
    updater: (draft: BoletoDraftItem) => BoletoDraftItem
  ) => {
    setDrafts((prev) => prev.map((d) => (d.id === id ? updater(d) : d)));
  };

  const handleSubmit = () => {
    setServerError(null);

    if (!summary.canSubmit) {
      // Expande automaticamente o primeiro item inválido selecionado
      const firstInvalid = drafts.find(
        (d) =>
          d.selected &&
          Object.keys(validateBoletoDraft(d, closedMonthSet)).length > 0
      );
      if (firstInvalid) {
        setExpandedIds((prev) => new Set(prev).add(firstInvalid.id));
      }
      return;
    }

    const selectedDrafts = drafts.filter((d) => d.selected);
    const payloads = selectedDrafts.map((d) =>
      toConfirmScannedExpenseInput(d, currentMember.id)
    );

    startTransition(async () => {
      try {
        const result = await confirmScannedExpensesAction(payloads);
        if (!result.ok) {
          setServerError(result.error);
          return;
        }

        onSuccess({
          month: result.month,
          kind: result.count > 1 ? "boletos" : "boleto",
          count: result.count,
          hasDuplicateWarning: result.duplicateWarnings.length > 0,
        });
      } catch (err) {
        setServerError(
          err instanceof Error
            ? err.message
            : "Ocorreu um erro ao lançar os boletos."
        );
      }
    });
  };

  const primaryLabel = isSubmitting
    ? "Lançando…"
    : summary.selectedCount === 1
    ? "Lançar despesa"
    : `Lançar ${summary.selectedCount} despesas`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
      {/* Cabeçalho do lote de boletos */}
      <div className="cc-card__head" style={{ marginBottom: 0, flexWrap: "wrap" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <h2 className="title">{drafts.length} boletos encontrados</h2>
          <span className="caption cc-muted cc-num">
            {summary.selectedCount} selecionado{summary.selectedCount === 1 ? "" : "s"} ·{" "}
            {formatBRL(summary.totalAmountCents)}
          </span>
        </div>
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

      {hasPartialFailure && (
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
            Algumas páginas do documento não puderam ser lidas. Confira os boletos extraídos.
          </span>
        </div>
      )}

      {serverError && (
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
          {serverError}
        </div>
      )}

      {/* Faixa "Aplicar a todos" baseada em BulkActionsBar */}
      <div
        role="region"
        aria-label="Aplicar a todos"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-3)",
          padding: "var(--space-3) var(--space-4)",
          backgroundColor: "var(--brand-soft)",
          borderRadius: "var(--radius-md)",
          border: "1px solid var(--brand)",
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "var(--space-2)",
          }}
        >
          <label className="cc-check" style={{ margin: 0, fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={allSelected}
              disabled={isSubmitting}
              onChange={toggleSelectAll}
              aria-label="Selecionar todos os boletos"
            />
            <span>
              Selecionar todos ({summary.selectedCount} de {drafts.length} selecionados)
            </span>
          </label>
          <span className="caption" style={{ color: "var(--brand-ink)", fontWeight: 600 }}>
            Aplicar a todos
          </span>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            gap: "var(--space-2)",
          }}
        >
          <select
            className="cc-select focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
            style={{ height: 40, fontSize: 13 }}
            defaultValue=""
            aria-label="Aplicar tipo de despesa a todos"
            disabled={isSubmitting}
            onChange={(e) => {
              if (!e.target.value) return;
              const categoryId = e.target.value;
              setDrafts((prev) =>
                applyBulkPatchToDrafts(prev, { categoryId }, currentMember)
              );
              e.target.value = "";
            }}
          >
            <option value="" disabled>
              Tipo…
            </option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            className="cc-select focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
            style={{ height: 40, fontSize: 13 }}
            defaultValue=""
            aria-label="Aplicar dono a todos"
            disabled={isSubmitting}
            onChange={(e) => {
              if (!e.target.value) return;
              const ownerMemberId =
                e.target.value === "familia" ? null : e.target.value;
              setDrafts((prev) =>
                applyBulkPatchToDrafts(prev, { ownerMemberId }, currentMember)
              );
              e.target.value = "";
            }}
          >
            <option value="" disabled>
              Dono…
            </option>
            <option value="familia">Família (dividir)</option>
            {members
              .filter(
                (m) => currentMember.role !== "membro" || m.id === currentMember.id
              )
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                  {m.id === currentMember.id ? " (você)" : ""}
                </option>
              ))}
          </select>

          <select
            className="cc-select focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
            style={{ height: 40, fontSize: 13 }}
            defaultValue=""
            aria-label="Aplicar forma de pagamento a todos"
            disabled={isSubmitting}
            onChange={(e) => {
              if (!e.target.value) return;
              const paymentMethodId =
                e.target.value === "boleto-pix" ? null : e.target.value;
              setDrafts((prev) =>
                applyBulkPatchToDrafts(prev, { paymentMethodId }, currentMember)
              );
              e.target.value = "";
            }}
          >
            <option value="" disabled>
              Pagamento…
            </option>
            <option value="boleto-pix">Boleto / Pix</option>
            {availablePaymentMethods.map((pm) => (
              <option key={pm.id} value={pm.id}>
                {pm.name}
              </option>
            ))}
          </select>

          <select
            className="cc-select focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
            style={{ height: 40, fontSize: 13 }}
            defaultValue=""
            aria-label="Aplicar status a todos"
            disabled={isSubmitting}
            onChange={(e) => {
              if (!e.target.value) return;
              const isPaid = e.target.value === "pago";
              setDrafts((prev) =>
                applyBulkPatchToDrafts(prev, { isPaid }, currentMember)
              );
              e.target.value = "";
            }}
          >
            <option value="" disabled>
              Status…
            </option>
            <option value="pendente">Pendente</option>
            <option value="pago">Pago</option>
          </select>
        </div>
      </div>

      {/* Cartões por boleto */}
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
        {drafts.map((draft) => {
          const itemErrors = validateBoletoDraft(draft, closedMonthSet);
          const hasInvalidSelected =
            draft.selected && Object.keys(itemErrors).length > 0;
          const isExpanded = expandedIds.has(draft.id);
          const categoryName =
            categories.find((c) => c.id === draft.categoryId)?.name ?? "Sem tipo";
          const ownerName =
            draft.ownerMemberId === null
              ? "Família"
              : members.find((m) => m.id === draft.ownerMemberId)?.displayName ??
                "Membro";

          return (
            <div
              key={draft.id}
              className="cc-card"
              style={{
                padding: "var(--space-4)",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
                backgroundColor: draft.selected
                  ? "var(--surface-raised)"
                  : "var(--surface-sunken)",
                borderColor: hasInvalidSelected ? "var(--danger)" : undefined,
                boxShadow: hasInvalidSelected
                  ? "inset 3px 0 0 var(--danger)"
                  : undefined,
              }}
            >
              {/* Resumo do boleto */}
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: "var(--space-3)",
                  flexWrap: "wrap",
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
                  <label className="cc-check" style={{ margin: 0 }}>
                    <input
                      type="checkbox"
                      checked={draft.selected}
                      disabled={isSubmitting}
                      onChange={() => toggleSelectOne(draft.id)}
                      aria-label={`Selecionar boleto ${
                        draft.description || `da página ${draft.pageIndex + 1}`
                      }`}
                    />
                  </label>

                  <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: "var(--space-2)",
                      }}
                    >
                      <span className="caption cc-muted">
                        Página {draft.pageIndex + 1}
                      </span>
                      <span className="body" style={{ fontWeight: 600 }}>
                        {draft.description || "Beneficiário não identificado"}
                      </span>
                    </div>

                    <div
                      className="caption cc-muted"
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: "var(--space-2)",
                      }}
                    >
                      <span>
                        {draft.dueDate
                          ? `Vence ${shortDate(draft.dueDate)}`
                          : "Sem vencimento"}
                      </span>
                      <span>·</span>
                      <span>{categoryName}</span>
                      <span>·</span>
                      <span>{ownerName}</span>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                    gap: "var(--space-1)",
                  }}
                >
                  <span
                    className="cc-num"
                    style={{
                      fontWeight: 600,
                      fontSize: 17,
                      color:
                        draft.amountCents === null
                          ? "var(--danger)"
                          : "var(--ink)",
                    }}
                  >
                    {draft.amountCents !== null
                      ? formatBRL(draft.amountCents)
                      : "Sem valor"}
                  </span>
                  <StatusBadge status={draft.isPaid ? "paid" : "pending"} />
                </div>
              </div>

              {/* Selos de atenção + botão Editar */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "var(--space-2)",
                  flexWrap: "wrap",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "var(--space-2)",
                    flexWrap: "wrap",
                  }}
                >
                  {draft.hasNeedsReview && (
                    <span className="cc-badge cc-badge--pending">
                      <AlertTriangle size={14} aria-hidden="true" />
                      Confira
                    </span>
                  )}

                  {draft.duplicateWarning && (
                    <span
                      className="caption"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "var(--space-1)",
                        padding: "4px 8px",
                        borderRadius: "var(--radius-sm)",
                        backgroundColor: "var(--pending-soft)",
                        color: "var(--pending)",
                        fontWeight: 500,
                      }}
                    >
                      <AlertTriangle size={14} aria-hidden="true" />
                      {draft.duplicateWarning}
                    </span>
                  )}

                  {hasInvalidSelected && (
                    <span
                      role="alert"
                      className="caption"
                      style={{ color: "var(--danger)", fontWeight: 600 }}
                    >
                      {itemErrors.closedMonth ??
                        itemErrors.amount ??
                        itemErrors.dueDate ??
                        itemErrors.description ??
                        itemErrors.categoryId}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  className={
                    isExpanded
                      ? "cc-btn cc-btn--ghost cc-btn--sm"
                      : "cc-btn cc-btn--secondary cc-btn--sm"
                  }
                  style={{ minHeight: 40 }}
                  aria-expanded={isExpanded}
                  disabled={isSubmitting}
                  onClick={() => toggleExpand(draft.id)}
                >
                  {isExpanded ? "Fechar edição" : "Editar"}
                </button>
              </div>

              {/* Formulário expandido por item */}
              {isExpanded && (
                <div
                  style={{
                    paddingTop: "var(--space-3)",
                    borderTop: "1px solid var(--line)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "var(--space-4)",
                  }}
                >
                  <div className="cc-form">
                    <label className="cc-field cc-field--full">
                      <span className="cc-field__label">Descrição</span>
                      <span
                        className={cx(
                          "cc-input",
                          itemErrors.description && "cc-input--error"
                        )}
                      >
                        <input
                          className="cc-input__text"
                          value={draft.description}
                          disabled={isSubmitting}
                          onChange={(e) =>
                            updateDraft(draft.id, (prev) => ({
                              ...prev,
                              description: e.target.value,
                            }))
                          }
                        />
                      </span>
                      {itemErrors.description && (
                        <span
                          className="cc-field__hint cc-field__hint--error"
                          role="alert"
                        >
                          {itemErrors.description}
                        </span>
                      )}
                    </label>

                    <MoneyInput
                      label="Valor"
                      value={draft.amountCents}
                      disabled={isSubmitting}
                      error={itemErrors.amount}
                      onChange={(cents) =>
                        updateDraft(draft.id, (prev) => ({
                          ...prev,
                          amountCents: cents,
                        }))
                      }
                    />

                    <label className="cc-field">
                      <span className="cc-field__label">Vencimento</span>
                      <span
                        className={cx(
                          "cc-input",
                          itemErrors.dueDate && "cc-input--error"
                        )}
                      >
                        <input
                          className="cc-input__text"
                          type="date"
                          value={draft.dueDate}
                          disabled={isSubmitting}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft(draft.id, (prev) => ({
                              ...prev,
                              dueDate: val,
                              referenceMonth: val
                                ? val.slice(0, 7)
                                : prev.referenceMonth,
                            }));
                          }}
                        />
                      </span>
                      {itemErrors.dueDate && (
                        <span
                          className="cc-field__hint cc-field__hint--error"
                          role="alert"
                        >
                          {itemErrors.dueDate}
                        </span>
                      )}
                    </label>
                  </div>

                  <div className="cc-field">
                    <span className="cc-field__label">Tipo de despesa</span>
                    <div
                      className="cc-filters"
                      role="radiogroup"
                      aria-label={`Tipo de despesa do boleto ${draft.pageIndex + 1}`}
                    >
                      {categories.map((cat) => (
                        <CategoryChip
                          key={cat.id}
                          color={cat.color}
                          pressed={draft.categoryId === cat.id}
                          disabled={isSubmitting}
                          style={{ minHeight: "40px" }}
                          onClick={() =>
                            updateDraft(draft.id, (prev) => ({
                              ...prev,
                              categoryId: cat.id,
                            }))
                          }
                        >
                          {cat.name}
                        </CategoryChip>
                      ))}
                    </div>
                  </div>

                  <div className="cc-form">
                    <div className="cc-field cc-field--full">
                      <span className="cc-field__label">De quem é a despesa</span>
                      <div
                        className="cc-filters"
                        role="group"
                        aria-label={`Dono do boleto ${draft.pageIndex + 1}`}
                      >
                        {members.map((m) => {
                          const isYou = m.id === currentMember.id;
                          const isRestricted =
                            currentMember.role === "membro" && !isYou;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              className="cc-chip"
                              aria-pressed={draft.ownerMemberId === m.id}
                              disabled={isSubmitting || isRestricted}
                              style={{ minHeight: "40px" }}
                              onClick={() =>
                                updateDraft(draft.id, (prev) => ({
                                  ...prev,
                                  ownerMemberId: m.id,
                                }))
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
                            updateDraft(draft.id, (prev) => ({
                              ...prev,
                              ownerMemberId: null,
                            }))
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
                        onChange={(e) =>
                          updateDraft(draft.id, (prev) => ({
                            ...prev,
                            paymentMethodId: e.target.value || null,
                          }))
                        }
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
                          updateDraft(draft.id, (prev) => ({
                            ...prev,
                            isPaid: paid,
                            paidByMemberId: paid
                              ? prev.paidByMemberId ?? currentMember.id
                              : null,
                          }));
                        }}
                        label={`Status do boleto ${draft.pageIndex + 1}`}
                      />
                    </div>

                    <label className="cc-field">
                      <span className="cc-field__label">
                        Quem pagou (quando pago)
                      </span>
                      <select
                        className="cc-select focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
                        style={{ height: 44 }}
                        disabled={isSubmitting || !draft.isPaid}
                        value={draft.paidByMemberId ?? ""}
                        onChange={(e) =>
                          updateDraft(draft.id, (prev) => ({
                            ...prev,
                            paidByMemberId: e.target.value || null,
                          }))
                        }
                      >
                        <option value="" disabled={draft.isPaid}>
                          {draft.isPaid
                            ? "Selecione quem pagou"
                            : "Disponível quando pago"}
                        </option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.displayName}
                            {m.id === currentMember.id ? " (você)" : ""}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="cc-field cc-field--full">
                      <span className="cc-field__label">Observação (opcional)</span>
                      <span className="cc-input">
                        <input
                          className="cc-input__text"
                          value={draft.notes}
                          disabled={isSubmitting}
                          maxLength={500}
                          onChange={(e) =>
                            updateDraft(draft.id, (prev) => ({
                              ...prev,
                              notes: e.target.value,
                            }))
                          }
                        />
                      </span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Rodapé Desktop */}
      <div className="cc-formfoot cc-hide-sm" style={{ alignItems: "center" }}>
        {summary.disabledReason && (
          <span
            role="status"
            className="caption cc-muted"
            style={{ marginRight: "auto" }}
          >
            {summary.disabledReason}
          </span>
        )}
        <button
          type="button"
          className="cc-btn cc-btn--secondary"
          disabled={isSubmitting}
          onClick={onCancel}
        >
          Cancelar
        </button>
        <button
          type="button"
          className="cc-btn cc-btn--primary"
          disabled={!summary.canSubmit || isSubmitting}
          onClick={handleSubmit}
        >
          {primaryLabel}
        </button>
      </div>

      {/* Espaçamento para a barra fixa no celular */}
      <div className="cc-only-sm" style={{ height: 112 }} aria-hidden="true" />

      {/* Barra fixa no celular (sem cc-bottom em /escanear) */}
      <div
        className="cc-review-bar"
        style={{ bottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        {summary.disabledReason && (
          <span
            role="status"
            className="caption cc-muted"
            style={{ textAlign: "center", lineHeight: 1.3 }}
          >
            {summary.disabledReason}
          </span>
        )}
        <div
          className="cc-actions--wide"
          style={{ display: "flex", gap: "var(--space-2)" }}
        >
          <button
            type="button"
            className="cc-btn cc-btn--secondary"
            disabled={isSubmitting}
            onClick={onCancel}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="cc-btn cc-btn--primary"
            disabled={!summary.canSubmit || isSubmitting}
            onClick={handleSubmit}
          >
            {primaryLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
