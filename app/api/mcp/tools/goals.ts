import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import {
  deleteGoal,
  resolveGoalAtTurnover,
  resolveGoalSchema,
  saveGoal,
  type SaveGoalInput,
} from "@/app/operations/goals";
import { goalFields, idSchema } from "@/app/operations/schemas";
import { owned, type PlanScope } from "@/app/operations/scope";
import { ok } from "@/core/domain/shared/result";

import { presentGoal } from "../presenters";
import { defined, defineTool, withImpact } from "../tool";

/** Item novo vai para o fim da lista, como nos formulários do app. */
export const LAST_IN_LIST = 99;

export function registerGoalTools(server: McpServer, scope: PlanScope): void {
  defineTool(
    server,
    "save_goal",
    {
      title: "Criar ou editar meta",
      description:
        "Sem id cria (name e amount obrigatórios); com id muda só os campos enviados. Meta com mês entra na projeção como gasto único. Devolve antes, depois e o impacto na quitação.",
      input: goalFields.partial().extend({ id: idSchema.optional() }),
      access: "write",
    },
    async (input) => {
      let base: object = { sortOrder: LAST_IN_LIST };
      if (input.id) {
        const existing = owned(
          await scope.container.repos.goals.findById(input.id),
          scope,
          "Meta não encontrada."
        );
        if (!existing.ok) return existing;
        base = presentGoal(existing.value);
      }

      const saved = await withImpact(scope, () =>
        saveGoal(scope, { ...base, ...defined(input) } as SaveGoalInput)
      );
      if (!saved.ok) return saved;
      const { before, after } = saved.value.value;
      return ok({
        before: before && presentGoal(before),
        after: after && presentGoal(after),
        impact: saved.value.impact,
      });
    }
  );

  defineTool(
    server,
    "delete_goal",
    {
      title: "Apagar meta",
      description:
        "Apaga a meta; os pagamentos já lançados ficam, sem o vínculo. Para uma meta paga, use save_goal com status DONE; para uma desistência, CANCELLED.",
      input: z.object({ id: idSchema }),
      access: "write",
    },
    async (input) => {
      const deleted = await withImpact(scope, () => deleteGoal(scope, input));
      if (!deleted.ok) return deleted;
      const { before } = deleted.value.value;
      return ok({ deleted: before && presentGoal(before), impact: deleted.value.impact });
    }
  );

  defineTool(
    server,
    "resolve_pending_goal",
    {
      title: "Resolver meta pendente na virada",
      description:
        "Para uma meta do mês que não foi paga inteira (pendingGoals em get_month): DONE conclui pelo que foi lançado, CARRY passa o restante para o mês seguinte. Faça antes de settle_month.",
      input: resolveGoalSchema,
      access: "write",
    },
    async (input) => {
      const resolved = await resolveGoalAtTurnover(scope, input);
      return resolved.ok
        ? ok({
            before: presentGoal(resolved.value.before),
            after: resolved.value.after.map(presentGoal),
          })
        : resolved;
    }
  );
}
