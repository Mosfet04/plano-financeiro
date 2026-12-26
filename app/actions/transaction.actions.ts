"use server";

import { revalidatePath } from "next/cache";

import * as operations from "@/app/operations/transactions";
import { monthOfISODate } from "@/core/domain/shared/month";

import { failure, resolvePlanContext, runOperation, unauthorized } from "./plan-context";

function revalidateMonth() {
  revalidatePath("/mes");
  revalidatePath("/resumo");
}

export async function createTransaction(input: operations.TransactionInput) {
  const ctx = await resolvePlanContext();
  if (!ctx) return unauthorized;

  const result = await operations.recordTransactions(ctx, [input], { allowDuplicate: null });
  if (!result.ok) return failure(result.error);

  const month = monthOfISODate(result.value.transactions[0]!.date);
  const [moved] = result.value.movedGoals;
  if (moved) {
    revalidatePath("/metas");
    revalidatePath("/projecao");
  }
  revalidateMonth();
  return { ok: true as const, month, movedGoal: moved ? { name: moved.name, month } : null };
}

export async function deleteTransaction(input: { id: string }) {
  return runOperation(operations.deleteTransactions, { ids: [input?.id] }, revalidateMonth);
}

/** Troca a fonte (Dinheiro ↔ VA) de um gasto já lançado. */
export async function setTransactionPaymentMethod(
  input: Parameters<typeof operations.setPaymentMethod>[1]
) {
  return runOperation(operations.setPaymentMethod, input, revalidateMonth);
}
