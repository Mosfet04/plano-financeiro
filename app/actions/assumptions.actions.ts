"use server";

import { revalidatePath } from "next/cache";

import * as operations from "@/app/operations/assumptions";

import { runOperation } from "./plan-context";

/** Toda alteração de premissa muda a projeção — revalida as telas que a mostram. */
function revalidateProjection() {
  revalidatePath("/premissas");
  revalidatePath("/projecao");
  revalidatePath("/resumo");
  revalidatePath("/mes");
}

export async function saveIncomeSettings(input: operations.IncomeInput) {
  return runOperation(operations.saveIncomeSettings, input, revalidateProjection);
}

export async function saveRecurringItem(input: operations.RecurringItemInput) {
  return runOperation(operations.saveRecurringItem, input, revalidateProjection);
}

export async function deleteRecurringItem(input: operations.IdInput) {
  return runOperation(operations.deleteRecurringItem, input, revalidateProjection);
}

export async function saveBudgetCategory(input: operations.CategoryInput) {
  return runOperation(operations.saveBudgetCategory, input, revalidateProjection);
}

export async function deleteBudgetCategory(input: operations.IdInput) {
  return runOperation(operations.deleteBudgetCategory, input, revalidateProjection);
}

export async function saveFinancing(input: operations.FinancingInput) {
  return runOperation(operations.saveFinancing, input, revalidateProjection);
}

export async function saveInvestment(input: operations.InvestmentInput) {
  return runOperation(operations.saveInvestment, input, revalidateProjection);
}

export async function deleteInvestment(input: operations.IdInput) {
  return runOperation(operations.deleteInvestment, input, revalidateProjection);
}

export async function saveCashAccount(input: operations.CashAccountInput) {
  return runOperation(operations.saveCashAccount, input, revalidateProjection);
}

export async function deleteCashAccount(input: operations.IdInput) {
  return runOperation(operations.deleteCashAccount, input, revalidateProjection);
}

export async function saveExtraAmortization(input: operations.ExtraAmortizationInput) {
  return runOperation(operations.saveExtraAmortization, input, revalidateProjection);
}

export async function deleteExtraAmortization(input: operations.IdInput) {
  return runOperation(operations.deleteExtraAmortization, input, revalidateProjection);
}

export async function saveYieldPolicy(input: operations.YieldInput) {
  return runOperation(operations.saveYieldPolicy, input, revalidateProjection);
}

export async function saveReserveTarget(input: operations.ReserveInput) {
  return runOperation(operations.saveReserveTarget, input, revalidateProjection);
}

export async function saveFgtsSettings(input: operations.FgtsInput) {
  return runOperation(operations.saveFgtsSettings, input, revalidateProjection);
}

/** "A partir deste mês, guardo X a mais." Substitui o reforço dali para a frente. */
export async function saveSavingsBoost(input: operations.SavingsBoostInput) {
  return runOperation(operations.saveSavingsBoost, input, revalidateProjection);
}

export async function deleteSavingsBoost(input: operations.IdInput) {
  return runOperation(operations.deleteSavingsBoost, input, revalidateProjection);
}
