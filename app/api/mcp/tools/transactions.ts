import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { idSchema, transactionFields } from "@/app/operations/schemas";
import type { PlanScope } from "@/app/operations/scope";
import {
  deleteTransactions,
  MAX_BATCH,
  prepareTransactions,
  recordTransactions,
  updateTransaction,
  type PreparedBatch,
} from "@/app/operations/transactions";
import type { Goal } from "@/core/domain/goal/goal.entity";
import { daysBetweenDates, formatMonth, monthOfISODate } from "@/core/domain/shared/month";
import { ok } from "@/core/domain/shared/result";
import type { Transaction } from "@/core/domain/transaction/transaction.entity";

import { presentAllowance, presentTransaction } from "../presenters";
import { closedMonthWarnings, defineTool } from "../tool";

/** Data mais velha que isto costuma ser ano lido errado num print. */
const OLD_DAYS = 60;

const entryInput = transactionFields
  .partial({ kind: true, categoryId: true, goalId: true, paymentMethod: true })
  .strict();

const movedGoalWarnings = (goals: readonly Goal[]) =>
  goals.map(
    (goal) =>
      `A meta "${goal.name}" passa para ${goal.targetMonth ? formatMonth(goal.targetMonth) : "sem mês"}, o mês do pagamento.`
  );

export function registerTransactionTools(server: McpServer, scope: PlanScope): void {
  const { container, planId } = scope;

  async function batchWarnings(batch: PreparedBatch): Promise<string[]> {
    const today = container.clock.today();
    const categories = await container.repos.categories.listByPlan(planId);
    const inactive = new Map(
      categories.filter((category) => !category.active).map((category) => [category.id, category])
    );

    const perEntry = batch.transactions.flatMap((entry, index) => {
      const label = `Lançamento ${index + 1} ("${entry.description}")`;
      const age = daysBetweenDates(entry.date, today);
      const category = entry.categoryId ? inactive.get(entry.categoryId) : undefined;
      return [
        ...(age < 0 ? [`${label}: a data ${entry.date} está no futuro.`] : []),
        ...(age > OLD_DAYS ? [`${label}: a data ${entry.date} é antiga. Confira o ano.`] : []),
        ...(category ? [`${label}: a categoria ${category.name} está desativada.`] : []),
      ];
    });
    const months = batch.transactions.map((entry) => monthOfISODate(entry.date));
    return [
      ...perEntry,
      ...movedGoalWarnings(batch.movedGoals),
      ...(await closedMonthWarnings(scope, months)),
    ];
  }

  async function spendToday() {
    const month = monthOfISODate(container.clock.today());
    const closing = await container.useCases.closeMonth.execute({ planId, month });
    if (!closing.ok) return null;
    return {
      cash: presentAllowance(closing.value.allowance.cash),
      mealCard: presentAllowance(closing.value.allowance.mealCard),
    };
  }

  defineTool(
    server,
    "preview_transactions",
    {
      title: "Conferir lançamentos (sem gravar)",
      description:
        "Valida uma lista de lançamentos SEM gravar e aponta possíveis repetidos, datas estranhas, metas que mudariam de mês e meses fechados. Sempre chame antes de create_transactions e mostre o resultado.",
      input: z.object({ transactions: z.array(entryInput).min(1).max(MAX_BATCH) }),
      access: "read",
    },
    async (input) => {
      const prepared = await prepareTransactions(scope, input.transactions, {
        checkDuplicates: true,
      });
      if (!prepared.ok) return prepared;

      const categories = await container.repos.categories.listByPlan(planId);
      const names = new Map(categories.map((category) => [category.id, category.name]));
      return ok({
        saved: false,
        transactions: prepared.value.transactions.map((entry, index) => ({
          position: index + 1,
          ...presentTransaction(entry),
          // O id só passa a valer quando grava; mostrar agora convidaria a usá-lo.
          id: undefined,
          categoryName: entry.categoryId ? (names.get(entry.categoryId) ?? null) : null,
        })),
        possibleDuplicates: prepared.value.duplicates.map((match) => ({
          position: match.index + 1,
          certainty: match.exact ? "mesma data e valor" : "mesmo valor, data próxima",
          existing: match.existing ? presentTransaction(match.existing) : null,
          sameAsPosition: match.sameBatchIndex === null ? null : match.sameBatchIndex + 1,
        })),
        warnings: await batchWarnings(prepared.value),
      });
    }
  );

  defineTool(
    server,
    "create_transactions",
    {
      title: "Lançar gastos e entradas",
      description:
        "Grava até 50 lançamentos, tudo ou nada. Só chame depois de preview_transactions e do ok da pessoa. Recusa o lote se algum item tiver a mesma data, valor e tipo de um que já existe; allowDuplicate libera o item, só quando a pessoa confirmar que são gastos diferentes.",
      input: z.object({
        transactions: z
          .array(entryInput.extend({ allowDuplicate: z.boolean().optional() }).strict())
          .min(1)
          .max(MAX_BATCH),
      }),
      access: "write",
    },
    async (input) => {
      const recorded = await recordTransactions(scope, input.transactions, {
        allowDuplicate: input.transactions.map((entry) => entry.allowDuplicate ?? false),
      });
      if (!recorded.ok) return recorded;

      return ok({
        saved: true,
        transactions: recorded.value.transactions.map(presentTransaction),
        warnings: await batchWarnings(recorded.value),
        spendToday: await spendToday(),
      });
    }
  );

  defineTool(
    server,
    "update_transaction",
    {
      title: "Corrigir lançamento",
      description:
        "Muda um lançamento existente. Mande o id e só os campos que mudam. Devolve o antes e o depois.",
      input: transactionFields.partial().extend({ id: idSchema }),
      access: "write",
    },
    async (input) => {
      const updated = await updateTransaction(scope, input);
      if (!updated.ok) return updated;

      const { before, after, movedGoals } = updated.value;
      return ok({
        before: presentTransaction(before),
        after: presentTransaction(after),
        warnings: [
          ...movedGoalWarnings(movedGoals),
          ...(await closedMonthWarnings(scope, monthsOf([before, after]))),
        ],
      });
    }
  );

  defineTool(
    server,
    "delete_transactions",
    {
      title: "Apagar lançamentos",
      description:
        "Apaga até 50 lançamentos pelo id, todos ou nenhum. Mostre quais são e espere o ok. Devolve os lançamentos apagados, para dar para recriar.",
      input: z.object({ ids: z.array(idSchema).min(1).max(MAX_BATCH) }),
      access: "write",
    },
    async (input) => {
      const deleted = await deleteTransactions(scope, input);
      if (!deleted.ok) return deleted;

      return ok({
        deleted: deleted.value.map(presentTransaction),
        warnings: await closedMonthWarnings(scope, monthsOf(deleted.value)),
      });
    }
  );
}

const monthsOf = (entries: readonly Transaction[]) =>
  entries.map((entry) => monthOfISODate(entry.date));
