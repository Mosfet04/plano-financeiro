import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";

import type { PlanScope } from "@/app/operations/scope";

import { INSTRUCTIONS } from "./instructions";
import { registerAssumptionTools } from "./tools/assumptions";
import { registerClosingTools } from "./tools/closing";
import { registerGoalTools } from "./tools/goals";
import { registerReadTools } from "./tools/read";
import { registerTransactionTools } from "./tools/transactions";

/**
 * O servidor MCP de um plano. Nasce a cada requisição com o plano do token já
 * preso nas ferramentas: não existe parâmetro de plano para alguém trocar.
 */
export function createPlanMcpHandler(scope: PlanScope) {
  return createMcpHandler(() => {
    const server = new McpServer(
      { name: "plano-financeiro", title: "Plano financeiro", version: "1.0.0" },
      { instructions: INSTRUCTIONS }
    );
    registerReadTools(server, scope);
    registerTransactionTools(server, scope);
    registerGoalTools(server, scope);
    registerAssumptionTools(server, scope);
    registerClosingTools(server, scope);
    return server;
  });
}
