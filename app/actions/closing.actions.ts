"use server";

import { revalidatePath } from "next/cache";

import * as operations from "@/app/operations/closing";

import { failure, resolvePlanContext, runOperation, unauthorized } from "./plan-context";

/** Fechar ou reabrir um mês move o começo da projeção — revalida tudo que a mostra. */
function revalidateAll() {
  revalidatePath("/mes");
  revalidatePath("/resumo");
  revalidatePath("/projecao");
  revalidatePath("/premissas");
}

/** Quitação e menor caixa antes e depois da virada, sem gravar nada. */
export async function previewTurnover(input: operations.TurnoverInput) {
  const ctx = await resolvePlanContext();
  if (!ctx) return unauthorized;

  const result = await operations.previewTurnover(ctx, input);
  return result.ok ? { ok: true as const, value: result.value } : failure(result.error);
}

export async function settleMonth(input: operations.TurnoverInput) {
  return runOperation(operations.settleMonth, input, revalidateAll);
}

export async function reopenMonth(input: operations.ReopenInput) {
  return runOperation(operations.reopenMonth, input, revalidateAll);
}
