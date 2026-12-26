import { z } from "zod";

import {
  resolvePendingGoal,
  type Goal,
  type GoalStatus,
  type PendingGoalResolution,
} from "@/core/domain/goal/goal.entity";
import { reais } from "@/core/domain/shared/money";
import { addMonths, type YearMonth } from "@/core/domain/shared/month";
import { ok, type Result } from "@/core/domain/shared/result";

import { goalFields, idSchema, monthSchema } from "./schemas";
import { notFound, owned, parseInput, type Change, type PlanScope } from "./scope";

const GOAL_NOT_FOUND = "Meta não encontrada.";

const saveSchema = goalFields.extend({
  /** Ausente = meta nova. */
  id: idSchema.optional(),
  targetMonth: monthSchema.nullable().default(null),
  fundingSource: goalFields.shape.fundingSource.default(null),
  note: goalFields.shape.note.default(null),
  status: goalFields.shape.status.default("PLANNED"),
  sortOrder: goalFields.shape.sortOrder.default(0),
});
export type SaveGoalInput = z.input<typeof saveSchema>;

export async function saveGoal(
  scope: PlanScope,
  input: SaveGoalInput
): Promise<Result<Change<Goal>>> {
  const parsed = parseInput(saveSchema, input);
  if (!parsed.ok) return parsed;

  const data = parsed.value;
  const { container, planId } = scope;

  let before: Goal | null = null;
  if (data.id) {
    const existing = owned(await container.repos.goals.findById(data.id), scope, GOAL_NOT_FOUND);
    if (!existing.ok) return existing;
    before = existing.value;
  }

  const after: Goal = {
    id: data.id ?? container.ids.generate(),
    planId,
    name: data.name,
    amount: reais(data.amount),
    targetMonth: data.targetMonth as YearMonth | null,
    fundingSource: data.fundingSource,
    note: data.note,
    status: data.status as GoalStatus,
    sortOrder: data.sortOrder,
  };
  await container.repos.goals.save(after);
  return ok({ before, after });
}

const deleteSchema = z.object({ id: idSchema });
export type IdInput = z.input<typeof deleteSchema>;

export async function deleteGoal(scope: PlanScope, input: IdInput): Promise<Result<Change<Goal>>> {
  const parsed = parseInput(deleteSchema, input);
  if (!parsed.ok) return parsed;

  const { goals } = scope.container.repos;
  const existing = owned(await goals.findById(parsed.value.id), scope, GOAL_NOT_FOUND);
  if (!existing.ok) return existing;

  await goals.delete(existing.value.id);
  return ok({ before: existing.value, after: null });
}

export const resolveGoalSchema = z.object({
  goalId: idSchema,
  month: monthSchema,
  resolution: z
    .enum(["DONE", "CARRY"])
    .describe(
      "DONE = concluída pelo que foi lançado; CARRY = o restante passa para o mês seguinte"
    ),
});
export type ResolveGoalInput = z.input<typeof resolveGoalSchema>;

/**
 * Responde, na virada, por uma meta do mês que não foi paga inteira: concluída
 * com o que foi lançado, ou o restante para o mês seguinte. Sem resposta, a
 * sobra do mês conta o previsto como saído.
 */
export async function resolveGoalAtTurnover(
  scope: PlanScope,
  input: ResolveGoalInput
): Promise<Result<{ before: Goal; after: Goal[] }>> {
  const parsed = parseInput(resolveGoalSchema, input);
  if (!parsed.ok) return parsed;

  const { container, planId } = scope;
  const month = parsed.value.month as YearMonth;

  // O lançado vem do servidor, não do cliente: é ele que decide o valor dividido.
  const closing = await container.useCases.closeMonth.execute({ planId, month });
  if (!closing.ok) return closing;

  const pending = closing.value.pendingGoals.find((entry) => entry.goal.id === parsed.value.goalId);
  if (!pending) return notFound("Essa meta não está pendente neste mês.");

  const after = resolvePendingGoal(
    pending,
    parsed.value.resolution as PendingGoalResolution,
    addMonths(month, 1),
    container.ids.generate()
  );
  for (const goal of after) await container.repos.goals.save(goal);

  return ok({ before: pending.goal, after });
}
