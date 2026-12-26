import { NextResponse, type NextRequest } from "next/server";

import { buildContainer } from "@/composition/container";
import { DeviceKind } from "@/core/domain/device/device.entity";

import { bearerToken } from "../http";
import { createPlanMcpHandler } from "./server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * O MCP que liga o plano às conversas com o Claude. Fora da sessão no
 * `proxy.ts`: quem fecha a porta é o token de conector, conferido aqui antes de
 * ler o corpo. O plano vem do token, nunca de um parâmetro.
 */
async function handle(request: NextRequest): Promise<Response> {
  const token = bearerToken(request);
  if (!token) return unauthorized();

  const container = buildContainer();
  const device = await container.useCases.devicePairing.authenticate(token, DeviceKind.CONNECTOR);
  if (!device.ok) return unauthorized();

  return createPlanMcpHandler({ planId: device.value.planId, container }).fetch(request);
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
