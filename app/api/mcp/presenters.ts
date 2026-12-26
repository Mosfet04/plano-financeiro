import type { BudgetCategory } from "@/core/domain/budget/budget-category.entity";
import type { CashAccount } from "@/core/domain/cash/cash-account.entity";
import { closingSlack, type MonthClosing } from "@/core/domain/closing/month-closing.entity";
import type { RecurringItem } from "@/core/domain/expense/recurring-item.entity";
import type { FgtsSettings } from "@/core/domain/fgts/fgts.entity";
import type { ExtraAmortization, Financing } from "@/core/domain/financing/financing.entity";
import type { Goal } from "@/core/domain/goal/goal.entity";
import type { Investment } from "@/core/domain/investment/investment.entity";
import type { IncomeSettings, ReserveTarget, YieldPolicy } from "@/core/domain/plan/plan.entity";
import type { SavingsBoost } from "@/core/domain/plan/savings-boost.entity";
import type { MonthProjection, ProjectionSummary } from "@/core/domain/projection/project-plan";
import {
  SuggestionKind,
  type PlanSuggestion,
  type ProjectionImpact,
  type SuggestionChange,
} from "@/core/domain/review/plan-review.entity";
import { toReais } from "@/core/domain/shared/money";
import type { DailyAllowance } from "@/core/domain/spending/daily-allowance";
import type { Transaction } from "@/core/domain/transaction/transaction.entity";

/**
 * Do domínio (centavos) para o que o Claude lê (reais). Um valor em centavos
 * que escapasse por aqui apareceria cem vezes maior na conversa.
 *
 * Cada entidade editável sai com os mesmos nomes de campo que a operação de
 * salvar aceita. É isso que deixa a edição parcial ser "o que existe + o que
 * mudou", sem um segundo mapa de campos.
 */

export const presentTransaction = (t: Transaction) => ({
  id: t.id,
  date: t.date,
  description: t.description,
  amount: toReais(t.amount),
  kind: t.kind,
  categoryId: t.categoryId,
  goalId: t.goalId,
  paymentMethod: t.paymentMethod,
});

export const presentGoal = (goal: Goal) => ({
  id: goal.id,
  name: goal.name,
  amount: toReais(goal.amount),
  targetMonth: goal.targetMonth,
  fundingSource: goal.fundingSource,
  note: goal.note,
  status: goal.status,
  sortOrder: goal.sortOrder,
});

export const presentCategory = (category: BudgetCategory) => ({
  id: category.id,
  name: category.name,
  monthlyBudget: toReais(category.monthlyBudget),
  defaultPaymentMethod: category.defaultPaymentMethod,
  color: category.color,
  icon: category.icon,
  active: category.active,
  sortOrder: category.sortOrder,
});

export const presentRecurringItem = (item: RecurringItem) => ({
  id: item.id,
  name: item.name,
  direction: item.direction,
  group: item.group,
  amount: toReais(item.amount),
  dueDay: item.dueDay,
  startsOn: item.startsOn,
  endsOn: item.endsOn,
  active: item.active,
  sortOrder: item.sortOrder,
});

export const presentCashAccount = (account: CashAccount) => ({
  id: account.id,
  name: account.name,
  balance: toReais(account.balance),
  indexer: account.indexer,
  indexerValue: account.indexerValue,
  taxExempt: account.taxExempt,
  checkedOn: account.checkedOn,
});

export const presentInvestment = (investment: Investment) => ({
  id: investment.id,
  name: investment.name,
  amount: toReais(investment.amount),
  maturityDate: investment.maturityDate,
  indexer: investment.indexer,
  indexerValue: investment.indexerValue,
  taxExempt: investment.taxExempt,
  instruction: investment.instruction,
});

export const presentIncome = (income: IncomeSettings) => ({
  grossSalary: toReais(income.grossSalary),
  netSalary: toReais(income.netSalary),
  annualRaise: income.annualRaise,
  raiseMonth: income.raiseMonth,
  mealCardMonthly: toReais(income.mealCardMonthly),
  thirteenthNet: toReais(income.thirteenthNet),
  thirteenthMonths: [...income.thirteenthMonths],
  vacationBonus: toReais(income.vacationBonus),
  vacationMonth: income.vacationMonth,
  plrGrossSalaries: income.plrGrossSalaries,
  plrMonth: income.plrMonth,
});

export const presentFinancing = (financing: Financing) => ({
  name: financing.name,
  principal: toReais(financing.principal),
  termMonths: financing.termMonths,
  annualInterest: financing.annualInterest,
  system: financing.system,
  insuranceMonthly: toReais(financing.insuranceMonthly),
  firstInstallmentMonth: financing.firstInstallmentMonth,
  applyReferenceRate: financing.applyReferenceRate,
  extraAmortizationEffect: financing.extraAmortizationEffect,
});

export const presentFgts = (fgts: FgtsSettings) => ({
  enabled: fgts.enabled,
  balance: toReais(fgts.balance),
  depositRate: fgts.depositRate,
  annualYield: fgts.annualYield,
  withdrawalEveryMonths: fgts.withdrawalEveryMonths,
  firstWithdrawalMonth: fgts.firstWithdrawalMonth,
});

export const presentYieldPolicy = (policy: YieldPolicy, accrueInvestments: boolean) => ({
  mode: policy.mode,
  manualAnnualNet: policy.manualAnnualNet,
  cdiPercent: policy.cdiPercent,
  incomeTaxRate: policy.incomeTaxRate,
  accrueInvestments,
});

export const presentReserveTarget = (target: ReserveTarget) => ({
  id: target.id,
  effectiveFrom: target.effectiveFrom,
  months: target.months,
});

export const presentBoost = (boost: SavingsBoost) => ({
  id: boost.id,
  startsOn: boost.startsOn,
  endsOn: boost.endsOn,
  amount: toReais(boost.amount),
  note: boost.note,
});

export const presentExtraAmortization = (extra: ExtraAmortization) => ({
  id: extra.id,
  month: extra.month,
  amount: toReais(extra.amount),
});

export const presentClosing = (closing: MonthClosing) => ({
  month: closing.month,
  leftover: toReais(closing.leftover),
  planTarget: toReais(closing.planTarget),
  slack: toReais(closingSlack(closing)),
  cash: toReais(closing.cash),
  closedAt: closing.closedAt.toISOString(),
  note: closing.note,
});

export const presentAllowance = (allowance: DailyAllowance) => ({
  remainingToday: toReais(allowance.remainingToday),
  dayBudget: toReais(allowance.dayBudget),
  daysLeft: allowance.daysLeft,
  monthBudget: toReais(allowance.monthBudget),
  monthRemaining: toReais(allowance.monthRemaining),
});

export const presentMonth = (row: MonthProjection) => ({
  month: row.month,
  income: toReais(row.income),
  housing: toReais(row.housing),
  installment: toReais(row.installment),
  otherFixed: toReais(row.otherFixed),
  variable: toReais(row.variable),
  goals: toReais(row.goals),
  savingsBoost: toReais(row.savingsBoost),
  leftover: toReais(row.leftover),
  maturedInvestments: toReais(row.maturedInvestments),
  toReserve: toReais(row.toReserve),
  toPayoffCash: toReais(row.toPayoffCash),
  reserve: toReais(row.reserve),
  reserveTarget: toReais(row.reserveTarget),
  payoffCash: toReais(row.payoffCash),
  cashYield: toReais(row.cashYield),
  debt: toReais(row.debt),
  extraAmortization: toReais(row.extraAmortization),
  fgtsAmortization: toReais(row.fgtsAmortization),
  fgtsBalance: toReais(row.fgtsBalance),
  canPayOff: row.canPayOff,
});

export const presentHeadline = (projection: ProjectionSummary) => ({
  payoffMonth: projection.payoffMonth,
  minCash: toReais(projection.minCash),
  minCashMonth: projection.minCashMonth,
  monthlyTopUpToFixHole: toReais(projection.monthlyTopUpToFixHole),
  leftoverFirstMonth: toReais(projection.leftoverFirstMonth),
  typicalLeftoverAfterMove: toReais(projection.typicalLeftoverAfterMove),
  costOfLivingAfterMove: toReais(projection.costOfLivingAfterMove),
  openingCash: toReais(projection.openingCash),
  startMonth: projection.startMonth,
  closedThrough: projection.closedThrough,
  netAnnualYield: projection.netAnnualYield,
  cashAnnualYield: projection.cashAnnualYield,
  amortizationAdvice: projection.amortizationAdvice
    ? {
        ...projection.amortizationAdvice,
        amountToAmortize: toReais(projection.amortizationAdvice.amountToAmortize),
        annualDifference: toReais(projection.amortizationAdvice.annualDifference),
      }
    : null,
});

export const presentImpact = (impact: ProjectionImpact) => ({
  payoffMonthBefore: impact.payoffMonthBefore,
  payoffMonthAfter: impact.payoffMonthAfter,
  minCashBefore: toReais(impact.minCashBefore),
  minCashAfter: toReais(impact.minCashAfter),
  minCashMonthAfter: impact.minCashMonthAfter,
  topUpBefore: toReais(impact.topUpBefore),
  topUpAfter: toReais(impact.topUpAfter),
});

function presentSuggestedChange(change: SuggestionChange) {
  switch (change.kind) {
    case SuggestionKind.SET_CATEGORY_BUDGET:
      return { ...change, monthlyBudget: toReais(change.monthlyBudget) };
    case SuggestionKind.SET_GOAL_AMOUNT:
    case SuggestionKind.SET_SAVINGS_BOOST:
    case SuggestionKind.ADD_EXTRA_AMORTIZATION:
      return { ...change, amount: toReais(change.amount) };
    case SuggestionKind.MOVE_GOAL:
    case SuggestionKind.NOTE:
      return change;
  }
}

export const presentSuggestion = (suggestion: PlanSuggestion) => ({
  id: suggestion.id,
  title: suggestion.title,
  rationale: suggestion.rationale,
  change: presentSuggestedChange(suggestion.change),
  impact: suggestion.impact ? presentImpact(suggestion.impact) : null,
  status: suggestion.status,
  decidedAt: suggestion.decidedAt?.toISOString() ?? null,
});
