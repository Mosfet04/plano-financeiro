import type { PlanScope } from "@/app/operations/scope";
import { buildContainer } from "@/composition/container";
import type { YearMonth } from "@/core/domain/shared/month";
import type { DomainError, Result } from "@/core/domain/shared/result";
import { auth } from "@/infra/auth/auth";

export interface PlanContext extends PlanScope {
  readonly userId: string;
  /** Primeiro mês do plano — antes dele não há o que mostrar nem fechar. */
  readonly planStartMonth: YearMonth;
}

/**
 * Sessão + plano do usuário logado, resolvidos de uma vez.
 *
 * Toda action e toda página começa por aqui: sem isto, um `planId` vindo do
 * cliente seria aceito sem checagem de dono.
 */
export async function resolvePlanContext(): Promise<PlanContext | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;

  const container = buildContainer();
  const plan = await container.repos.plans.findByUserId(userId);
  if (!plan) return null;

  return { userId, planId: plan.id, planStartMonth: plan.startMonth, container };
}

export type ActionResult<T = undefined> =
  ({ ok: true } & (T extends undefined ? object : { value: T })) | { ok: false; error: string };

export const unauthorized = { ok: false as const, error: "Sessão expirada. Entre de novo." };
export const invalidInput = { ok: false as const, error: "Dados inválidos." };

export const failure = (error: DomainError) => ({ ok: false as const, error: error.message });

/**
 * A action inteira de quem só grava: sessão, operação, revalidação. A regra e a
 * conferência de dono moram em `app/operations`, que o MCP também usa.
 */
export async function runOperation<Input>(
  operation: (scope: PlanScope, input: Input) => Promise<Result<unknown>>,
  input: Input,
  revalidate: () => void
): Promise<{ ok: true } | { ok: false; error: string }> {
  const ctx = await resolvePlanContext();
  if (!ctx) return unauthorized;

  const result = await operation(ctx, input);
  if (!result.ok) return failure(result.error);

  revalidate();
  return { ok: true };
}
