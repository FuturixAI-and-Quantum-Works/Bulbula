"use server";

import { and, desc, eq, inArray, isNull, isNotNull } from "drizzle-orm";
import {
  e164Schema,
  findProvider,
  isBindableAgent,
  telephonyProviderIdSchema,
  type AppError,
} from "@voxai/core";
import { getCredential, isUniqueViolation, schema, type Database } from "@voxai/db";
import { telephonyFor, type CarrierNumber, type TelephonyAdapter } from "@voxai/providers";
import { runAction } from "../../../lib/action";
import { loadAgentLifecycleState, pointNumberAtAgent } from "../../../lib/agent-lifecycle";
import { engineWebhookUrl } from "../../../lib/number-routes";
import { withProviderName } from "../../../lib/provider-message";
import {
  candidateRoute,
  isSameWebhook,
  type ImportCandidate,
  type ImportNumbersResult,
  type ImportOutcome,
  type ListCarrierNumbersResult,
  type NumberActionResult,
  type RemoveNumberResult,
} from "../../../lib/number-routing";

/**
 * Phone number mutations: importing numbers the workspace already owns at its carrier,
 * adding one by hand, removing one, and pointing a number at the engine or an agent.
 *
 * Bulbula never buys or releases a number. Removing one only stops Bulbula answering it, and
 * clears the carrier's webhook when it still points at this engine.
 *
 * Every number id and agent id is checked against the workspace in the query that uses it,
 * so an id from another tenant is simply not found.
 */

const adminOnly = {
  role: "admin",
  denied: { status: "error", message: "Only an owner or admin can manage numbers." },
} as const;
const inAnotherWorkspace = "Another workspace on this Bulbula install already uses this number.";
const inThisWorkspace = "Already in this workspace.";

type Carrier = {
  readonly id: string;
  readonly name: string;
  readonly adapter: TelephonyAdapter;
  readonly credentials: Readonly<Record<string, string>>;
};

/**
 * The adapter and stored credentials for a carrier.
 *
 * Each failure has its own message because each has a different fix: the carrier is not
 * one Bulbula supports, Bulbula has no adapter for it yet, or the workspace has not connected it.
 */
async function resolveCarrier(
  workspaceId: string,
  providerInput: string,
): Promise<
  | { readonly ok: true; readonly carrier: Carrier }
  | { readonly ok: false; readonly message: string }
> {
  const parsedId = telephonyProviderIdSchema.safeParse(providerInput);
  const provider = parsedId.success ? findProvider("telephony", parsedId.data) : undefined;
  if (!parsedId.success || provider === undefined || parsedId.data === "web") {
    return { ok: false, message: "That is not a telephony provider we support." };
  }

  const adapter = telephonyFor(parsedId.data);
  if (adapter === undefined) {
    return {
      ok: false,
      message: `${provider.name} is in the catalogue but has no adapter yet, so its numbers cannot be added.`,
    };
  }

  const credentials = await getCredential({ workspaceId, provider: parsedId.data });
  if (!credentials.ok) {
    // The message names the fix, which is to connect the carrier in Settings.
    return { ok: false, message: credentials.error.message };
  }

  return {
    ok: true,
    carrier: { id: parsedId.data, name: provider.name, adapter, credentials: credentials.value },
  };
}

/** A carrier call's failure, worded with the carrier's name instead of its id. */
function carrierFailure(carrier: Pick<Carrier, "id" | "name">, error: AppError): string {
  return withProviderName(error.message, carrier.id, carrier.name);
}

function noListApi(name: string): string {
  return `${name} has no API Bulbula can list numbers with. Add the number by hand.`;
}

/** Which workspace, if any, has each number active, across the whole install. */
async function activeWorkspaces(
  db: Database,
  e164s: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (e164s.length === 0) return new Map();
  const rows = await db
    .select({ e164: schema.phoneNumber.e164, workspaceId: schema.phoneNumber.workspaceId })
    .from(schema.phoneNumber)
    .where(
      and(inArray(schema.phoneNumber.e164, [...e164s]), isNull(schema.phoneNumber.releasedAt)),
    );
  return new Map(rows.map((row) => [row.e164, row.workspaceId]));
}

function availability(
  holder: string | undefined,
  workspaceId: string,
): ImportCandidate["availability"] {
  if (holder === undefined) return "available";
  return holder === workspaceId ? "in_this_workspace" : "in_another_workspace";
}

/** Null when the agent is a live agent of this workspace, else the message to show. */
async function agentProblem(
  db: Database,
  workspaceId: string,
  agentId: string | null,
): Promise<string | null> {
  if (agentId === null) return null;
  return isBindableAgent(await loadAgentLifecycleState(db, { workspaceId, agentId }))
    ? null
    : "That agent is not available in this workspace.";
}

/** The fields a number takes from wherever it was added. */
type NumberFields = {
  readonly e164: string;
  readonly provider: string;
  readonly providerNumberId: string | null;
  readonly label: string | null;
  readonly voiceEnabled: boolean;
  readonly smsEnabled: boolean;
  readonly inboundAgentId: string | null;
};

/**
 * Makes a number active in this workspace: reactivates the row from when it was last
 * removed here, or inserts one.
 *
 * Returns the reason when it cannot. The availability check before the write is for the
 * message; the partial unique index is what decides, so a concurrent import that wins the
 * race turns into a skip here rather than a second active row.
 */
async function activateNumber(
  db: Database,
  workspaceId: string,
  fields: NumberFields,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  const holder = (await activeWorkspaces(db, [fields.e164])).get(fields.e164);
  if (holder !== undefined) {
    return { ok: false, message: holder === workspaceId ? inThisWorkspace : inAnotherWorkspace };
  }

  try {
    const removed = await db
      .select({ id: schema.phoneNumber.id })
      .from(schema.phoneNumber)
      .where(
        and(
          eq(schema.phoneNumber.workspaceId, workspaceId),
          eq(schema.phoneNumber.e164, fields.e164),
          isNotNull(schema.phoneNumber.releasedAt),
        ),
      )
      .orderBy(desc(schema.phoneNumber.releasedAt))
      .limit(1);

    const previous = removed[0];
    if (previous === undefined) {
      await db.insert(schema.phoneNumber).values({ workspaceId, country: null, ...fields });
    } else {
      await db
        .update(schema.phoneNumber)
        .set({ ...fields, releasedAt: null, acquiredAt: new Date() })
        .where(eq(schema.phoneNumber.id, previous.id));
    }
  } catch (cause) {
    if (!isUniqueViolation(cause, "phone_number_e164_active_key")) throw cause;
    const winner = (await activeWorkspaces(db, [fields.e164])).get(fields.e164);
    return { ok: false, message: winner === workspaceId ? inThisWorkspace : inAnotherWorkspace };
  }

  return { ok: true };
}

/** The numbers on a connected carrier's account, for the import dialog. */
export async function listCarrierNumbers(input: {
  readonly provider: string;
}): Promise<ListCarrierNumbersResult> {
  return runAction(adminOnly, async ({ db, workspace }): Promise<ListCarrierNumbersResult> => {
    const resolved = await resolveCarrier(workspace.id, input.provider);
    if (!resolved.ok) return { status: "error", message: resolved.message };
    const { carrier } = resolved;
    if (carrier.adapter.listNumbers === undefined) {
      return { status: "error", message: noListApi(carrier.name) };
    }

    const listed = await carrier.adapter.listNumbers({ credentials: carrier.credentials });
    if (!listed.ok) return { status: "error", message: carrierFailure(carrier, listed.error) };

    const holders = await activeWorkspaces(
      db,
      listed.value.map((number) => number.phoneNumber),
    );
    const expectedUrl = engineWebhookUrl(carrier.id, "incoming");

    return {
      status: "ok",
      numbers: listed.value.map((number) => ({
        providerNumberId: number.providerNumberId,
        e164: number.phoneNumber,
        label: number.label,
        voice: number.capabilities.voice,
        sms: number.capabilities.sms,
        route: candidateRoute(number, expectedUrl),
        availability: availability(holders.get(number.phoneNumber), workspace.id),
      })),
    };
  });
}

async function importOne(params: {
  readonly db: Database;
  readonly workspaceId: string;
  readonly carrier: Carrier;
  readonly number: CarrierNumber;
  readonly agentId: string | null;
}): Promise<ImportOutcome> {
  const { carrier, number } = params;
  const e164 = e164Schema.safeParse(number.phoneNumber);
  if (!e164.success) {
    return {
      e164: number.phoneNumber,
      outcome: "skipped",
      message: `${carrier.name} lists this number in a form Bulbula cannot use as E.164.`,
    };
  }

  const activated = await activateNumber(params.db, params.workspaceId, {
    e164: e164.data,
    provider: carrier.id,
    providerNumberId: number.providerNumberId,
    label: number.label,
    voiceEnabled: number.capabilities.voice,
    smsEnabled: number.capabilities.sms,
    inboundAgentId: params.agentId,
  });
  if (!activated.ok) return { e164: e164.data, outcome: "skipped", message: activated.message };

  // The row is written first, so a carrier failure leaves a number the page can retry
  // pointing, rather than a webhook aimed at a number Bulbula does not know.
  if (carrier.adapter.setInboundUrl === undefined) return { e164: e164.data, outcome: "imported" };
  const pointed = await carrier.adapter.setInboundUrl({
    credentials: carrier.credentials,
    providerNumberId: number.providerNumberId,
    url: engineWebhookUrl(carrier.id, "incoming"),
  });
  return pointed.ok
    ? { e164: e164.data, outcome: "imported" }
    : {
        e164: e164.data,
        outcome: "imported_not_routed",
        message: carrierFailure(carrier, pointed.error),
      };
}

/**
 * Imports numbers from the carrier account and points each at the engine.
 *
 * The client sends only the carrier's ids. The numbers themselves are listed again from
 * the carrier here, so a crafted request cannot import a number the account does not hold
 * or claim a capability it lacks.
 */
export async function importNumbers(input: {
  readonly provider: string;
  readonly providerNumberIds: readonly string[];
  readonly agentId: string | null;
}): Promise<ImportNumbersResult> {
  return runAction(adminOnly, async (context): Promise<ImportNumbersResult> => {
    const { db, workspace } = context;

    const requested = [...new Set(input.providerNumberIds)];
    if (requested.length === 0) return { status: "error", message: "Pick at least one number." };

    const agentMessage = await agentProblem(db, workspace.id, input.agentId);
    if (agentMessage !== null) return { status: "error", message: agentMessage };

    const resolved = await resolveCarrier(workspace.id, input.provider);
    if (!resolved.ok) return { status: "error", message: resolved.message };
    const { carrier } = resolved;
    if (carrier.adapter.listNumbers === undefined) {
      return { status: "error", message: noListApi(carrier.name) };
    }

    const listed = await carrier.adapter.listNumbers({ credentials: carrier.credentials });
    if (!listed.ok) return { status: "error", message: carrierFailure(carrier, listed.error) };
    const byId = new Map(listed.value.map((number) => [number.providerNumberId, number]));

    const results: ImportOutcome[] = [];
    // One at a time, so two requested ids for the same number cannot race each other.
    for (const providerNumberId of requested) {
      const number = byId.get(providerNumberId);
      if (number === undefined) {
        // The carrier no longer lists it, so its id is the only handle to report it by.
        results.push({
          e164: providerNumberId,
          outcome: "skipped",
          message: `This number is no longer on the ${carrier.name} account.`,
        });
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- see above
      const outcome = await importOne({
        db,
        workspaceId: workspace.id,
        carrier,
        number,
        agentId: input.agentId,
      });
      results.push(outcome);
    }

    context.revalidate("/numbers");
    return { status: "ok", results };
  });
}

/**
 * Adds a number on a carrier Bulbula cannot list numbers from (Exotel, Vonage). The user sets
 * the carrier's webhook by hand, from the URLs the import dialog shows.
 */
export async function addNumberManually(input: {
  readonly provider: string;
  readonly e164: string;
  readonly label?: string;
  readonly agentId: string | null;
}): Promise<NumberActionResult> {
  return runAction(adminOnly, async (context): Promise<NumberActionResult> => {
    const { db, workspace } = context;

    const e164 = e164Schema.safeParse(input.e164.trim());
    if (!e164.success) {
      return {
        status: "error",
        message: "Enter the number in E.164 form, such as +14155550100.",
      };
    }

    const agentMessage = await agentProblem(db, workspace.id, input.agentId);
    if (agentMessage !== null) return { status: "error", message: agentMessage };

    const resolved = await resolveCarrier(workspace.id, input.provider);
    if (!resolved.ok) return { status: "error", message: resolved.message };
    if (resolved.carrier.adapter.listNumbers !== undefined) {
      return {
        status: "error",
        message: `Import ${resolved.carrier.name} numbers from the account instead, so Bulbula can point them at the engine.`,
      };
    }

    const label = input.label?.trim();
    const activated = await activateNumber(db, workspace.id, {
      e164: e164.data,
      provider: resolved.carrier.id,
      providerNumberId: null,
      label: label === undefined || label === "" ? null : label,
      voiceEnabled: true,
      smsEnabled: false,
      inboundAgentId: input.agentId,
    });
    if (!activated.ok) return { status: "error", message: activated.message };

    context.revalidate("/numbers");
    return { status: "ok" };
  });
}

/**
 * Where the carrier sends one number's calls: `unsupported` when Bulbula cannot read or set
 * it, else the listed number (absent when the account no longer has it).
 */
async function carrierNumberFor(
  workspaceId: string,
  number: {
    readonly provider: string;
    readonly e164: string;
    readonly providerNumberId: string | null;
  },
): Promise<
  | { readonly kind: "unsupported" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "found";
      readonly carrier: Carrier;
      readonly number: CarrierNumber | undefined;
    }
> {
  const adapter = telephonyFor(number.provider);
  if (adapter?.listNumbers === undefined || adapter.setInboundUrl === undefined) {
    return { kind: "unsupported" };
  }
  const resolved = await resolveCarrier(workspaceId, number.provider);
  if (!resolved.ok) return { kind: "error", message: resolved.message };

  const listed = await adapter.listNumbers({ credentials: resolved.carrier.credentials });
  if (!listed.ok) {
    return { kind: "error", message: carrierFailure(resolved.carrier, listed.error) };
  }
  return {
    kind: "found",
    carrier: resolved.carrier,
    number: listed.value.find(
      (candidate) =>
        (number.providerNumberId !== null &&
          candidate.providerNumberId === number.providerNumberId) ||
        candidate.phoneNumber === number.e164,
    ),
  };
}

/**
 * Removes a number from Bulbula. Never releases it at the carrier.
 *
 * The row is kept, so historical calls still resolve the number. Afterwards the carrier's
 * webhook is cleared, but only when it still points at this engine: a webhook the user
 * aimed elsewhere is theirs.
 */
export async function removeNumber(numberId: string): Promise<RemoveNumberResult> {
  return runAction(adminOnly, async (context): Promise<RemoveNumberResult> => {
    const { db, workspace } = context;

    const removed = await db
      .update(schema.phoneNumber)
      .set({ releasedAt: new Date(), inboundAgentId: null })
      .where(
        and(
          eq(schema.phoneNumber.id, numberId),
          eq(schema.phoneNumber.workspaceId, workspace.id),
          // Conditional, so a second remove does not overwrite when it was removed.
          isNull(schema.phoneNumber.releasedAt),
        ),
      )
      .returning({
        e164: schema.phoneNumber.e164,
        provider: schema.phoneNumber.provider,
        providerNumberId: schema.phoneNumber.providerNumberId,
      });

    const number = removed[0];
    if (number === undefined) {
      return { status: "error", message: "That number is not in this workspace." };
    }
    // Queued as soon as the row is removed: whatever the carrier says next, the number
    // is gone from the page.
    context.revalidate("/numbers");

    const found = await carrierNumberFor(workspace.id, number);
    if (found.kind === "unsupported") return { status: "ok", carrier: "left_unchanged" };
    if (found.kind === "error")
      return { status: "ok", carrier: "reset_failed", message: found.message };

    const expectedUrl = engineWebhookUrl(number.provider, "incoming");
    if (found.number === undefined || !isSameWebhook(found.number.inboundUrl, expectedUrl)) {
      return { status: "ok", carrier: "left_unchanged" };
    }

    const cleared = await found.carrier.adapter.setInboundUrl?.({
      credentials: found.carrier.credentials,
      providerNumberId: found.number.providerNumberId,
      url: null,
    });
    if (cleared === undefined || (!cleared.ok && cleared.error.code === "unsupported")) {
      return { status: "ok", carrier: "left_unchanged" };
    }
    if (cleared.ok) return { status: "ok", carrier: "reset" };
    return {
      status: "ok",
      carrier: "reset_failed",
      message: carrierFailure(found.carrier, cleared.error),
    };
  });
}

/** Points a workspace number's carrier webhook at this engine. */
export async function pointNumberAtEngine(numberId: string): Promise<NumberActionResult> {
  return runAction(adminOnly, async (context): Promise<NumberActionResult> => {
    const { db, workspace } = context;

    const rows = await db
      .select({
        e164: schema.phoneNumber.e164,
        provider: schema.phoneNumber.provider,
        providerNumberId: schema.phoneNumber.providerNumberId,
      })
      .from(schema.phoneNumber)
      .where(
        and(
          eq(schema.phoneNumber.id, numberId),
          eq(schema.phoneNumber.workspaceId, workspace.id),
          isNull(schema.phoneNumber.releasedAt),
        ),
      )
      .limit(1);
    const number = rows[0];
    if (number === undefined) {
      return { status: "error", message: "That number is not in this workspace." };
    }

    const adapter = telephonyFor(number.provider);
    if (adapter?.setInboundUrl === undefined) {
      return {
        status: "error",
        message: `Bulbula cannot set the webhook through ${findProvider("telephony", number.provider)?.name ?? number.provider}. Set it in the carrier's console.`,
      };
    }
    const resolved = await resolveCarrier(workspace.id, number.provider);
    if (!resolved.ok) return { status: "error", message: resolved.message };

    // Numbers added before import existed may carry no carrier id, so it is looked up by number.
    let providerNumberId = number.providerNumberId;
    if (providerNumberId === null) {
      const found = await carrierNumberFor(workspace.id, number);
      if (found.kind === "error") return { status: "error", message: found.message };
      if (found.kind === "unsupported" || found.number === undefined) {
        return {
          status: "error",
          message: `${resolved.carrier.name} no longer lists ${number.e164}.`,
        };
      }
      providerNumberId = found.number.providerNumberId;
    }

    const pointed = await adapter.setInboundUrl({
      credentials: resolved.carrier.credentials,
      providerNumberId,
      url: engineWebhookUrl(number.provider, "incoming"),
    });
    if (!pointed.ok) {
      return { status: "error", message: carrierFailure(resolved.carrier, pointed.error) };
    }

    context.revalidate("/numbers");
    return { status: "ok" };
  });
}

/**
 * Points a number's inbound calls at an agent, or unbinds it.
 *
 * Until this happens the agent exists and nobody can call it, which is invisible from the
 * agent's own page.
 */
export async function setInboundAgent(input: {
  readonly numberId: string;
  /** Null unbinds the number, leaving it in the workspace. */
  readonly agentId: string | null;
}): Promise<NumberActionResult> {
  return runAction(
    {
      role: "admin",
      denied: { status: "error", message: "Only an owner or admin can change routing." },
    },
    async (context): Promise<NumberActionResult> => {
      // The module's agent check is the one that matters: without it a crafted request
      // could point this workspace's number at another tenant's agent, routing a real
      // caller into a stranger's prompt.
      const result = await pointNumberAtAgent(context.db, {
        workspaceId: context.workspace.id,
        numberId: input.numberId,
        agentId: input.agentId,
      });

      switch (result.status) {
        case "agent_unavailable":
          return { status: "error", message: "That agent is not available in this workspace." };
        case "number_unavailable":
          return { status: "error", message: "That number is not available in this workspace." };
        case "bound":
          context.revalidate("/numbers");
          return { status: "ok" };
      }
    },
  );
}
