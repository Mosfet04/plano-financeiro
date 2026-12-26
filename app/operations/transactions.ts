import { z } from "zod";

import { PaymentMethod } from "@/core/domain/budget/budget-category.entity";
import { goalMovedByPayment, type Goal } from "@/core/domain/goal/goal.entity";
import { reais, type Cents } from "@/core/domain/shared/money";
import { daysBetweenDates, monthOfISODate } from "@/core/domain/shared/month";
import { DomainError, err, ok, type Result } from "@/core/domain/shared/result";
import { TransactionKind, type Transaction } from "@/core/domain/transaction/transaction.entity";

import { idSchema, transactionFields } from "./schemas";
import { notFound, owned, parseInput, type Change, type PlanScope } from "./scope";

const TRANSACTION_NOT_FOUND = "Lançamento não encontrado.";
export const MAX_BATCH = 50;
/** A data do extrato costuma vir um ou dois dias depois da compra. */
const NEARBY_DAYS = 2;

export const entrySchema = transactionFields.extend({
  kind: transactionFields.shape.kind.default("EXPENSE"),
  categoryId: transactionFields.shape.categoryId.default(null),
  goalId: transactionFields.shape.goalId.default(null),
  paymentMethod: transactionFields.shape.paymentMethod.default("CASH"),
});
export type TransactionInput = z.input<typeof entrySchema>;
type Entry = z.output<typeof entrySchema>;

const batchSchema = z.array(entrySchema).min(1).max(MAX_BATCH);

/** Um lançamento novo que parece com outro. */
export interface DuplicateMatch {
  /** Posição do lançamento novo no lote, começando em zero. */
  readonly index: number;
  /** O que já está gravado, ou nulo quando o par está no próprio lote. */
  readonly existing: Transaction | null;
  readonly sameBatchIndex: number | null;
  /** `true` = mesma data, valor e tipo. `false` = mesmo valor, data próxima. */
  readonly exact: boolean;
}

export interface PreparedBatch {
  readonly transactions: readonly Transaction[];
  /** Metas pagas fora do mês delas, já no mês do pagamento. */
  readonly movedGoals: readonly Goal[];
  readonly duplicates: readonly DuplicateMatch[];
}

function checkEntry(
  entry: Entry,
  categories: ReadonlyMap<string, unknown>,
  goals: ReadonlyMap<string, Goal>
): DomainError | null {
  // Gasto do orçamento precisa de categoria; meta precisa de meta. E as duas
  // têm que ser do próprio plano — o id vem do cliente.
  if (entry.kind === TransactionKind.EXPENSE) {
    if (!entry.categoryId) return new DomainError("CATEGORY_REQUIRED", "Escolha uma categoria.");
    if (!categories.has(entry.categoryId)) {
      return new DomainError("CATEGORY_NOT_FOUND", "Categoria não encontrada.");
    }
  }
  if (entry.kind === TransactionKind.GOAL) {
    if (!entry.goalId) return new DomainError("GOAL_REQUIRED", "Escolha a meta.");
    if (!goals.has(entry.goalId)) return new DomainError("GOAL_NOT_FOUND", "Meta não encontrada.");
  }
  return null;
}

/** Meta e renda extra não têm fonte: são sempre dinheiro. */
function entryValues(entry: Entry) {
  const isExpense = entry.kind === TransactionKind.EXPENSE;
  return {
    date: entry.date,
    description: entry.description,
    kind: entry.kind as TransactionKind,
    categoryId: isExpense ? entry.categoryId : null,
    goalId: entry.kind === TransactionKind.GOAL ? entry.goalId : null,
    paymentMethod: isExpense ? (entry.paymentMethod as PaymentMethod) : PaymentMethod.CASH,
    amount: reais(entry.amount),
  };
}

/**
 * Meta paga fora do mês dela vai para o mês do pagamento — senão o pagamento
 * vira gasto comum aqui e a projeção desconta a meta de novo lá.
 *
 * `replacedId` é o lançamento que está sendo editado: a versão antiga dele não
 * conta como pagamento no mês da meta.
 */
async function goalsMovedBy(
  scope: PlanScope,
  payments: readonly Transaction[],
  goals: ReadonlyMap<string, Goal>,
  replacedId: string | null = null
): Promise<Goal[]> {
  const goalPayments = payments.filter((entry) => entry.kind === TransactionKind.GOAL);
  const moved = new Map<string, Goal>();

  for (const payment of goalPayments) {
    const goal = moved.get(payment.goalId!) ?? goals.get(payment.goalId!);
    if (!goal) continue;

    const month = monthOfISODate(payment.date);
    const target = goal.targetMonth;
    let paidInItsMonth = false;
    if (target !== null && target !== month) {
      const isPaymentThere = (entry: Transaction) =>
        entry.kind === TransactionKind.GOAL &&
        entry.goalId === goal.id &&
        monthOfISODate(entry.date) === target &&
        entry.id !== replacedId;
      paidInItsMonth =
        goalPayments.some(isPaymentThere) ||
        (await scope.container.repos.transactions.listByMonth(scope.planId, target)).some(
          isPaymentThere
        );
    }

    const next = goalMovedByPayment(goal, month, paidInItsMonth);
    if (next) moved.set(next.id, next);
  }

  return [...moved.values()];
}

const shiftDate = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

async function findDuplicates(
  scope: PlanScope,
  incoming: readonly Transaction[]
): Promise<DuplicateMatch[]> {
  const dates = incoming.map((entry) => entry.date).sort();
  const existing = await scope.container.repos.transactions.listByRange(
    scope.planId,
    shiftDate(dates[0]!, -NEARBY_DAYS),
    shiftDate(dates.at(-1)!, NEARBY_DAYS)
  );
  const looksLike = (a: Transaction, b: Transaction) =>
    a.amount === b.amount &&
    a.kind === b.kind &&
    Math.abs(daysBetweenDates(a.date, b.date)) <= NEARBY_DAYS;

  return incoming.flatMap((entry, index) => [
    ...existing
      .filter((other) => looksLike(entry, other))
      .map((other) => ({
        index,
        existing: other,
        sameBatchIndex: null,
        exact: other.date === entry.date,
      })),
    // Só para trás: o par aparece uma vez, no segundo dos dois.
    ...incoming
      .slice(0, index)
      .flatMap((other, sameBatchIndex) =>
        looksLike(entry, other) && other.date === entry.date
          ? [{ index, existing: null, sameBatchIndex, exact: true }]
          : []
      ),
  ]);
}

/** Valida o lote inteiro e diz o que gravar, sem gravar nada. */
export async function prepareTransactions(
  scope: PlanScope,
  input: readonly TransactionInput[],
  options: { checkDuplicates: boolean }
): Promise<Result<PreparedBatch>> {
  const parsed = parseInput(batchSchema, input);
  if (!parsed.ok) return parsed;

  const { container, planId } = scope;
  const [categoryRows, goalRows] = await Promise.all([
    container.repos.categories.listByPlan(planId),
    container.repos.goals.listByPlan(planId),
  ]);
  const categories = new Map(categoryRows.map((category) => [category.id, category]));
  const goals = new Map(goalRows.map((goal) => [goal.id, goal]));

  const transactions: Transaction[] = [];
  for (const [index, entry] of parsed.value.entries()) {
    const problem = checkEntry(entry, categories, goals);
    if (problem) {
      return parsed.value.length === 1
        ? err(problem)
        : err(
            new DomainError(
              problem.code,
              `Lançamento ${index + 1} ("${entry.description}"): ${problem.message}`
            )
          );
    }
    transactions.push({
      id: container.ids.generate(),
      planId,
      ...entryValues(entry),
      clientRequestId: null,
      createdAt: container.clock.now(),
    });
  }

  return ok({
    transactions,
    movedGoals: await goalsMovedBy(scope, transactions, goals),
    duplicates: options.checkDuplicates ? await findDuplicates(scope, transactions) : [],
  });
}

export interface RecordOptions {
  /** Nulo = não procura repetidos (o app, onde você digita um de cada vez). */
  readonly allowDuplicate: readonly boolean[] | null;
}

/** Grava o lote inteiro ou nada. */
export async function recordTransactions(
  scope: PlanScope,
  input: readonly TransactionInput[],
  options: RecordOptions
): Promise<Result<PreparedBatch>> {
  const { allowDuplicate } = options;
  const prepared = await prepareTransactions(scope, input, {
    checkDuplicates: allowDuplicate !== null,
  });
  if (!prepared.ok) return prepared;

  const blocking = prepared.value.duplicates.filter(
    (match) => match.exact && !allowDuplicate?.[match.index]
  );
  if (blocking.length > 0) {
    const lines = blocking.map((match) => {
      const entry = prepared.value.transactions[match.index]!;
      const other = match.existing
        ? `já lançado como "${match.existing.description}" (id ${match.existing.id})`
        : `igual ao lançamento ${match.sameBatchIndex! + 1} do lote`;
      return `lançamento ${match.index + 1} ("${entry.description}", ${entry.date}): ${other}`;
    });
    return err(
      new DomainError(
        "POSSIBLE_DUPLICATE",
        `Nada foi gravado. Parecem repetidos: ${lines.join("; ")}. Tire os repetidos ou, se forem gastos diferentes mesmo, mande allowDuplicate nesses itens.`
      )
    );
  }

  await scope.container.repos.transactions.saveAll(
    prepared.value.transactions,
    prepared.value.movedGoals
  );
  return prepared;
}

export const transactionPatchSchema = transactionFields.partial().extend({ id: idSchema });
export type TransactionPatch = z.input<typeof transactionPatchSchema>;

const toReaisNumber = (value: Cents) => value / 100;

/** Edita só os campos enviados. */
export async function updateTransaction(
  scope: PlanScope,
  input: TransactionPatch
): Promise<Result<{ before: Transaction; after: Transaction; movedGoals: readonly Goal[] }>> {
  const patch = parseInput(transactionPatchSchema, input);
  if (!patch.ok) return patch;
  const { id, ...changes } = patch.value;

  const { container, planId } = scope;
  const existing = owned(
    await container.repos.transactions.findById(id),
    scope,
    TRANSACTION_NOT_FOUND
  );
  if (!existing.ok) return existing;
  const before = existing.value;

  const merged = parseInput(entrySchema, {
    date: before.date,
    description: before.description,
    amount: toReaisNumber(before.amount),
    kind: before.kind,
    categoryId: before.categoryId,
    goalId: before.goalId,
    paymentMethod: before.paymentMethod,
    ...Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)),
  });
  if (!merged.ok) return merged;

  const [categoryRows, goalRows] = await Promise.all([
    container.repos.categories.listByPlan(planId),
    container.repos.goals.listByPlan(planId),
  ]);
  const goals = new Map(goalRows.map((goal) => [goal.id, goal]));

  // Gasto cuja categoria foi apagada, ou pagamento cuja meta foi apagada, fica
  // sem o vínculo. Corrigir o valor dele não pode exigir escolher outro.
  const keepsOrphanLink =
    merged.value.kind === before.kind &&
    merged.value.categoryId === before.categoryId &&
    merged.value.goalId === before.goalId;
  if (!keepsOrphanLink) {
    const problem = checkEntry(
      merged.value,
      new Map(categoryRows.map((category) => [category.id, category])),
      goals
    );
    if (problem) return err(problem);
  }

  const after: Transaction = { ...before, ...entryValues(merged.value) };
  const movedGoals = await goalsMovedBy(scope, [after], goals, before.id);
  await container.repos.transactions.saveAll([after], movedGoals);
  return ok({ before, after, movedGoals });
}

const deleteSchema = z.object({ ids: z.array(idSchema).min(1).max(MAX_BATCH) });

/** Apaga todos ou nenhum: um id errado não pode deixar metade apagada. */
export async function deleteTransactions(
  scope: PlanScope,
  input: z.input<typeof deleteSchema>
): Promise<Result<readonly Transaction[]>> {
  const parsed = parseInput(deleteSchema, input);
  if (!parsed.ok) return parsed;

  const { transactions } = scope.container.repos;
  const found: Transaction[] = [];
  for (const id of new Set(parsed.value.ids)) {
    const row = await transactions.findById(id);
    if (!row || row.planId !== scope.planId) {
      return notFound(
        parsed.value.ids.length === 1
          ? TRANSACTION_NOT_FOUND
          : `${TRANSACTION_NOT_FOUND} Nada foi apagado (id ${id}).`
      );
    }
    found.push(row);
  }

  await transactions.deleteMany(
    scope.planId,
    found.map((row) => row.id)
  );
  return ok(found);
}

const paymentMethodSchema = z.object({
  id: idSchema,
  paymentMethod: transactionFields.shape.paymentMethod,
});

/** Troca a fonte (Dinheiro ↔ VA) de um gasto já lançado. */
export async function setPaymentMethod(
  scope: PlanScope,
  input: z.input<typeof paymentMethodSchema>
): Promise<Result<Change<Transaction>>> {
  const parsed = parseInput(paymentMethodSchema, input);
  if (!parsed.ok) return parsed;

  const { transactions } = scope.container.repos;
  const existing = owned(
    await transactions.findById(parsed.value.id),
    scope,
    TRANSACTION_NOT_FOUND
  );
  if (!existing.ok) return existing;
  // Meta e renda extra não têm fonte: são sempre dinheiro.
  if (existing.value.kind !== TransactionKind.EXPENSE) {
    return err(new DomainError("NOT_AN_EXPENSE", "Só gasto do orçamento tem fonte."));
  }

  const after = {
    ...existing.value,
    paymentMethod: parsed.value.paymentMethod as PaymentMethod,
  };
  await transactions.save(after);
  return ok({ before: existing.value, after });
}
