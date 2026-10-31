import { and, asc, eq, isNull } from "drizzle-orm";
import { findProvider, telephonyProviders } from "@voxai/core";
import { getCredential, getDb, listCredentials, schema } from "@voxai/db";
import { telephonyFor, telephonyWebhookUrl, type TelephonyWebhookKind } from "@voxai/providers";
import { serverEnv } from "./env";
import { classifyRoutes, type CarrierCheck } from "./number-route-check";
import { withProviderName } from "./provider-message";
import type { ImportableCarrier, InboundRoute, NumberRow } from "./number-routing";

/**
 * Reads for the numbers page: the workspace's numbers, where each one's carrier sends its
 * calls, and the carriers a number can be imported from.
 */

/** How long one carrier gets to list its numbers before the page renders without it. */
const carrierCheckTimeoutMs = 6_000;

/**
 * This engine's webhook URL for a carrier.
 *
 * Built from the engine's public address. `ENGINE_INTERNAL_URL` is only routable inside the
 * private network, and a carrier handed it refuses every call.
 */
export function engineWebhookUrl(provider: string, kind: TelephonyWebhookKind): string {
  return telephonyWebhookUrl(serverEnv().PUBLIC_ENGINE_URL, provider, kind);
}

function providerName(provider: string): string {
  return findProvider("telephony", provider)?.name ?? provider;
}

async function checkCarrier(params: {
  readonly workspaceId: string;
  readonly provider: string;
  readonly isConnected: boolean;
}): Promise<CarrierCheck> {
  const adapter = telephonyFor(params.provider);
  if (adapter?.listNumbers === undefined) return { kind: "unchecked", reason: "manual" };
  if (!params.isConnected) return { kind: "unchecked", reason: "not_connected" };

  const credentials = await getCredential({
    workspaceId: params.workspaceId,
    provider: params.provider,
  });
  if (!credentials.ok) {
    return { kind: "unchecked", reason: "unreachable", message: credentials.error.message };
  }

  const listed = await adapter.listNumbers({
    credentials: credentials.value,
    signal: AbortSignal.timeout(carrierCheckTimeoutMs),
  });
  if (!listed.ok) {
    return {
      kind: "unchecked",
      reason: "unreachable",
      message: withProviderName(
        listed.error.message,
        params.provider,
        providerName(params.provider),
      ),
    };
  }
  return {
    kind: "listed",
    numbers: listed.value,
    expectedUrl: engineWebhookUrl(params.provider, "incoming"),
  };
}

export async function loadNumberRows(
  workspaceId: string,
): Promise<{ rows: NumberRow[]; carriers: ImportableCarrier[] }> {
  const db = getDb();

  // Left join: a number with no agent is the case the page most needs to show.
  const numbers = await db
    .select({
      id: schema.phoneNumber.id,
      e164: schema.phoneNumber.e164,
      provider: schema.phoneNumber.provider,
      providerNumberId: schema.phoneNumber.providerNumberId,
      country: schema.phoneNumber.country,
      label: schema.phoneNumber.label,
      voiceEnabled: schema.phoneNumber.voiceEnabled,
      smsEnabled: schema.phoneNumber.smsEnabled,
      inboundAgentId: schema.phoneNumber.inboundAgentId,
      inboundAgentName: schema.agent.name,
    })
    .from(schema.phoneNumber)
    .leftJoin(schema.agent, eq(schema.agent.id, schema.phoneNumber.inboundAgentId))
    .where(
      and(eq(schema.phoneNumber.workspaceId, workspaceId), isNull(schema.phoneNumber.releasedAt)),
    )
    .orderBy(asc(schema.phoneNumber.e164));

  const connected = new Set(
    (await listCredentials({ workspaceId })).map((credential) => credential.provider),
  );

  // One list call per carrier, all at once, so the slowest carrier bounds the page.
  const providers = [...new Set(numbers.map((number) => number.provider))];
  const routesByProvider = new Map(
    await Promise.all(
      providers.map(async (provider) => {
        const check = await checkCarrier({
          workspaceId,
          provider,
          isConnected: connected.has(provider),
        });
        const rows = numbers.filter((number) => number.provider === provider);
        return [provider, classifyRoutes(rows, check)] as const;
      }),
    ),
  );

  const rows = numbers.map((number): NumberRow => {
    const route: InboundRoute = routesByProvider.get(number.provider)?.get(number.id) ?? {
      kind: "unchecked",
      reason: "manual",
    };
    return {
      id: number.id,
      e164: number.e164,
      provider: number.provider,
      providerName: providerName(number.provider),
      label: number.label,
      country: number.country,
      voiceEnabled: number.voiceEnabled,
      smsEnabled: number.smsEnabled,
      inboundAgentId: number.inboundAgentId,
      inboundAgentName: number.inboundAgentName,
      route,
      canPointAtEngine:
        route.kind !== "trunk" &&
        connected.has(number.provider) &&
        telephonyFor(number.provider)?.setInboundUrl !== undefined,
    };
  });

  const carriers = telephonyProviders.flatMap((provider): ImportableCarrier[] => {
    const adapter = telephonyFor(provider.id);
    if (provider.id === "web" || !provider.runnable || adapter === undefined) return [];
    if (!connected.has(provider.id)) return [];
    return [
      {
        id: provider.id,
        name: provider.name,
        mode: adapter.listNumbers === undefined ? "manual" : "list",
        incomingUrl: engineWebhookUrl(provider.id, "incoming"),
        statusUrl: engineWebhookUrl(provider.id, "status"),
      },
    ];
  });

  return { rows, carriers };
}
