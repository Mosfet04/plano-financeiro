import { z } from "zod";

import type {
  SettleMonthInput,
  SettlementPreview,
} from "@/core/application/use-cases/settle-month.use-case";
import type { MonthClosing } from "@/core/domain/closing/month-closing.entity";
import { reais } from "@/core/domain/shared/money";
import type { YearMonth } from "@/core/domain/shared/month";
import { ok, type Result } from "@/core/domain/shared/result";

import { monthSchema, turnoverFields } from "./schemas";
import { owned, parseInput, type PlanScope } from "./scope";

const turnoverSchema = turnoverFields.extend({
  redeemedInvestmentIds: turnoverFields.shape.redeemedInvestmentIds.default([]),
  fgtsBalance: turnoverFields.shape.fgtsBalance.default(null),
  note: turnoverFields.shape.note.default(null),
});
export type TurnoverInput = z.input<typeof turnoverSchema>;

/** Os ids das contas e aplicações vêm do cliente: o caso de uso confere o dono. */
function toInput(planId: string, data: z.output<typeof turnoverSchema>): SettleMonthInput {
  return {
    planId,
    month: data.month as YearMonth,
    balances: data.balances.map((entry) => ({
      accountId: entry.accountId,
      balance: reais(entry.balance),
    })),
    redeemedInvestmentIds: data.redeemedInvestmentIds,
    fgtsBalance: data.fgtsBalance === null ? null : reais(data.fgtsBalance),
    note: data.note || null,
  };
}

/** Quitação e menor caixa antes e depois da virada, sem gravar nada. */
export async function previewTurnover(
  scope: PlanScope,
  input: TurnoverInput
): Promise<Result<SettlementPreview>> {
  const parsed = parseInput(turnoverSchema, input);
  if (!parsed.ok) return parsed;
  return scope.container.useCases.settleMonth.preview(toInput(scope.planId, parsed.value));
}

export async function settleMonth(
  scope: PlanScope,
  input: TurnoverInput
): Promise<Result<MonthClosing>> {
  const parsed = parseInput(turnoverSchema, input);
  if (!parsed.ok) return parsed;
  return scope.container.useCases.settleMonth.execute(toInput(scope.planId, parsed.value));
}

const reopenSchema = z.object({ month: monthSchema });
export type ReopenInput = z.input<typeof reopenSchema>;

export async function reopenMonth(
  scope: PlanScope,
  input: ReopenInput
): Promise<Result<MonthClosing>> {
  const parsed = parseInput(reopenSchema, input);
  if (!parsed.ok) return parsed;

  const { closings } = scope.container.repos;
  const existing = owned(
    await closings.findByMonth(scope.planId, parsed.value.month as YearMonth),
    scope,
    "Esse mês não está fechado."
  );
  if (!existing.ok) return existing;

  await closings.delete(existing.value.id);
  return ok(existing.value);
}
