import { z } from "zod";

import type { BudgetCategory, PaymentMethod } from "@/core/domain/budget/budget-category.entity";
import type { CashAccount } from "@/core/domain/cash/cash-account.entity";
import type {
  ItemDirection,
  ItemGroup,
  RecurringItem,
} from "@/core/domain/expense/recurring-item.entity";
import type { FgtsSettings } from "@/core/domain/fgts/fgts.entity";
import type {
  AmortizationSystem,
  ExtraAmortization,
  Financing,
} from "@/core/domain/financing/financing.entity";
import type { Indexer, Investment } from "@/core/domain/investment/investment.entity";
import type {
  IncomeSettings,
  ReserveTarget,
  YieldMode,
  YieldPolicy,
} from "@/core/domain/plan/plan.entity";
import { setBoostFrom, type SavingsBoost } from "@/core/domain/plan/savings-boost.entity";
import type { ExtraAmortizationEffect } from "@/core/domain/projection/amortization";
import { reais } from "@/core/domain/shared/money";
import type { YearMonth } from "@/core/domain/shared/month";
import { DomainError, err, ok, type Result } from "@/core/domain/shared/result";

import {
  cashAccountFields,
  categoryFields,
  extraAmortizationFields,
  fgtsFields,
  financingFields,
  idSchema,
  incomeFields,
  investmentFields,
  recurringItemFields,
  reserveFields,
  savingsBoostFields,
  yieldFields,
} from "./schemas";
import {
  InvalidInputError,
  notFound,
  owned,
  parseInput,
  type Change,
  type PlanScope,
} from "./scope";

const deleteSchema = z.object({ id: idSchema });
export type IdInput = z.input<typeof deleteSchema>;

const PLAN_NOT_FOUND = "Plano não encontrado.";
const ITEM_NOT_FOUND = "Conta recorrente não encontrada.";
const CATEGORY_NOT_FOUND = "Categoria não encontrada.";
const INVESTMENT_NOT_FOUND = "Aplicação não encontrada.";
const ACCOUNT_NOT_FOUND = "Conta de caixa não encontrada.";

/** O que as quatro tabelas com `planId` têm em comum — é o bastante para salvar e apagar. */
interface OwnedRepository<T> {
  findById(id: string): Promise<T | null>;
  save(row: T): Promise<void>;
  delete(id: string): Promise<void>;
}
type OwnedRow = { readonly id: string; readonly planId: string };

/** Cria (sem id) ou regrava, conferindo antes se a linha é do plano. */
async function saveOwned<T extends OwnedRow>(
  scope: PlanScope,
  repo: OwnedRepository<T>,
  id: string | undefined,
  message: string,
  build: (id: string) => T
): Promise<Result<Change<T>>> {
  let before: T | null = null;
  if (id) {
    const existing = owned(await repo.findById(id), scope, message);
    if (!existing.ok) return existing;
    before = existing.value;
  }

  const after = build(id ?? scope.container.ids.generate());
  await repo.save(after);
  return ok({ before, after });
}

async function deleteOwned<T extends OwnedRow>(
  scope: PlanScope,
  repo: OwnedRepository<T>,
  input: IdInput,
  message: string
): Promise<Result<Change<T>>> {
  const parsed = parseInput(deleteSchema, input);
  if (!parsed.ok) return parsed;

  const existing = owned(await repo.findById(parsed.value.id), scope, message);
  if (!existing.ok) return existing;

  await repo.delete(existing.value.id);
  return ok({ before: existing.value, after: null });
}

export type IncomeInput = z.input<typeof incomeFields>;

export async function saveIncomeSettings(
  scope: PlanScope,
  input: IncomeInput
): Promise<Result<IncomeSettings>> {
  const parsed = parseInput(incomeFields, input);
  if (!parsed.ok) return parsed;

  const d = parsed.value;
  const settings: IncomeSettings = {
    planId: scope.planId,
    grossSalary: reais(d.grossSalary),
    netSalary: reais(d.netSalary),
    annualRaise: d.annualRaise,
    raiseMonth: d.raiseMonth,
    mealCardMonthly: reais(d.mealCardMonthly),
    thirteenthNet: reais(d.thirteenthNet),
    thirteenthMonths: d.thirteenthMonths,
    vacationBonus: reais(d.vacationBonus),
    vacationMonth: d.vacationMonth,
    plrGrossSalaries: d.plrGrossSalaries,
    plrMonth: d.plrMonth,
  };
  await scope.container.repos.plans.saveIncomeSettings(settings);
  return ok(settings);
}

const recurringItemSchema = recurringItemFields.extend({
  id: idSchema.optional(),
  dueDay: recurringItemFields.shape.dueDay.default(null),
  startsOn: recurringItemFields.shape.startsOn.default(null),
  endsOn: recurringItemFields.shape.endsOn.default(null),
  active: z.boolean().default(true),
  sortOrder: recurringItemFields.shape.sortOrder.default(0),
});
export type RecurringItemInput = z.input<typeof recurringItemSchema>;

export async function saveRecurringItem(
  scope: PlanScope,
  input: RecurringItemInput
): Promise<Result<Change<RecurringItem>>> {
  const parsed = parseInput(recurringItemSchema, input);
  if (!parsed.ok) return parsed;

  const d = parsed.value;
  if (d.startsOn && d.endsOn && d.endsOn < d.startsOn) {
    return err(new DomainError("INVALID_PERIOD", "O fim não pode ser antes do início."));
  }

  return saveOwned(scope, scope.container.repos.recurringItems, d.id, ITEM_NOT_FOUND, (id) => ({
    id,
    planId: scope.planId,
    name: d.name,
    direction: d.direction as ItemDirection,
    group: d.group as ItemGroup,
    amount: reais(d.amount),
    dueDay: d.dueDay,
    startsOn: d.startsOn as YearMonth | null,
    endsOn: d.endsOn as YearMonth | null,
    active: d.active,
    sortOrder: d.sortOrder,
  }));
}

export const deleteRecurringItem = (scope: PlanScope, input: IdInput) =>
  deleteOwned(scope, scope.container.repos.recurringItems, input, ITEM_NOT_FOUND);

const categorySchema = categoryFields.extend({
  id: idSchema.optional(),
  defaultPaymentMethod: categoryFields.shape.defaultPaymentMethod.default("CASH"),
  color: categoryFields.shape.color.default("chart-1"),
  icon: categoryFields.shape.icon.default("tag"),
  active: z.boolean().default(true),
  sortOrder: categoryFields.shape.sortOrder.default(0),
});
export type CategoryInput = z.input<typeof categorySchema>;

export async function saveBudgetCategory(
  scope: PlanScope,
  input: CategoryInput
): Promise<Result<Change<BudgetCategory>>> {
  const parsed = parseInput(categorySchema, input);
  if (!parsed.ok) return parsed;

  const d = parsed.value;
  return saveOwned(scope, scope.container.repos.categories, d.id, CATEGORY_NOT_FOUND, (id) => ({
    id,
    planId: scope.planId,
    name: d.name,
    monthlyBudget: reais(d.monthlyBudget),
    defaultPaymentMethod: d.defaultPaymentMethod as PaymentMethod,
    color: d.color,
    icon: d.icon,
    active: d.active,
    sortOrder: d.sortOrder,
  }));
}

/**
 * Os lançamentos ficam: a coluna vira nula (ON DELETE SET NULL) e eles
 * continuam no histórico do mês, só sem categoria.
 */
export const deleteBudgetCategory = (scope: PlanScope, input: IdInput) =>
  deleteOwned(scope, scope.container.repos.categories, input, CATEGORY_NOT_FOUND);

const financingSchema = financingFields.extend({
  applyReferenceRate: financingFields.shape.applyReferenceRate.default(false),
  extraAmortizationEffect: financingFields.shape.extraAmortizationEffect.default("SHORTEN_TERM"),
});
export type FinancingInput = z.input<typeof financingSchema>;

export async function saveFinancing(
  scope: PlanScope,
  input: FinancingInput
): Promise<Result<Change<Financing>>> {
  const parsed = parseInput(financingSchema, input);
  if (!parsed.ok) return parsed;

  const d = parsed.value;
  const { container, planId } = scope;
  const before = await container.repos.financings.findByPlan(planId);

  const after: Financing = {
    id: before?.id ?? container.ids.generate(),
    planId,
    name: d.name,
    principal: reais(d.principal),
    termMonths: d.termMonths,
    annualInterest: d.annualInterest,
    system: d.system as AmortizationSystem,
    insuranceMonthly: reais(d.insuranceMonthly),
    firstInstallmentMonth: d.firstInstallmentMonth as YearMonth,
    applyReferenceRate: d.applyReferenceRate,
    extraAmortizationEffect: d.extraAmortizationEffect as ExtraAmortizationEffect,
  };
  await container.repos.financings.save(after);
  return ok({ before, after });
}

const investmentSchema = investmentFields.extend({
  id: idSchema.optional(),
  taxExempt: investmentFields.shape.taxExempt.default(false),
  instruction: investmentFields.shape.instruction.default(null),
});
export type InvestmentInput = z.input<typeof investmentSchema>;

export async function saveInvestment(
  scope: PlanScope,
  input: InvestmentInput
): Promise<Result<Change<Investment>>> {
  const parsed = parseInput(investmentSchema, input);
  if (!parsed.ok) return parsed;

  const d = parsed.value;
  return saveOwned(scope, scope.container.repos.investments, d.id, INVESTMENT_NOT_FOUND, (id) => ({
    id,
    planId: scope.planId,
    name: d.name,
    amount: reais(d.amount),
    maturityDate: d.maturityDate,
    indexer: d.indexer as Indexer,
    indexerValue: d.indexerValue,
    taxExempt: d.taxExempt,
    instruction: d.instruction,
  }));
}

export const deleteInvestment = (scope: PlanScope, input: IdInput) =>
  deleteOwned(scope, scope.container.repos.investments, input, INVESTMENT_NOT_FOUND);

const cashAccountSchema = cashAccountFields.extend({
  id: idSchema.optional(),
  indexer: cashAccountFields.shape.indexer.default(null),
  taxExempt: z.boolean().default(false),
});
export type CashAccountInput = z.input<typeof cashAccountSchema>;

export async function saveCashAccount(
  scope: PlanScope,
  input: CashAccountInput
): Promise<Result<Change<CashAccount>>> {
  const parsed = parseInput(cashAccountSchema, input);
  if (!parsed.ok) return parsed;

  const d = parsed.value;
  return saveOwned(scope, scope.container.repos.cashAccounts, d.id, ACCOUNT_NOT_FOUND, (id) => ({
    id,
    planId: scope.planId,
    name: d.name,
    balance: reais(d.balance),
    indexer: d.indexer as Indexer | null,
    // Sem indexador não existe taxa: guardar um número aqui seria dado morto
    // que reaparece errado no dia em que alguém marcar um indexador.
    indexerValue: d.indexer === null ? 0 : d.indexerValue,
    taxExempt: d.taxExempt,
    checkedOn: d.checkedOn,
  }));
}

export const deleteCashAccount = (scope: PlanScope, input: IdInput) =>
  deleteOwned(scope, scope.container.repos.cashAccounts, input, ACCOUNT_NOT_FOUND);

const yieldSchema = yieldFields.extend({
  accrueInvestments: yieldFields.shape.accrueInvestments.default(true),
});
export type YieldInput = z.input<typeof yieldSchema>;

export async function saveYieldPolicy(
  scope: PlanScope,
  input: YieldInput
): Promise<Result<{ policy: YieldPolicy; accrueInvestments: boolean }>> {
  const parsed = parseInput(yieldSchema, input);
  if (!parsed.ok) return parsed;

  const d = parsed.value;
  const policy: YieldPolicy = {
    planId: scope.planId,
    mode: d.mode as YieldMode,
    manualAnnualNet: d.manualAnnualNet,
    cdiPercent: d.cdiPercent,
    incomeTaxRate: d.incomeTaxRate,
  };
  await scope.container.repos.plans.saveYieldPolicy(policy, d.accrueInvestments);
  return ok({ policy, accrueInvestments: d.accrueInvestments });
}

const reserveSchema = reserveFields.extend({ id: idSchema.optional() });
export type ReserveInput = z.input<typeof reserveSchema>;

/** O índice único é `(plan_id, effective_from)`: o mesmo mês de novo sobrescreve. */
export async function saveReserveTarget(
  scope: PlanScope,
  input: ReserveInput
): Promise<Result<ReserveTarget>> {
  const parsed = parseInput(reserveSchema, input);
  if (!parsed.ok) return parsed;

  const target: ReserveTarget = {
    id: parsed.value.id ?? scope.container.ids.generate(),
    planId: scope.planId,
    effectiveFrom: parsed.value.effectiveFrom as YearMonth,
    months: parsed.value.months,
  };
  await scope.container.repos.plans.saveReserveTarget(target);
  return ok(target);
}

export async function deleteReserveTarget(
  scope: PlanScope,
  input: IdInput
): Promise<Result<Change<ReserveTarget>>> {
  const parsed = parseInput(deleteSchema, input);
  if (!parsed.ok) return parsed;

  const { plans } = scope.container.repos;
  const snapshot = await plans.loadSnapshot(scope.planId);
  const before = snapshot?.reserveTargets.find((target) => target.id === parsed.value.id);
  if (!before) return notFound("Alvo de reserva não encontrado.");

  await plans.deleteReserveTarget(before.id);
  return ok({ before, after: null });
}

const fgtsSchema = fgtsFields.extend({ enabled: z.boolean().default(false) });
export type FgtsInput = z.input<typeof fgtsSchema>;

export async function saveFgtsSettings(
  scope: PlanScope,
  input: FgtsInput
): Promise<Result<FgtsSettings>> {
  const parsed = parseInput(fgtsSchema, input);
  if (!parsed.ok) return parsed;

  const d = parsed.value;
  const settings: FgtsSettings = {
    planId: scope.planId,
    enabled: d.enabled,
    balance: reais(d.balance),
    depositRate: d.depositRate,
    annualYield: d.annualYield,
    withdrawalEveryMonths: d.withdrawalEveryMonths,
    firstWithdrawalMonth: d.firstWithdrawalMonth as YearMonth,
  };
  await scope.container.repos.fgts.save(settings);
  return ok(settings);
}

export type ExtraAmortizationInput = z.input<typeof extraAmortizationFields>;

/**
 * Sem id: o índice único é `(financing_id, month)`, então cadastrar o mesmo mês
 * de novo sobrescreve o valor. É o modelo certo — "a amortização de mar/2027 é
 * R$ X" — e evita o nó de mover uma linha de mês, que colidiria na chave.
 */
export async function saveExtraAmortization(
  scope: PlanScope,
  input: ExtraAmortizationInput
): Promise<Result<Change<ExtraAmortization>>> {
  const parsed = parseInput(extraAmortizationFields, input);
  if (!parsed.ok) return parsed;

  const { financings } = scope.container.repos;
  const financing = await financings.findByPlan(scope.planId);
  if (!financing) return err(new DomainError("NO_FINANCING", "Nenhum financiamento cadastrado."));

  const month = parsed.value.month as YearMonth;
  const extras = await financings.listExtraAmortizations(financing.id);
  const before = extras.find((extra) => extra.month === month) ?? null;
  const after: ExtraAmortization = {
    id: before?.id ?? scope.container.ids.generate(),
    financingId: financing.id,
    month,
    amount: reais(parsed.value.amount),
  };
  await financings.saveExtraAmortization(after);
  return ok({ before, after });
}

export async function deleteExtraAmortization(
  scope: PlanScope,
  input: IdInput
): Promise<Result<Change<ExtraAmortization>>> {
  const parsed = parseInput(deleteSchema, input);
  if (!parsed.ok) return parsed;

  const { financings } = scope.container.repos;
  const financing = await financings.findByPlan(scope.planId);
  // Confere o dono pela lista do PRÓPRIO financiamento do plano: um id vindo do
  // cliente que não esteja aqui não é seu, e não tem o que apagar.
  const extras = financing ? await financings.listExtraAmortizations(financing.id) : [];
  const before = extras.find((extra) => extra.id === parsed.value.id);
  if (!before) return notFound("Amortização não encontrada.");

  await financings.deleteExtraAmortization(before.id);
  return ok({ before, after: null });
}

const savingsBoostSchema = savingsBoostFields.extend({
  endsOn: savingsBoostFields.shape.endsOn.default(null),
});
export type SavingsBoostInput = z.input<typeof savingsBoostSchema>;

/** O conjunto inteiro, porque mudar um reforço encerra ou apaga os vizinhos. */
export interface BoostsChange {
  readonly before: readonly SavingsBoost[];
  readonly after: readonly SavingsBoost[];
}

/** "A partir deste mês, guardo X a mais." Substitui o reforço dali para a frente. */
export async function saveSavingsBoost(
  scope: PlanScope,
  input: SavingsBoostInput
): Promise<Result<BoostsChange>> {
  const parsed = parseInput(savingsBoostSchema, input);
  if (!parsed.ok) return parsed;
  const d = parsed.value;
  if (d.endsOn !== null && d.endsOn < d.startsOn) {
    return err(new InvalidInputError("endsOn: o fim não pode ser antes do início"));
  }

  const { plans } = scope.container.repos;
  const snapshot = await plans.loadSnapshot(scope.planId);
  if (!snapshot) return notFound(PLAN_NOT_FOUND);

  const after = setBoostFrom(
    snapshot.savingsBoosts,
    {
      startsOn: d.startsOn as YearMonth,
      endsOn: d.endsOn as YearMonth | null,
      amount: reais(d.amount),
    },
    { planId: scope.planId, newId: scope.container.ids.generate() }
  );
  await plans.replaceSavingsBoosts(scope.planId, after);
  return ok({ before: snapshot.savingsBoosts, after });
}

export async function deleteSavingsBoost(
  scope: PlanScope,
  input: IdInput
): Promise<Result<Change<SavingsBoost>>> {
  const parsed = parseInput(deleteSchema, input);
  if (!parsed.ok) return parsed;

  // O id vem do cliente: só vale se for um reforço do próprio plano.
  const { plans } = scope.container.repos;
  const snapshot = await plans.loadSnapshot(scope.planId);
  const before = snapshot?.savingsBoosts.find((boost) => boost.id === parsed.value.id);
  if (!snapshot || !before) return notFound("Reforço não encontrado.");

  await plans.replaceSavingsBoosts(
    scope.planId,
    snapshot.savingsBoosts.filter((boost) => boost.id !== before.id)
  );
  return ok({ before, after: null });
}
