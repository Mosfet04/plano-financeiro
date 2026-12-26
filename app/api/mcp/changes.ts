import { z } from "zod";

import { idSchema, monthSchema } from "@/app/operations/schemas";
import { SuggestionKind, type SuggestionChange } from "@/core/domain/review/plan-review.entity";
import { reais } from "@/core/domain/shared/money";
import type { YearMonth } from "@/core/domain/shared/month";

const amount = z.number().min(0).max(10_000_000).describe("Valor em reais");

/** As alavancas que mudam a conta — as mesmas da revisão mensal. */
export const changeSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal(SuggestionKind.SET_CATEGORY_BUDGET),
    categoryId: idSchema,
    monthlyBudget: amount,
  }),
  z.strictObject({
    kind: z.literal(SuggestionKind.MOVE_GOAL),
    goalId: idSchema,
    targetMonth: monthSchema.nullable(),
  }),
  z.strictObject({
    kind: z.literal(SuggestionKind.SET_GOAL_AMOUNT),
    goalId: idSchema,
    amount,
  }),
  z.strictObject({
    kind: z.literal(SuggestionKind.SET_SAVINGS_BOOST),
    startsOn: monthSchema,
    endsOn: monthSchema.nullable(),
    amount,
  }),
  z.strictObject({
    kind: z.literal(SuggestionKind.ADD_EXTRA_AMORTIZATION),
    month: monthSchema,
    amount,
  }),
]);

/** Da borda para o domínio: aqui os reais viram `Cents` e os textos, `YearMonth`. */
export function toChange(change: z.output<typeof changeSchema>): SuggestionChange {
  if (change.kind === SuggestionKind.SET_CATEGORY_BUDGET) {
    return { ...change, monthlyBudget: reais(change.monthlyBudget) };
  }
  if (change.kind === SuggestionKind.MOVE_GOAL) {
    return { ...change, targetMonth: change.targetMonth as YearMonth | null };
  }
  return { ...change, amount: reais(change.amount) } as SuggestionChange;
}
