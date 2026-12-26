import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";

import type { PlanScope } from "@/app/operations/scope";

import { INSTRUCTIONS, REVIEW_INSTRUCTIONS } from "./instructions";
import type { ToolAccess, ToolHost } from "./tool";
import { registerAssumptionTools } from "./tools/assumptions";
import { registerClosingTools } from "./tools/closing";
import { registerGoalTools } from "./tools/goals";
import { registerReadTools } from "./tools/read";
import { registerReviewTools } from "./tools/review";
import { registerTransactionTools } from "./tools/transactions";

/**
 * `conversation` é o conector: você está lá para aprovar, então pode gravar.
 * `review` é a rotina mensal: roda sozinha, então lê tudo e só entrega
 * sugestões.
 */
export type McpMode = "conversation" | "review";

const MODES: Record<McpMode, { access: ReadonlySet<ToolAccess>; instructions: string }> = {
  conversation: { access: new Set(["read", "write"]), instructions: INSTRUCTIONS },
  review: { access: new Set(["read", "review"]), instructions: REVIEW_INSTRUCTIONS },
};

/**
 * O servidor MCP de um plano. Nasce a cada requisição com o plano do token já
 * preso nas ferramentas: não existe parâmetro de plano para alguém trocar.
 */
export function createPlanMcpHandler(scope: PlanScope, mode: McpMode) {
  const { access, instructions } = MODES[mode];
  return createMcpHandler(() => {
    const server = new McpServer(
      { name: "plano-financeiro", title: "Plano financeiro", version: "1.0.0" },
      { instructions }
    );
    const host: ToolHost = { server, access };
    registerReadTools(host, scope);
    registerTransactionTools(host, scope);
    registerGoalTools(host, scope);
    registerAssumptionTools(host, scope);
    registerClosingTools(host, scope);
    registerReviewTools(host, scope);
    return server;
  });
}
