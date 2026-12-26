import type { z } from "zod";

import type { AppContainer } from "@/composition/container";
import { DomainError, err, ok, type Result } from "@/core/domain/shared/result";

/**
 * De qual plano é a operação. Quem monta é a borda: a server action tira o
 * plano da sessão e o MCP tira do token. Nunca vem no corpo do pedido.
 */
export interface PlanScope {
  readonly planId: string;
  readonly container: AppContainer;
}

/** O que mudou: antes nulo é criação, depois nulo é exclusão. */
export interface Change<T> {
  readonly before: T | null;
  readonly after: T | null;
}

/**
 * Entrada que não passou no schema. `message` é o texto da tela; `details` diz
 * qual campo e por quê, para quem consegue corrigir sozinho (o Claude).
 */
export class InvalidInputError extends DomainError {
  constructor(readonly details: string | null = null) {
    super("INVALID_INPUT", "Dados inválidos.");
    this.name = "InvalidInputError";
  }
}

export function parseInput<T extends z.ZodType>(schema: T, input: unknown): Result<z.output<T>> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return ok(parsed.data);

  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "entrada"}: ${issue.message}`)
    .join("; ");
  return err(new InvalidInputError(details));
}

export const notFound = (message: string) => err(new DomainError("NOT_FOUND", message));

/**
 * Só devolve a linha se ela for do plano. O id vem de fora: sem isto, daria para
 * mexer no plano de outra pessoa chutando um uuid.
 */
export function owned<T extends { readonly planId: string }>(
  row: T | null,
  scope: PlanScope,
  message: string
): Result<T> {
  return row && row.planId === scope.planId ? ok(row) : notFound(message);
}
