import type { AppContainer } from "@/composition/container";
import type { Clock } from "@/core/application/ports";
import { CloseMonthUseCase } from "@/core/application/use-cases/close-month.use-case";
import { GetProjectionUseCase } from "@/core/application/use-cases/get-projection.use-case";
import { PlanReviewUseCase } from "@/core/application/use-cases/plan-review.use-case";
import { SettleMonthUseCase } from "@/core/application/use-cases/settle-month.use-case";
import type { CashAccount } from "@/core/domain/cash/cash-account.entity";
import type { MonthClosing } from "@/core/domain/closing/month-closing.entity";
import type { ExtraAmortization } from "@/core/domain/financing/financing.entity";
import type { PlanSnapshot } from "@/core/domain/plan/plan-snapshot";
import type {
  PlanReview,
  PlanSuggestion,
  ReviewWithSuggestions,
} from "@/core/domain/review/plan-review.entity";
import { reais } from "@/core/domain/shared/money";
import { monthOfISODate } from "@/core/domain/shared/month";
import type { Transaction } from "@/core/domain/transaction/transaction.entity";
import { buildSpreadsheetPlan } from "@/infra/db/seed-data";

import { ratesSnapshot } from "./plano-da-planilha";

export const PLAN_ID = "plan-1";
export const OTHER_PLAN_ID = "plan-2";
export const TODAY = "2026-10-15";

interface Row {
  readonly id: string;
}

/** Um repositório de tabela: o mesmo contrato do Drizzle, num Map. */
function table<T extends Row & { readonly planId: string }>(rows: readonly T[]) {
  const map = new Map(rows.map((row) => [row.id, row]));
  return {
    map,
    listByPlan: async (planId: string) => [...map.values()].filter((r) => r.planId === planId),
    findById: async (id: string) => map.get(id) ?? null,
    save: async (row: T) => void map.set(row.id, row),
    delete: async (id: string) => void map.delete(id),
  };
}

/**
 * O plano da planilha com casos de uso de verdade e repositórios em memória.
 * O plano 2 tem uma linha de cada coisa: serve para provar que ninguém alcança
 * o plano dos outros.
 */
export function inMemoryContainer() {
  let counter = 0;
  const nextId = () => `id-${++counter}`;
  const clock: Clock = { now: () => new Date(`${TODAY}T15:00:00Z`), today: () => TODAY };
  const seeded = buildSpreadsheetPlan({ planId: PLAN_ID, userId: "user-1", nextId });

  const foreign = <T extends Row>(row: T, id: string): T => ({ ...row, id, planId: OTHER_PLAN_ID });
  const account: CashAccount = {
    id: "acc-1",
    planId: PLAN_ID,
    name: "Caixinha Nubank",
    balance: reais(6300),
    indexer: "CDI_PCT",
    indexerValue: 1,
    taxExempt: false,
    checkedOn: "2026-10-01",
  };

  const categories = table([...seeded.categories, foreign(seeded.categories[0]!, "cat-alheia")]);
  const goals = table([...seeded.goals, foreign(seeded.goals[0]!, "meta-alheia")]);
  const recurringItems = table([...seeded.recurringItems]);
  const investments = table([...seeded.investments]);
  const cashAccounts = table<CashAccount>([account, foreign(account, "acc-alheia")]);
  const rows = table<Transaction>([]);
  const closings = table<MonthClosing>([]);
  const extras = new Map<string, ExtraAmortization>();
  const state = {
    income: seeded.income,
    yieldPolicy: seeded.yieldPolicy,
    accrueInvestments: true,
    financing: seeded.financing as PlanSnapshot["financing"],
    reserveTargets: [...seeded.reserveTargets],
    savingsBoosts: [] as PlanSnapshot["savingsBoosts"],
    fgts: null as PlanSnapshot["fgts"],
  };

  const mine = <T extends { planId: string }>(map: Map<string, T>) =>
    [...map.values()].filter((row) => row.planId === PLAN_ID);

  const plans = {
    loadSnapshot: async (planId: string): Promise<PlanSnapshot | null> =>
      planId === PLAN_ID
        ? {
            plan: seeded.plan,
            ...state,
            recurringItems: mine(recurringItems.map),
            categories: mine(categories.map),
            goals: mine(goals.map),
            extraAmortizations: [...extras.values()],
            investments: mine(investments.map),
            cashAccounts: mine(cashAccounts.map),
            closings: mine(closings.map),
            rates: ratesSnapshot,
          }
        : null,
    saveIncomeSettings: async (income: typeof state.income) => void (state.income = income),
    saveYieldPolicy: async (policy: typeof state.yieldPolicy, accrue: boolean) => {
      state.yieldPolicy = policy;
      state.accrueInvestments = accrue;
    },
    replaceSavingsBoosts: async (_planId: string, boosts: PlanSnapshot["savingsBoosts"]) =>
      void (state.savingsBoosts = boosts),
    deleteReserveTarget: async (id: string) =>
      void (state.reserveTargets = state.reserveTargets.filter((target) => target.id !== id)),
  };

  const transactions = {
    ...rows,
    listByRange: async (planId: string, from: string, to: string) =>
      [...rows.map.values()]
        .filter((row) => row.planId === planId && row.date >= from && row.date <= to)
        .sort((a, b) => a.date.localeCompare(b.date)),
    listByMonth: async (planId: string, month: string) =>
      [...rows.map.values()].filter(
        (row) => row.planId === planId && monthOfISODate(row.date) === month
      ),
    saveAll: async (entries: readonly Transaction[], moved: PlanSnapshot["goals"]) => {
      for (const entry of entries) rows.map.set(entry.id, entry);
      for (const goal of moved) goals.map.set(goal.id, goal);
    },
    deleteMany: async (planId: string, ids: readonly string[]) => {
      for (const id of ids) if (rows.map.get(id)?.planId === planId) rows.map.delete(id);
    },
  };

  const closingRepo = {
    ...closings,
    findByMonth: async (planId: string, month: string) =>
      [...closings.map.values()].find((c) => c.planId === planId && c.month === month) ?? null,
    settle: async (turnover: { closing: MonthClosing; accounts: readonly CashAccount[] }) => {
      closings.map.set(turnover.closing.id, turnover.closing);
      for (const row of turnover.accounts) cashAccounts.map.set(row.id, row);
    },
  };
  const financings = {
    findByPlan: async (planId: string) => (planId === PLAN_ID ? state.financing : null),
    save: async (financing: NonNullable<PlanSnapshot["financing"]>) =>
      void (state.financing = financing),
    listExtraAmortizations: async () => [...extras.values()],
    saveExtraAmortization: async (extra: ExtraAmortization) => void extras.set(extra.id, extra),
    deleteExtraAmortization: async (id: string) => void extras.delete(id),
  };
  const submitted: ReviewWithSuggestions[] = [];
  const reviews = {
    listRecent: async (_planId: string, limit: number) => submitted.slice(0, limit),
    findSuggestion: async () => null,
    submit: async (review: PlanReview, suggestions: readonly PlanSuggestion[]) =>
      void submitted.unshift({ review, suggestions }),
  };
  const ids = { generate: nextId };

  const closeMonth = new CloseMonthUseCase(plans as never, transactions as never, clock);
  const container = {
    clock,
    ids,
    repos: {
      plans,
      categories,
      goals,
      recurringItems,
      investments,
      cashAccounts,
      transactions,
      closings: closingRepo,
      financings,
      marketRates: { listRecent: async () => [ratesSnapshot] },
    },
    useCases: {
      closeMonth,
      getProjection: new GetProjectionUseCase(plans as never, clock),
      settleMonth: new SettleMonthUseCase(
        plans as never,
        closeMonth,
        closingRepo as never,
        ids,
        clock
      ),
      planReview: new PlanReviewUseCase(
        plans as never,
        closeMonth,
        reviews as never,
        categories as never,
        goals as never,
        financings as never,
        ids,
        clock
      ),
    },
  } as unknown as AppContainer;

  return {
    container,
    state,
    categories,
    goals,
    cashAccounts,
    investments,
    rows,
    closings,
    extras,
    submitted,
  };
}
