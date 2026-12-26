import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { resolvePlanContext } from "@/app/actions/plan-context";
import { DeviceKind, isDeviceActive, type Device } from "@/core/domain/device/device.entity";

import { DispositivosClient } from "./dispositivos-client";

export const dynamic = "force-dynamic";

export default async function DispositivosPage({
  searchParams,
}: {
  searchParams: Promise<{ codigo?: string }>;
}) {
  const ctx = await resolvePlanContext();
  if (!ctx) notFound();

  const [{ codigo }, requestHeaders, devices] = await Promise.all([
    searchParams,
    headers(),
    ctx.container.repos.devices.listByPlan(ctx.planId),
  ]);
  const now = ctx.container.clock.now();
  const active = devices.filter((device) => isDeviceActive(device, now));
  const toRow = (device: Device) => ({
    id: device.id,
    name: device.name,
    createdAt: device.createdAt.toISOString(),
    lastUsedAt: device.lastUsedAt.toISOString(),
    expiresAt: device.expiresAt.toISOString(),
  });

  const rowsOf = (kind: DeviceKind) => active.filter((device) => device.kind === kind).map(toRow);

  const protocol = requestHeaders.get("x-forwarded-proto") ?? "http";
  const connectorUrl = `${protocol}://${requestHeaders.get("host")}/api/mcp`;

  return (
    <DispositivosClient
      initialCode={codigo ?? ""}
      connectorUrl={connectorUrl}
      devices={rowsOf(DeviceKind.WATCH)}
      agentTokens={rowsOf(DeviceKind.AGENT)}
      connectorTokens={rowsOf(DeviceKind.CONNECTOR)}
    />
  );
}
