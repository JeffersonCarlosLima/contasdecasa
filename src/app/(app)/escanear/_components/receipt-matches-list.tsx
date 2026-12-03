"use client";

import { useId } from "react";
import { MemberAvatar } from "@/components/ui/MemberAvatar";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { cx } from "@/components/ui/cx";
import { shortDate } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import type { ReceiptMatchResult } from "@/lib/ocr/match";
import {
  canSelectReceiptMatch,
  getMatchConfidenceLabel,
  normalizePersonColor,
} from "./receipt-helpers";

export interface ReceiptMatchesListProps {
  matches: ReceiptMatchResult[];
  selectedMatchId: string | null;
  onSelectMatch: (expenseId: string) => void;
  currentMember: { id: string; role: string };
  disabled?: boolean;
}

export function ReceiptMatchesList({
  matches,
  selectedMatchId,
  onSelectMatch,
  currentMember,
  disabled = false,
}: ReceiptMatchesListProps) {
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
    >
      <h2 id={headingId} className="title">
        Despesas parecidas
      </h2>

      {matches.length === 0 ? (
        <div className="cc-card">
          <p className="body cc-muted" style={{ margin: 0 }}>
            Nenhuma despesa pendente parecida foi encontrada nos últimos ou próximos 45 dias. Você pode criar uma nova despesa já marcada como paga.
          </p>
        </div>
      ) : (
        <div className="cc-list" role="radiogroup" aria-labelledby={headingId}>
          {matches.map((match) => {
            const selectable = canSelectReceiptMatch(match, currentMember);
            const isSelected = selectedMatchId === match.id;
            const ownerName = match.owner?.displayName ?? "Família";
            const ownerColor = match.owner
              ? normalizePersonColor(match.owner.color)
              : "family";
            const categoryColor = match.category?.color ?? "chart-6";
            const badgeStatus =
              match.displayStatus === "atrasado"
                ? "late"
                : match.displayStatus === "pago"
                ? "paid"
                : "pending";
            const confidenceLabel = getMatchConfidenceLabel(match.confidence);

            return (
              <label
                key={match.id}
                className="cc-expense"
                style={{
                  gridTemplateColumns: "auto 36px 1fr auto",
                  minHeight: 44,
                  cursor: selectable && !disabled ? "pointer" : "not-allowed",
                  opacity: selectable ? 1 : 0.72,
                  background: isSelected ? "var(--brand-soft)" : undefined,
                }}
              >
                <input
                  type="radio"
                  name="matchedExpense"
                  value={match.id}
                  checked={isSelected}
                  disabled={!selectable || disabled}
                  onChange={() => onSelectMatch(match.id)}
                  aria-label={`Selecionar ${match.description}, ${formatBRL(match.amountCents)}, vence ${shortDate(match.dueDate)}`}
                  className="focus-visible:outline-2 focus-visible:outline-[var(--focus)] focus-visible:outline-offset-2"
                  style={{
                    width: 18,
                    height: 18,
                    margin: 0,
                    accentColor: "var(--brand)",
                    cursor: selectable && !disabled ? "pointer" : "not-allowed",
                  }}
                />

                <div className="cc-expense__icon" aria-hidden="true">
                  <span style={{ background: `var(--${categoryColor})` }} />
                </div>

                <div className="cc-expense__main">
                  <span className="cc-expense__title">{match.description}</span>
                  <span className="cc-expense__meta">
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "var(--space-1)",
                      }}
                    >
                      <MemberAvatar name={ownerName} color={ownerColor} />
                      <span>{ownerName}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>vence {shortDate(match.dueDate)}</span>
                    {match.category?.name && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{match.category.name}</span>
                      </>
                    )}
                    <span
                      className={cx(
                        "cc-role",
                        match.confidence === "alta" && "cc-role--owner"
                      )}
                    >
                      {confidenceLabel} · {match.reason}
                    </span>
                    {!selectable && (
                      <span
                        className="caption"
                        style={{ color: "var(--danger)", width: "100%" }}
                      >
                        Apenas admin ou dono podem marcar despesas de outro membro.
                      </span>
                    )}
                  </span>
                </div>

                <div className="cc-expense__side">
                  <span className="cc-expense__value cc-num">
                    {formatBRL(match.amountCents)}
                  </span>
                  <StatusBadge status={badgeStatus} />
                </div>
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}
