import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { previewTurnover, reopenMonth, settleMonth } from "@/app/operations/closing";
import { idSchema, monthSchema, turnoverFields } from "@/app/operations/schemas";
import type { PlanScope } from "@/app/operations/scope";
import type { ProjectionHeadline } from "@/core/application/use-cases/settle-month.use-case";
import { toReais } from "@/core/domain/shared/money";
import type { YearMonth } from "@/core/domain/shared/month";
import { ok } from "@/core/domain/shared/result";

import {
  presentCashAccount,
  presentClosing,
  presentInvestment,
  presentSuggestion,
} from "../presenters";
import { defineTool, withImpact } from "../tool";

const presentSettlement = (headline: ProjectionHeadline) => ({
  startMonth: headline.startMonth,
  openingCash: toReais(headline.openingCash),
  payoffMonth: headline.payoffMonth,
  minCash: toReais(headline.minCash),
  minCashMonth: headline.minCashMonth,
});

export function registerClosingTools(server: McpServer, scope: PlanScope): void {
  const { container, planId } = scope;

  defineTool(
    server,
    "preview_month_turnover",
    {
      title: "Preparar a virada do mês (sem gravar)",
      description:
        "Sem balances: como o mês foi, metas pendentes e o saldo esperado de cada conta, para a pessoa conferir nos bancos. Com balances: quitação e menor caixa antes e depois. Não grava.",
      input: turnoverFields.partial().extend({ month: monthSchema }),
      access: "read",
    },
    async (input) => {
      const { balances } = input;
      if (balances) {
        const preview = await previewTurnover(scope, { ...input, balances });
        return preview.ok
          ? ok({
              saved: false,
              before: presentSettlement(preview.value.before),
              after: presentSettlement(preview.value.after),
            })
          : preview;
      }

      const review = await container.useCases.settleMonth.review({
        planId,
        month: input.month as YearMonth,
      });
      if (!review.ok) return review;

      const value = review.value;
      return ok({
        saved: false,
        month: value.month,
        checkedOn: value.checkedOn,
        leftover: toReais(value.summary.leftover),
        planTarget: toReais(value.summary.planTarget),
        slack: toReais(value.summary.slack),
        pendingGoals: value.summary.pendingGoals.map((pending) => ({
          goalId: pending.goal.id,
          name: pending.goal.name,
          launched: toReais(pending.launched),
          remaining: toReais(pending.remaining),
        })),
        accounts: value.accounts.map((row) => ({
          ...presentCashAccount(row.account),
          estimatedYield: toReais(row.estimatedYield),
          expectedBeforeLeftover: toReais(row.expected),
        })),
        maturedInvestments: value.maturedInvestments.map(presentInvestment),
        fgtsBalance: value.fgts ? toReais(value.fgts.balance) : null,
        existingClosing: value.existing ? presentClosing(value.existing) : null,
      });
    }
  );

  defineTool(
    server,
    "settle_month",
    {
      title: "Fazer a virada do mês",
      description:
        "Fecha o mês: congela a sobra, grava o saldo de TODAS as contas com a data de hoje e retira as aplicações resgatadas. Só depois de preview_month_turnover e do ok. Os saldos têm de vir da pessoa ou de um print dela, nunca da estimativa.",
      input: turnoverFields.partial().required({ month: true, balances: true }),
      access: "write",
    },
    async (input) => {
      // As contas de antes vão na resposta: a virada sobrescreve os saldos.
      const previous = await container.repos.cashAccounts.listByPlan(planId);
      const settled = await withImpact(scope, () => settleMonth(scope, input));
      if (!settled.ok) return settled;
      return ok({
        closing: presentClosing(settled.value.value),
        previousAccounts: previous.map(presentCashAccount),
        impact: settled.value.impact,
      });
    }
  );

  defineTool(
    server,
    "reopen_month",
    {
      title: "Reabrir mês fechado",
      description:
        "Apaga o fechamento de um mês, que volta para a projeção. Não devolve os saldos antigos nem as aplicações resgatadas na virada.",
      input: z.object({ month: monthSchema }),
      access: "write",
    },
    async (input) => {
      const reopened = await withImpact(scope, () => reopenMonth(scope, input));
      return reopened.ok
        ? ok({ reopened: presentClosing(reopened.value.value), impact: reopened.value.impact })
        : reopened;
    }
  );

  defineTool(
    server,
    "decide_suggestion",
    {
      title: "Aplicar ou recusar sugestão",
      description:
        "Decide uma sugestão pendente da revisão mensal (pendingSuggestions em get_overview). accept true aplica a mudança no plano; false só registra a recusa. A decisão é da pessoa, nunca sua.",
      input: z.object({ id: idSchema, accept: z.boolean() }),
      access: "write",
    },
    async (input) => {
      const decided = await withImpact(scope, () =>
        container.useCases.planReview.decide(planId, input.id, input.accept)
      );
      return decided.ok
        ? ok({ suggestion: presentSuggestion(decided.value.value), impact: decided.value.impact })
        : decided;
    }
  );
}
