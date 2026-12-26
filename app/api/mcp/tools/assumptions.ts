import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import * as operations from "@/app/operations/assumptions";
import {
  cashAccountFields,
  categoryFields,
  extraAmortizationFields,
  fgtsFields,
  financingFields,
  idSchema,
  incomeFields,
  investmentFields,
  recurringItemFields,
  reserveFields,
  savingsBoostFields,
  yieldFields,
} from "@/app/operations/schemas";
import { InvalidInputError, owned, type Change, type PlanScope } from "@/app/operations/scope";
import type { PlanSnapshot } from "@/core/domain/plan/plan-snapshot";
import { DomainError, err, ok, type Result } from "@/core/domain/shared/result";

import {
  presentBoost,
  presentCashAccount,
  presentCategory,
  presentExtraAmortization,
  presentFgts,
  presentFinancing,
  presentIncome,
  presentInvestment,
  presentRecurringItem,
  presentReserveTarget,
  presentYieldPolicy,
} from "../presenters";
import { defined, defineTool, withImpact } from "../tool";
import { LAST_IN_LIST } from "./goals";

const PARTIAL =
  "Sem id cria; com id muda só os campos enviados. Devolve antes, depois e o impacto na quitação.";
const SINGLE = "Muda só os campos enviados. Devolve antes, depois e o impacto na quitação.";

interface Preparation {
  /** Valores que só entram se a pessoa não mandou o campo. */
  readonly extra?: object;
  readonly warnings?: readonly string[];
  readonly problem?: string;
}

/**
 * A taxa só faz sentido com o indexador dela: trocar "103% do CDI" por
 * prefixado sem mandar a taxa nova viraria 103% ao ano.
 */
const indexerProblem = (patch: Record<string, unknown>): string | undefined =>
  patch.indexer && patch.indexerValue === undefined
    ? "indexerValue: mande a taxa junto com o indexador"
    : undefined;

/** O antes de uma linha única por plano, que não tem repositório de leitura própria. */
type FromSnapshot = (snapshot: PlanSnapshot) => object | null;

export function registerAssumptionTools(server: McpServer, scope: PlanScope): void {
  const { container, planId } = scope;
  const { repos } = container;

  /** Item de lista: cria com os padrões, ou edita por cima do que existe. */
  function defineItemTool<Schema extends z.ZodObject, Row extends { planId: string }>(
    name: string,
    config: { title: string; description: string; fields: Schema; notFound: string },
    find: (id: string) => Promise<Row | null>,
    present: (row: Row) => object,
    save: (input: never) => Promise<Result<Change<Row>>>,
    prepare: (patch: Record<string, unknown>) => Preparation = () => ({})
  ) {
    defineTool(
      server,
      name,
      {
        title: config.title,
        description: `${config.description} ${PARTIAL}`,
        input: config.fields.partial().extend({ id: idSchema.optional() }),
        access: "write",
      },
      async (input) => {
        const patch = defined(input as object);
        const { extra = {}, warnings = [], problem } = prepare(patch);
        if (problem) return err(new InvalidInputError(problem));

        let base: object = { sortOrder: LAST_IN_LIST };
        if (patch.id) {
          const existing = owned(await find(patch.id as string), scope, config.notFound);
          if (!existing.ok) return existing;
          base = present(existing.value);
        }

        const saved = await withImpact(scope, () => save({ ...base, ...extra, ...patch } as never));
        if (!saved.ok) return saved;
        const { before, after } = saved.value.value;
        return ok({
          before: before && present(before),
          after: after && present(after),
          impact: saved.value.impact,
          warnings,
        });
      }
    );
  }

  /** Configuração única do plano: sempre edita por cima do que existe. */
  function defineSettingsTool<Schema extends z.ZodObject>(
    name: string,
    config: { title: string; description: string; fields: Schema },
    current: FromSnapshot,
    save: (input: never) => Promise<Result<unknown>>
  ) {
    defineTool(
      server,
      name,
      {
        title: config.title,
        description: `${config.description} ${SINGLE}`,
        input: config.fields.partial(),
        access: "write",
      },
      async (input) => {
        const snapshot = await repos.plans.loadSnapshot(planId);
        if (!snapshot) return err(new DomainError("PLAN_NOT_FOUND", "Plano não encontrado."));

        const before = current(snapshot);
        const next = { ...before, ...defined(input as object) };
        const saved = await withImpact(scope, () => save(next as never));
        return saved.ok ? ok({ before, after: next, impact: saved.value.impact }) : saved;
      }
    );
  }

  defineItemTool(
    "save_category",
    {
      title: "Criar ou editar categoria",
      description: "Categoria do orçamento variável, com o orçamento mensal.",
      fields: categoryFields,
      notFound: "Categoria não encontrada.",
    },
    (id) => repos.categories.findById(id),
    presentCategory,
    (input) => operations.saveBudgetCategory(scope, input)
  );

  defineItemTool(
    "save_recurring_item",
    {
      title: "Criar ou editar conta recorrente",
      description:
        "Conta fixa ou entrada mensal com vigência. Para encerrar, use endsOn em vez de apagar: o histórico continua certo.",
      fields: recurringItemFields,
      notFound: "Conta recorrente não encontrada.",
    },
    (id) => repos.recurringItems.findById(id),
    presentRecurringItem,
    (input) => operations.saveRecurringItem(scope, input)
  );

  defineItemTool(
    "save_cash_account",
    {
      title: "Criar ou editar conta de caixa",
      description:
        "Conta corrente, caixinha ou cofrinho. Mudar o saldo sem mandar checkedOn marca como conferido hoje. Para a conferência mensal de saldos, use settle_month.",
      fields: cashAccountFields,
      notFound: "Conta de caixa não encontrada.",
    },
    (id) => repos.cashAccounts.findById(id),
    presentCashAccount,
    (input) => operations.saveCashAccount(scope, input),
    (patch) => {
      const touchesBalance = patch.balance !== undefined || patch.checkedOn !== undefined;
      return {
        problem: indexerProblem(patch),
        extra: {
          ...(patch.id ? {} : { indexerValue: 0 }),
          ...(touchesBalance ? { checkedOn: container.clock.today() } : {}),
        },
        warnings: touchesBalance
          ? [
              "Saldo conferido fora da virada: a projeção passa a partir desta data, e o mês atual pode deixar de somar a sobra dele. O impacto mostra o efeito.",
            ]
          : [],
      };
    }
  );

  defineItemTool(
    "save_investment",
    {
      title: "Criar ou editar aplicação",
      description:
        "Aplicação com vencimento (CDB, LCI, Tesouro). No vencimento, cai no caixa do mês.",
      fields: investmentFields,
      notFound: "Aplicação não encontrada.",
    },
    (id) => repos.investments.findById(id),
    presentInvestment,
    (input) => operations.saveInvestment(scope, input),
    (patch) => ({ problem: indexerProblem(patch) })
  );

  defineSettingsTool(
    "update_income",
    {
      title: "Editar renda",
      description: "Salário, VA, 13º, férias e PLR.",
      fields: incomeFields,
    },
    (snapshot) => presentIncome(snapshot.income),
    (input) => operations.saveIncomeSettings(scope, input)
  );

  defineSettingsTool(
    "update_financing",
    {
      title: "Editar financiamento",
      description: "Contrato do apartamento. Se ainda não existir, mande todos os campos.",
      fields: financingFields,
    },
    (snapshot) => snapshot.financing && presentFinancing(snapshot.financing),
    (input) => operations.saveFinancing(scope, input)
  );

  defineSettingsTool(
    "update_fgts",
    {
      title: "Editar FGTS",
      description: "Saldo e regras de saque do FGTS. Se ainda não existir, mande todos os campos.",
      fields: fgtsFields,
    },
    (snapshot) => snapshot.fgts && presentFgts(snapshot.fgts),
    (input) => operations.saveFgtsSettings(scope, input)
  );

  defineSettingsTool(
    "update_yield_policy",
    {
      title: "Editar rendimento do caixa de quitação",
      description: "Rendimento fixo ou ligado ao CDI.",
      fields: yieldFields,
    },
    (snapshot) => presentYieldPolicy(snapshot.yieldPolicy, snapshot.accrueInvestments),
    (input) => operations.saveYieldPolicy(scope, input)
  );

  defineTool(
    server,
    "set_reserve_target",
    {
      title: "Definir alvo da reserva",
      description:
        "Quantos meses de custo de vida a reserva deve ter a partir de um mês. O mesmo mês de novo sobrescreve.",
      input: reserveFields,
      access: "write",
    },
    async (input) => {
      const snapshot = await repos.plans.loadSnapshot(planId);
      const before = snapshot?.reserveTargets.find(
        (target) => target.effectiveFrom === input.effectiveFrom
      );
      const saved = await withImpact(scope, () => operations.saveReserveTarget(scope, input));
      if (!saved.ok) return saved;
      return ok({
        before: before ? presentReserveTarget(before) : null,
        // Quando sobrescreve, o banco mantém o id que já existia.
        after: { ...presentReserveTarget(saved.value.value), ...(before && { id: before.id }) },
        impact: saved.value.impact,
      });
    }
  );

  defineTool(
    server,
    "set_savings_boost",
    {
      title: "Definir reforço de meta",
      description:
        "Guardar X a mais por mês a partir de um mês, gastando menos que o orçamento. Substitui TODOS os reforços dali para a frente; amount 0 tira. Teste antes com simulate_changes.",
      input: savingsBoostFields.partial({ endsOn: true }),
      access: "write",
    },
    async (input) => {
      const saved = await withImpact(scope, () => operations.saveSavingsBoost(scope, input));
      if (!saved.ok) return saved;
      return ok({
        before: saved.value.value.before.map(presentBoost),
        after: saved.value.value.after.map(presentBoost),
        impact: saved.value.impact,
      });
    }
  );

  defineTool(
    server,
    "set_extra_amortization",
    {
      title: "Definir amortização extra",
      description:
        "Amortização do bolso num mês: sai do caixa de quitação. O mesmo mês de novo sobrescreve. Nem sempre compensa: teste antes com simulate_changes.",
      input: extraAmortizationFields,
      access: "write",
    },
    async (input) => {
      const saved = await withImpact(scope, () => operations.saveExtraAmortization(scope, input));
      if (!saved.ok) return saved;
      const { before, after } = saved.value.value;
      return ok({
        before: before && presentExtraAmortization(before),
        after: after && presentExtraAmortization(after),
        impact: saved.value.impact,
      });
    }
  );

  /** Cada tipo já devolve o que apagou no formato que a ferramenta de salvar aceita. */
  const removers = {
    category: remover(operations.deleteBudgetCategory, presentCategory),
    recurring_item: remover(operations.deleteRecurringItem, presentRecurringItem),
    cash_account: remover(operations.deleteCashAccount, presentCashAccount),
    investment: remover(operations.deleteInvestment, presentInvestment),
    reserve_target: remover(operations.deleteReserveTarget, presentReserveTarget),
    savings_boost: remover(operations.deleteSavingsBoost, presentBoost),
    extra_amortization: remover(operations.deleteExtraAmortization, presentExtraAmortization),
  };
  type RemovableType = keyof typeof removers;

  defineTool(
    server,
    "delete_assumption",
    {
      title: "Apagar premissa",
      description:
        "Apaga um item das premissas pelo id. Para categoria prefira save_category com active false: apagar deixa os lançamentos dela sem categoria. Devolve o item apagado e o impacto na quitação.",
      input: z.object({
        type: z.enum(Object.keys(removers) as [RemovableType, ...RemovableType[]]),
        id: idSchema,
      }),
      access: "write",
    },
    async (input) => {
      const deleted = await withImpact(scope, () =>
        removers[input.type as RemovableType](scope, { id: input.id })
      );
      return deleted.ok
        ? ok({ type: input.type, deleted: deleted.value.value, impact: deleted.value.impact })
        : deleted;
    }
  );
}

function remover<Row>(
  operation: (scope: PlanScope, input: operations.IdInput) => Promise<Result<Change<Row>>>,
  present: (row: Row) => object
) {
  return async (scope: PlanScope, input: operations.IdInput): Promise<Result<object | null>> => {
    const result = await operation(scope, input);
    return result.ok ? ok(result.value.before && present(result.value.before)) : result;
  };
}
