import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";

import { InvalidInputError, type PlanScope } from "@/app/operations/scope";
import { impactOf } from "@/core/domain/review/plan-review.entity";
import { formatMonth, type YearMonth } from "@/core/domain/shared/month";
import type { DomainError, Result } from "@/core/domain/shared/result";

import { presentImpact } from "./presenters";

const text = (value: string): CallToolResult => ({ content: [{ type: "text", text: value }] });

function errorText(error: DomainError): string {
  const details = error instanceof InvalidInputError && error.details ? ` ${error.details}` : "";
  return `${error.code}: ${error.message}${details}`;
}

/**
 * `read` não grava nada. `write` muda o plano. `review` entrega a revisão
 * mensal: grava sugestões, que só mudam o plano quando a pessoa aplica no app.
 */
export type ToolAccess = "read" | "write" | "review";

/** O servidor e o que o token da vez pode fazer nele. */
export interface ToolHost {
  readonly server: McpServer;
  readonly access: ReadonlySet<ToolAccess>;
}

interface ToolConfig<Schema extends z.ZodObject> {
  readonly title: string;
  readonly description: string;
  readonly input: Schema;
  /**
   * `write` marca tudo que grava como destrutivo, até a criação: é o sinal que
   * o Claude usa para pedir a sua permissão antes de chamar.
   */
  readonly access: ToolAccess;
}

/**
 * Registra uma ferramenta, se o token puder usá-la. A que não pode nem existe
 * no servidor daquela requisição: não há o que contornar com um prompt.
 *
 * Campo desconhecido é erro, não é ignorado: numa
 * edição parcial, um nome errado passaria por "nada mudou" sem ninguém notar.
 */
export function defineTool<Schema extends z.ZodObject>(
  host: ToolHost,
  name: string,
  config: ToolConfig<Schema>,
  run: (input: z.output<Schema>) => Promise<Result<unknown>>
): void {
  if (!host.access.has(config.access)) return;

  host.server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      inputSchema: config.input.strict() as z.ZodObject,
      annotations: {
        title: config.title,
        readOnlyHint: config.access === "read",
        destructiveHint: config.access === "write",
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const result = await run(input as z.output<Schema>);
        return result.ok
          ? text(JSON.stringify(result.value))
          : { ...text(errorText(result.error)), isError: true };
      } catch (cause) {
        // A mensagem do banco pode trazer SQL e valores: fica no log.
        console.error(`✗ MCP ${name}:`, cause);
        return {
          ...text(
            "INTERNAL_ERROR: falha no servidor. Se era uma gravação, confira o estado atual antes de tentar de novo."
          ),
          isError: true,
        };
      }
    }
  );
}

/** Só os campos enviados — `undefined` não pode apagar o que já existe. */
export const defined = (patch: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));

/** Roda uma mudança e mede o que ela fez com a quitação e o menor caixa. */
export async function withImpact<T>(
  scope: PlanScope,
  run: () => Promise<Result<T>>
): Promise<Result<{ value: T; impact: ReturnType<typeof presentImpact> | null }>> {
  const { getProjection } = scope.container.useCases;
  const before = await getProjection.execute({ planId: scope.planId });

  const result = await run();
  if (!result.ok) return result;

  const after = await getProjection.execute({ planId: scope.planId });
  const impact =
    before.ok && after.ok
      ? presentImpact(impactOf(before.value.projection, after.value.projection))
      : null;
  return { ok: true, value: { value: result.value, impact } };
}

export async function closedMonthWarnings(
  scope: PlanScope,
  months: readonly YearMonth[]
): Promise<string[]> {
  const closings = await scope.container.repos.closings.listByPlan(scope.planId);
  const closed = new Set(closings.map((closing) => closing.month));
  return [...new Set(months)]
    .filter((month) => closed.has(month))
    .map(
      (month) =>
        `${formatMonth(month)} já está fechado: a sobra congelada na virada não muda. Para corrigir, refaça a virada desse mês.`
    );
}
