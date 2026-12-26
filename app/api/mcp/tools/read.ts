import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { dateSchema, idSchema, monthSchema } from "@/app/operations/schemas";
import type { PlanScope } from "@/app/operations/scope";
import { pendingTurnover } from "@/core/domain/closing/month-closing.entity";
import {
  SuggestionKind,
  SuggestionStatus,
  type SuggestionChange,
} from "@/core/domain/review/plan-review.entity";
import { addCents, reais, toReais } from "@/core/domain/shared/money";
import {
  addMonths,
  endOfMonthDate,
  monthOfISODate,
  type YearMonth,
} from "@/core/domain/shared/month";
import { DomainError, err, ok } from "@/core/domain/shared/result";
import type { Transaction } from "@/core/domain/transaction/transaction.entity";

import {
  presentAllowance,
  presentBoost,
  presentCashAccount,
  presentCategory,
  presentClosing,
  presentExtraAmortization,
  presentFgts,
  presentFinancing,
  presentGoal,
  presentHeadline,
  presentImpact,
  presentIncome,
  presentInvestment,
  presentMonth,
  presentRecurringItem,
  presentReserveTarget,
  presentSuggestion,
  presentTransaction,
  presentYieldPolicy,
} from "../presenters";
import { defineTool } from "../tool";

const amount = z.number().min(0).max(10_000_000).describe("Valor em reais");

const changeSchema = z.discriminatedUnion("kind", [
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
function toChange(change: z.output<typeof changeSchema>): SuggestionChange {
  if (change.kind === SuggestionKind.SET_CATEGORY_BUDGET) {
    return { ...change, monthlyBudget: reais(change.monthlyBudget) };
  }
  if (change.kind === SuggestionKind.MOVE_GOAL) {
    return { ...change, targetMonth: change.targetMonth as YearMonth | null };
  }
  return { ...change, amount: reais(change.amount) } as SuggestionChange;
}

const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

const total = (entries: readonly Transaction[]) =>
  toReais(addCents(...entries.map((entry) => entry.amount)));

export function registerReadTools(server: McpServer, scope: PlanScope): void {
  const { planId, container } = scope;
  const { useCases, repos, clock } = container;

  defineTool(
    server,
    "get_overview",
    {
      title: "Visão geral do plano",
      description:
        "Comece por aqui. Quanto dá para gastar hoje (dinheiro e VA), como está o mês, mês de quitação, menor caixa, saldos, virada pendente e sugestões da revisão mensal esperando decisão.",
      input: z.object({}),
      access: "read",
    },
    async () => {
      const today = clock.today();
      const month = monthOfISODate(today);
      const [closing, projected, review] = await Promise.all([
        useCases.closeMonth.execute({ planId, month }),
        useCases.getProjection.execute({ planId }),
        useCases.planReview.latest(planId),
      ]);
      if (!closing.ok) return closing;
      if (!projected.ok) return projected;

      const { snapshot, projection } = projected.value;
      const current = closing.value;
      return ok({
        today,
        planName: snapshot.plan.name,
        spendToday: {
          cash: presentAllowance(current.allowance.cash),
          mealCard: presentAllowance(current.allowance.mealCard),
        },
        currentMonth: {
          month,
          variableSpent: toReais(current.variableSpent),
          extraIncome: toReais(current.extraIncome),
          goalSpent: toReais(current.goalSpent),
          mealCardSpent: toReais(current.mealCardSpent),
          leftover: toReais(current.leftover),
          planTarget: toReais(current.planTarget),
          slack: toReais(current.slack),
          onPlan: current.onPlan,
        },
        projection: presentHeadline(projection),
        cashAccounts: snapshot.cashAccounts.map(presentCashAccount),
        pendingTurnover: pendingTurnover(today, snapshot.closings, snapshot.plan.startMonth),
        pendingSuggestions: (review?.suggestions ?? [])
          .filter((suggestion) => suggestion.status === SuggestionStatus.PENDING)
          .map(presentSuggestion),
      });
    }
  );

  defineTool(
    server,
    "get_month",
    {
      title: "Um mês em detalhe",
      description:
        "Orçado × gasto por categoria, contas fixas, VA, metas pendentes, sobra e meta de um mês. Nas categorias, só gasto em dinheiro consome o orçamento; o VA tem controle próprio.",
      input: z.object({
        month: monthSchema.optional().describe("AAAA-MM; padrão = mês atual"),
        includeTransactions: z
          .boolean()
          .optional()
          .describe("Incluir os lançamentos; padrão false"),
      }),
      access: "read",
    },
    async (input) => {
      const month = (input.month ?? monthOfISODate(clock.today())) as YearMonth;
      const [closing, frozen] = await Promise.all([
        useCases.closeMonth.execute({ planId, month }),
        repos.closings.findByMonth(planId, month),
      ]);
      if (!closing.ok) return closing;

      const value = closing.value;
      return ok({
        month,
        frozenClosing: frozen ? presentClosing(frozen) : null,
        income: toReais(value.income),
        extraIncome: toReais(value.extraIncome),
        housing: toReais(value.housing),
        otherFixed: toReais(value.otherFixed),
        variableSpent: toReais(value.variableSpent),
        goalSpent: toReais(value.goalSpent),
        goalCommitted: toReais(value.goalCommitted),
        leftover: toReais(value.leftover),
        planTarget: toReais(value.planTarget),
        savingsBoost: toReais(value.savingsBoost),
        slack: toReais(value.slack),
        onPlan: value.onPlan,
        mealCard: {
          credited: toReais(value.mealCardCredited),
          spent: toReais(value.mealCardSpent),
          remaining: toReais(value.mealCardRemaining),
          overflow: toReais(value.mealCardOverflow),
        },
        categories: value.categories.map((row) => ({
          id: row.category.id,
          name: row.category.name,
          budget: toReais(row.budget),
          spent: toReais(row.spent),
          remaining: toReais(row.remaining),
        })),
        fixedBills: value.fixedBills.map((bill) => ({
          name: bill.item.name,
          amount: toReais(bill.amount),
          dueDay: bill.dueDay,
        })),
        pendingGoals: value.pendingGoals.map((pending) => ({
          goalId: pending.goal.id,
          name: pending.goal.name,
          launched: toReais(pending.launched),
          remaining: toReais(pending.remaining),
        })),
        ...(input.includeTransactions
          ? { transactions: value.transactions.map(presentTransaction) }
          : {}),
      });
    }
  );

  defineTool(
    server,
    "list_transactions",
    {
      title: "Buscar lançamentos",
      description:
        "Lançamentos por período, com filtros e totais. Os totais contam tudo que bateu com o filtro, mesmo quando a lista vem cortada pelo limite.",
      input: z.object({
        from: dateSchema.optional().describe("AAAA-MM-DD; padrão = dia 1º do mês atual"),
        to: dateSchema.optional().describe("AAAA-MM-DD; padrão = fim do mês de hoje"),
        kind: z.enum(["EXPENSE", "EXTRA_INCOME", "GOAL"]).optional(),
        categoryId: idSchema.optional(),
        goalId: idSchema.optional(),
        paymentMethod: z.enum(["MEAL_CARD", "CASH"]).optional(),
        search: z.string().trim().min(1).max(80).optional().describe("Trecho da descrição"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Padrão 200, mais novos primeiro"),
      }),
      access: "read",
    },
    async (input) => {
      const month = monthOfISODate(clock.today());
      const from = input.from ?? `${month}-01`;
      const to = input.to ?? endOfMonthDate(month);
      if (to < from) return err(new DomainError("INVALID_PERIOD", "O fim é antes do início."));

      const [rows, categories] = await Promise.all([
        repos.transactions.listByRange(planId, from, to),
        repos.categories.listByPlan(planId),
      ]);
      const search = input.search ? normalize(input.search) : null;
      const matches = rows.filter(
        (row) =>
          (!input.kind || row.kind === input.kind) &&
          (!input.categoryId || row.categoryId === input.categoryId) &&
          (!input.goalId || row.goalId === input.goalId) &&
          (!input.paymentMethod || row.paymentMethod === input.paymentMethod) &&
          (!search || normalize(row.description).includes(search))
      );

      const names = new Map(categories.map((category) => [category.id, category.name]));
      const expenses = matches.filter((row) => row.kind === "EXPENSE");
      const categoryIds = [...new Set(expenses.map((row) => row.categoryId))];
      const limit = input.limit ?? 200;

      return ok({
        from,
        to,
        count: matches.length,
        truncated: matches.length > limit,
        totals: {
          expensesCash: total(expenses.filter((row) => row.paymentMethod === "CASH")),
          expensesMealCard: total(expenses.filter((row) => row.paymentMethod === "MEAL_CARD")),
          extraIncome: total(matches.filter((row) => row.kind === "EXTRA_INCOME")),
          goals: total(matches.filter((row) => row.kind === "GOAL")),
          byCategory: categoryIds
            .map((id) => ({
              categoryId: id,
              name: id ? (names.get(id) ?? null) : null,
              total: total(expenses.filter((row) => row.categoryId === id)),
            }))
            .sort((a, b) => b.total - a.total),
        },
        transactions: matches.reverse().slice(0, limit).map(presentTransaction),
      });
    }
  );

  defineTool(
    server,
    "get_projection",
    {
      title: "Projeção mês a mês",
      description:
        "A projeção até sete anos à frente: renda, custos, sobra, reserva, caixa de quitação e saldo devedor de cada mês, mais o resumo com o mês de quitação.",
      input: z.object({
        from: monthSchema.optional().describe("AAAA-MM; padrão = começo da projeção"),
        months: z.number().int().min(1).max(84).optional().describe("Quantos meses; padrão 12"),
      }),
      access: "read",
    },
    async (input) => {
      const projected = await useCases.getProjection.execute({ planId });
      if (!projected.ok) return projected;

      const { projection } = projected.value;
      const from = (input.from ?? projection.startMonth) as YearMonth;
      const end = addMonths(from, input.months ?? 12);
      return ok({
        summary: presentHeadline(projection),
        months: projection.months
          .filter((row) => row.month >= from && row.month < end)
          .map(presentMonth),
      });
    }
  );

  defineTool(
    server,
    "list_goals",
    {
      title: "Metas",
      description:
        "Todas as metas, com id, valor, mês, status e quanto sobra em caixa no fim do mês de cada uma. Meta sem mês não entra na conta.",
      input: z.object({}),
      access: "read",
    },
    async () => {
      const projected = await useCases.getProjection.execute({ planId });
      if (!projected.ok) return projected;

      const { snapshot, projection } = projected.value;
      const rows = new Map(projection.months.map((row) => [row.month, row]));
      return ok({
        goals: snapshot.goals.map((goal) => {
          const row = goal.targetMonth ? rows.get(goal.targetMonth) : undefined;
          return {
            ...presentGoal(goal),
            cashAfterTargetMonth: row ? toReais(addCents(row.reserve, row.payoffCash)) : null,
          };
        }),
      });
    }
  );

  defineTool(
    server,
    "get_assumptions",
    {
      title: "Premissas cadastradas",
      description:
        "Tudo o que alimenta o plano, com os ids que as ferramentas de edição pedem: categorias, renda, contas recorrentes, caixinhas, aplicações, financiamento, amortizações, FGTS, reserva, reforços, rendimento e taxas.",
      input: z.object({}),
      access: "read",
    },
    async () => {
      const snapshot = await repos.plans.loadSnapshot(planId);
      if (!snapshot) return err(new DomainError("PLAN_NOT_FOUND", "Plano não encontrado."));

      return ok({
        plan: { name: snapshot.plan.name, startMonth: snapshot.plan.startMonth },
        categories: snapshot.categories.map(presentCategory),
        income: presentIncome(snapshot.income),
        recurringItems: snapshot.recurringItems.map(presentRecurringItem),
        cashAccounts: snapshot.cashAccounts.map(presentCashAccount),
        investments: snapshot.investments.map(presentInvestment),
        financing: snapshot.financing ? presentFinancing(snapshot.financing) : null,
        extraAmortizations: snapshot.extraAmortizations.map(presentExtraAmortization),
        fgts: snapshot.fgts ? presentFgts(snapshot.fgts) : null,
        reserveTargets: snapshot.reserveTargets.map(presentReserveTarget),
        savingsBoosts: snapshot.savingsBoosts.map(presentBoost),
        yieldPolicy: presentYieldPolicy(snapshot.yieldPolicy, snapshot.accrueInvestments),
        rates: snapshot.rates
          ? {
              selicAnnual: snapshot.rates.selicAnnual,
              cdiAnnual: snapshot.rates.cdiAnnual,
              ipcaAnnual: snapshot.rates.ipcaAnnual,
              referenceRateMonthly: snapshot.rates.referenceRateMonthly,
              capturedAt: snapshot.rates.capturedAt.toISOString(),
            }
          : null,
      });
    }
  );

  defineTool(
    server,
    "get_history",
    {
      title: "Histórico",
      description:
        "O que já aconteceu: meses fechados (previsto × realizado), revisões mensais com as sugestões e o que foi decidido, e a evolução das taxas.",
      input: z.object({
        closings: z.number().int().min(1).max(120).optional().describe("Padrão 12"),
        reviews: z.number().int().min(0).max(24).optional().describe("Padrão 3"),
        rates: z.number().int().min(0).max(60).optional().describe("Padrão 8"),
      }),
      access: "read",
    },
    async (input) => {
      const [closings, reviews, rates] = await Promise.all([
        repos.closings.listByPlan(planId),
        useCases.planReview.recent(planId, input.reviews ?? 3),
        repos.marketRates.listRecent(input.rates ?? 8),
      ]);
      return ok({
        closings: [...closings]
          .sort((a, b) => (a.month < b.month ? 1 : -1))
          .slice(0, input.closings ?? 12)
          .map(presentClosing),
        reviews: reviews.map(({ review, suggestions }) => ({
          month: review.month,
          createdAt: review.createdAt.toISOString(),
          summary: review.summary,
          suggestions: suggestions.map(presentSuggestion),
        })),
        rates: rates.map((snapshot) => ({
          capturedAt: snapshot.capturedAt.toISOString(),
          selicAnnual: snapshot.selicAnnual,
          cdiAnnual: snapshot.cdiAnnual,
          ipcaAnnual: snapshot.ipcaAnnual,
          referenceRateMonthly: snapshot.referenceRateMonthly,
        })),
      });
    }
  );

  defineTool(
    server,
    "simulate_changes",
    {
      title: "Simular mudanças",
      description:
        "Testa até 10 mudanças juntas no motor de projeção, SEM gravar: mês de quitação e menor caixa, antes e depois. Use para qualquer pergunta do tipo 'e se'.",
      input: z.object({ changes: z.array(changeSchema).min(1).max(10) }),
      access: "read",
    },
    async (input) => {
      const result = await useCases.planReview.simulate(planId, input.changes.map(toChange));
      return result.ok ? ok(presentImpact(result.value)) : result;
    }
  );
}
