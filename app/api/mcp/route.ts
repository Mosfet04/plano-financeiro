import { NextResponse, type NextRequest } from "next/server";

import { buildContainer } from "@/composition/container";
import { DeviceKind } from "@/core/domain/device/device.entity";

import { bearerToken } from "../http";
import { createPlanMcpHandler } from "./server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * O MCP que liga o plano ao Claude: às conversas e à rotina mensal. Fora da
 * sessão no `proxy.ts`: quem fecha a porta é o token, conferido aqui antes de
 * ler o corpo. O plano e o que dá para fazer vêm do token, nunca de um
 * parâmetro — com o da rotina, as ferramentas que gravam não existem.
 */
async function handle(request: NextRequest): Promise<Response> {
  const token = bearerToken(request);
  if (!token) return unauthorized();

  const container = buildContainer();
  const device = await container.useCases.devicePairing.authenticate(
    token,
    DeviceKind.CONNECTOR,
    DeviceKind.AGENT
  );
  if (!device.ok) return unauthorized();

  const mode = device.value.kind === DeviceKind.CONNECTOR ? "conversation" : "review";
  return createPlanMcpHandler({ planId: device.value.planId, container }, mode).fetch(request);
}

const unauthorized = () =>
  NextResponse.json(
    {
      error: "CONNECTOR_UNAUTHORIZED",
      message: "Token do conector inválido ou revogado. Gere outro em /dispositivos.",
    },
    { status: 401 }
  );

export { handle as DELETE, handle as GET, handle as POST };
