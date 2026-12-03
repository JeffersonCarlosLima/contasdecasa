import "server-only";

import { and, eq, gte, isNull, lte, or } from "drizzle-orm";
import { db } from "@/db";
import {
  categories,
  expenses,
  familyMembers,
  monthlyPeriods,
  paymentMethods,
} from "@/db/schema";
import { displayStatus, todayISO, type DisplayStatus } from "@/lib/dates";
import type { MemberRole } from "@/lib/session";

export type MatchConfidence = "alta" | "media" | "baixa";

export interface ReceiptMatchQuery {
  amountCents: number;
  paidOn?: string | null;
  payee?: string | null;
}

export interface ExpenseMatchCandidate {
  id: string;
  description: string;
  amountCents: number;
  dueDate: string;
  referenceMonth: string;
  status: "pendente" | "pago";
  ownerMemberId: string | null;
  deletedAt?: Date | null;
  monthClosed?: boolean;
  owner: { id: string; displayName: string; color: string } | null;
  category: { id: string; name: string; color: string } | null;
  paymentMethod: { id: string; name: string } | null;
}

export interface ReceiptMatchResult {
  id: string;
  description: string;
  amountCents: number;
  dueDate: string;
  referenceMonth: string;
  displayStatus: DisplayStatus;
  owner: { id: string; displayName: string; color: string } | null;
  category: { id: string; name: string; color: string } | null;
  paymentMethod: { id: string; name: string } | null;
  similarity: number;
  dateDiffDays: number | null;
  confidence: MatchConfidence;
  reason: string;
}

export interface MatchReceiptOptions {
  limit?: number;
  maxDaysDiff?: number;
  referenceDate?: string;
  closedMonths?: Set<string>;
}

const DEFAULT_LIMIT = 5;
const DEFAULT_MAX_DAYS_DIFF = 45;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const STOPWORDS = new Set(["de", "da", "do", "dos", "das", "e"]);

function isValidIsoDate(iso: string): boolean {
  if (!ISO_DATE_RE.test(iso)) return false;
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function parseUtcMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

export function daysDifference(isoA: string, isoB: string): number {
  return Math.abs(Math.round((parseUtcMs(isoA) - parseUtcMs(isoB)) / 86_400_000));
}

function addDaysIso(iso: string, deltaDays: number): string {
  const dt = new Date(parseUtcMs(iso) + deltaDays * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

/**
 * Normaliza texto para comparação de beneficiário × descrição:
 * remove acentos, converte para minúsculas, descarta pontuação e colapsa espaços.
 */
export function normalizeMatchText(text: string): string {
  if (!text) return "";
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(normalized: string): string[] {
  const raw = normalized.split(" ").filter((t) => t.length >= 2);
  const meaningful = raw.filter((t) => !STOPWORDS.has(t));
  return meaningful.length > 0 ? meaningful : raw;
}

function bigrams(str: string): string[] {
  const compact = str.replace(/\s+/g, "");
  if (compact.length < 2) return compact ? [compact] : [];
  const out: string[] = [];
  for (let i = 0; i < compact.length - 1; i += 1) {
    out.push(compact.slice(i, i + 2));
  }
  return out;
}

function multisetDice(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const item of a) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  let intersection = 0;
  for (const item of b) {
    const count = counts.get(item) ?? 0;
    if (count > 0) {
      intersection += 1;
      counts.set(item, count - 1);
    }
  }
  return (2 * intersection) / (a.length + b.length);
}

/**
 * Calcula similaridade entre beneficiário do comprovante e descrição da despesa [0..1],
 * ignorando acentos, caixa e pontuação.
 */
export function payeeSimilarity(a: string, b: string): number {
  const normA = normalizeMatchText(a);
  const normB = normalizeMatchText(b);

  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const shorter = Math.min(normA.length, normB.length);
  const longer = Math.max(normA.length, normB.length);

  let containmentScore = 0;
  if (shorter >= 3 && (normA.includes(normB) || normB.includes(normA))) {
    containmentScore = 0.78 + 0.22 * (shorter / longer);
  }

  const tokensA = Array.from(new Set(tokenize(normA)));
  const tokensB = Array.from(new Set(tokenize(normB)));
  const tokenDice = multisetDice(tokensA, tokensB);
  const bigramDice = multisetDice(bigrams(normA), bigrams(normB));

  const combined = Math.max(containmentScore, 0.6 * tokenDice + 0.4 * bigramDice);
  return Math.round(Math.min(1, Math.max(0, combined)) * 10000) / 10000;
}

function resolveConfidence(
  similarity: number,
  dateDiffDays: number | null,
  hasPayee: boolean
): MatchConfidence {
  if (
    (similarity >= 0.75 && dateDiffDays !== null && dateDiffDays <= 7) ||
    (similarity >= 0.9 && dateDiffDays !== null && dateDiffDays <= 15)
  ) {
    return "alta";
  }

  if (
    similarity >= 0.45 ||
    (similarity >= 0.25 && dateDiffDays !== null && dateDiffDays <= 7) ||
    (!hasPayee && dateDiffDays !== null && dateDiffDays <= 5)
  ) {
    return "media";
  }

  return "baixa";
}

function buildReason(similarity: number, dateDiffDays: number | null): string {
  const parts = ["Mesmo valor"];
  if (similarity >= 0.6) {
    parts.push("descrição parecida");
  }
  if (dateDiffDays === 0) {
    parts.push("mesmo dia do vencimento");
  } else if (dateDiffDays !== null && dateDiffDays <= 7) {
    parts.push(`vencimento a ${dateDiffDays} dia(s)`);
  }
  return parts.join(" · ");
}

/**
 * Função pura de casamento entre comprovante e despesas pendentes candidatas.
 * Nunca marca despesa como paga automaticamente — apenas ordena os N melhores candidatos.
 */
export function matchReceiptExpenses(
  receipt: ReceiptMatchQuery,
  candidates: ExpenseMatchCandidate[],
  options: MatchReceiptOptions = {}
): ReceiptMatchResult[] {
  if (!Number.isInteger(receipt.amountCents) || receipt.amountCents <= 0) {
    return [];
  }

  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);
  const maxDaysDiff = Math.max(0, options.maxDaysDiff ?? DEFAULT_MAX_DAYS_DIFF);
  const referenceDate = options.referenceDate ?? todayISO();
  const hasPaidOn = Boolean(receipt.paidOn && isValidIsoDate(receipt.paidOn));
  const anchorDate = hasPaidOn ? (receipt.paidOn as string) : referenceDate;
  const closedMonths = options.closedMonths;
  const payee = receipt.payee?.trim() ?? "";
  const hasPayee = Boolean(normalizeMatchText(payee));

  const scored: ReceiptMatchResult[] = [];

  for (const c of candidates) {
    if (c.deletedAt != null) continue;
    if (c.status !== "pendente") continue;
    if (c.monthClosed) continue;
    if (
      closedMonths &&
      (closedMonths.has(c.referenceMonth) || closedMonths.has(c.referenceMonth.slice(0, 7)))
    ) {
      continue;
    }
    if (c.amountCents !== receipt.amountCents) continue;
    if (!isValidIsoDate(c.dueDate)) continue;

    const anchorDiff = daysDifference(anchorDate, c.dueDate);
    if (anchorDiff > maxDaysDiff) continue;

    const dateDiffDays = hasPaidOn ? anchorDiff : null;
    const similarity = hasPayee ? payeeSimilarity(payee, c.description) : 0;
    const confidence = resolveConfidence(similarity, dateDiffDays, hasPayee);

    scored.push({
      id: c.id,
      description: c.description,
      amountCents: c.amountCents,
      dueDate: c.dueDate,
      referenceMonth: c.referenceMonth,
      displayStatus: displayStatus(
        { status: "pendente", dueDate: c.dueDate },
        referenceDate
      ),
      owner: c.owner,
      category: c.category,
      paymentMethod: c.paymentMethod,
      similarity,
      dateDiffDays,
      confidence,
      reason: buildReason(similarity, dateDiffDays),
    });
  }

  scored.sort((a, b) => {
    const simDiff = b.similarity - a.similarity;
    if (Math.abs(simDiff) > 1e-6) return simDiff;

    const daysA = a.dateDiffDays ?? Number.MAX_SAFE_INTEGER;
    const daysB = b.dateDiffDays ?? Number.MAX_SAFE_INTEGER;
    if (daysA !== daysB) return daysA - daysB;

    const dateCmp = a.dueDate.localeCompare(b.dueDate);
    if (dateCmp !== 0) return dateCmp;

    return a.id.localeCompare(b.id);
  });

  return scored.slice(0, limit);
}

export interface FindMatchingExpensesParams {
  familyId: string;
  receipt: ReceiptMatchQuery;
  memberId?: string;
  role?: MemberRole;
  limit?: number;
  maxDaysDiff?: number;
}

/**
 * Consulta despesas pendentes da família em mês aberto com mesmo valor e vencimento
 * dentro de ±45 dias, aplicando filtro de permissão quando o usuário for membro comum.
 */
export async function findMatchingExpenses(
  params: FindMatchingExpensesParams
): Promise<ReceiptMatchResult[]> {
  const { familyId, receipt, memberId, role, limit, maxDaysDiff = DEFAULT_MAX_DAYS_DIFF } = params;

  if (!Number.isInteger(receipt.amountCents) || receipt.amountCents <= 0) {
    return [];
  }

  const today = todayISO();
  const hasPaidOn = Boolean(receipt.paidOn && isValidIsoDate(receipt.paidOn));
  const anchorDate = hasPaidOn ? (receipt.paidOn as string) : today;
  const minDueDate = addDaysIso(anchorDate, -maxDaysDiff);
  const maxDueDate = addDaysIso(anchorDate, maxDaysDiff);

  const conditions = [
    eq(expenses.familyId, familyId),
    isNull(expenses.deletedAt),
    eq(expenses.status, "pendente"),
    eq(expenses.amountCents, receipt.amountCents),
    gte(expenses.dueDate, minDueDate),
    lte(expenses.dueDate, maxDueDate),
    isNull(monthlyPeriods.closedAt),
  ];

  if (role === "membro" && memberId) {
    conditions.push(
      or(isNull(expenses.ownerMemberId), eq(expenses.ownerMemberId, memberId))!
    );
  }

  const rows = await db
    .select({
      expense: {
        id: expenses.id,
        description: expenses.description,
        amountCents: expenses.amountCents,
        dueDate: expenses.dueDate,
        referenceMonth: expenses.referenceMonth,
        status: expenses.status,
        ownerMemberId: expenses.ownerMemberId,
        deletedAt: expenses.deletedAt,
      },
      periodClosedAt: monthlyPeriods.closedAt,
      owner: {
        id: familyMembers.id,
        displayName: familyMembers.displayName,
        color: familyMembers.color,
      },
      category: {
        id: categories.id,
        name: categories.name,
        color: categories.color,
      },
      paymentMethod: {
        id: paymentMethods.id,
        name: paymentMethods.name,
      },
    })
    .from(expenses)
    .leftJoin(
      monthlyPeriods,
      and(
        eq(monthlyPeriods.familyId, familyId),
        eq(monthlyPeriods.month, expenses.referenceMonth)
      )
    )
    .leftJoin(familyMembers, eq(expenses.ownerMemberId, familyMembers.id))
    .leftJoin(categories, eq(expenses.categoryId, categories.id))
    .leftJoin(paymentMethods, eq(expenses.paymentMethodId, paymentMethods.id))
    .where(and(...conditions));

  const candidates: ExpenseMatchCandidate[] = rows
    .filter((row) => {
      if (role === "membro" && memberId) {
        return (
          row.expense.ownerMemberId === null ||
          row.expense.ownerMemberId === memberId
        );
      }
      return true;
    })
    .map((row) => ({
      id: row.expense.id,
      description: row.expense.description,
      amountCents: row.expense.amountCents,
      dueDate: row.expense.dueDate,
      referenceMonth: row.expense.referenceMonth,
      status: row.expense.status,
      ownerMemberId: row.expense.ownerMemberId,
      deletedAt: row.expense.deletedAt,
      monthClosed: Boolean(row.periodClosedAt),
      owner: row.owner?.id ? row.owner : null,
      category: row.category?.id ? row.category : null,
      paymentMethod: row.paymentMethod?.id ? row.paymentMethod : null,
    }));

  return matchReceiptExpenses(receipt, candidates, {
    limit,
    maxDaysDiff,
    referenceDate: today,
  });
}
