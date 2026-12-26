"use server";

import { revalidatePath } from "next/cache";

import * as operations from "@/app/operations/goals";

import { runOperation } from "./plan-context";

function revalidateGoals() {
  revalidatePath("/metas");
  revalidatePath("/projecao");
  revalidatePath("/resumo");
}

export async function saveGoal(input: operations.SaveGoalInput) {
  return runOperation(operations.saveGoal, input, revalidateGoals);
}

export async function deleteGoal(input: operations.IdInput) {
  return runOperation(operations.deleteGoal, input, revalidateGoals);
}

/** Responde, na virada, por uma meta do mês que não foi paga inteira. */
export async function resolveGoalAtTurnover(input: operations.ResolveGoalInput) {
  return runOperation(operations.resolveGoalAtTurnover, input, () => {
    revalidatePath("/mes");
    revalidatePath("/mes/virada");
    revalidateGoals();
  });
}
