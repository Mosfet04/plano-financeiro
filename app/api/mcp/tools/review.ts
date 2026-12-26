import { z } from "zod";

import type { PlanScope } from "@/app/operations/scope";
import { SuggestionKind } from "@/core/domain/review/plan-review.entity";
import { ok } from "@/core/domain/shared/result";

import { changeSchema, toChange } from "../changes";
import { presentSuggestion } from "../presenters";
import { defineTool, type ToolHost } from "../tool";

const suggestedChange = z.union([
  changeSchema,
  z.strictObject({ kind: z.literal(SuggestionKind.NOTE) }),
]);

export function registerReviewTools(host: ToolHost, scope: PlanScope): void {
  defineTool(
    host,
    "submit_review",
    {
      title: "Entregar a revisão mensal",
      description:
        "Grava o resumo e até 8 sugestões, que aparecem no /resumo para a pessoa aplicar ou recusar. Não muda o plano. O impacto de cada sugestão é medido pelo servidor. Entregar de novo substitui as sugestões pendentes da anterior.",
      input: z.object({
        summary: z.string().trim().min(1).max(4000),
        suggestions: z
          .array(
            z.strictObject({
              title: z.string().trim().min(1).max(120),
              rationale: z.string().trim().min(1).max(1500),
              change: suggestedChange,
            })
          )
          .max(8),
      }),
      access: "review",
    },
    async (input) => {
      const submitted = await scope.container.useCases.planReview.submit({
        planId: scope.planId,
        summary: input.summary,
        suggestions: input.suggestions.map((suggestion) => ({
          title: suggestion.title,
          rationale: suggestion.rationale,
          change:
            suggestion.change.kind === SuggestionKind.NOTE
              ? { kind: SuggestionKind.NOTE }
              : toChange(suggestion.change),
        })),
      });
      return submitted.ok
        ? ok({
            submitted: true,
            month: submitted.value.review.month,
            suggestions: submitted.value.suggestions.map(presentSuggestion),
          })
        : submitted;
    }
  );
}
