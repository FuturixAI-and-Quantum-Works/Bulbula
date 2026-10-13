"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { e164Schema, findProvider, telephonyProviderIdSchema } from "@voxai/core";
import { getCredential, getDb, schema } from "@voxai/db";
import { telephonyFor, type AvailableNumber } from "@voxai/providers";
import { serverEnv } from "../../../lib/env";
import { canAdminister, requireWorkspace } from "../../../lib/session";

/**
 * Phone number mutations: searching a carrier's inventory, buying, releasing, and
 * pointing a number at an agent.
 *
 * ## Why buying is not one action
 *
 * Buying a number spends money at the carrier *and* writes a row here, and the two can
 * come apart in a way that matters: if the carrier succeeds and our insert fails, the
 * workspace is paying monthly for a number nothing in the product knows about. So
 * `buyNumber` orders the carrier operation first and treats a failed insert as a
 * condition to report loudly with the number in the message, rather than swallowing it
 * — an operator can then find the number in the carrier's console. Releasing it
 * automatically on a failed insert would be worse: a release is irreversible and the
 * insert failure may be transient.
 *
 * ## Why the webhook URL is computed here
 *
 * `buyNumber` takes the URL the carrier should POST inbound calls to, and it has to be
 * the engine's public address rather than the dashboard's. Getting it wrong produces a
 * number that rings and reaches nobody, which is invisible until someone calls it.
 */

export type NumberActionResult =
  { readonly status: "ok" } | { readonly status: "error"; readonly message: string };

/**
 * Where a carrier should send inbound calls for a number we own.
 *
 * The engine's public URL, not the app's. `PUBLIC_ENGINE_URL` is what the outside world
 * can reach, where `ENGINE_INTERNAL_URL` is only routable inside the private network —
 * a carrier given the internal address gets a connection refused on every inbound call.
 */
function inboundWebhookUrl(): string {
  return `${serverEnv().PUBLIC_ENGINE_URL.replace(/\/$/, "")}/telephony/inbound`;
}

/**
 * Resolves the adapter for a provider, with its stored credentials.
 *
 * Three separate failures, each reported distinctly because each has a different fix:
 * the provider is not one we have implemented, the workspace has not connected it, or
 * the provider cannot provision numbers at all.
 */
async function resolveProvisioner(params: {
  readonly workspaceId: string;
  readonly providerId: string;
}): Promise<
  | {
      readonly ok: true;
      readonly adapter: NonNullable<ReturnType<typeof telephonyFor>>;
      readonly credentials: Readonly<Record<string, string>>;
    }
  | { readonly ok: false; readonly message: string }
> {
  const parsedId = telephonyProviderIdSchema.safeParse(params.providerId);
  if (!parsedId.success) {
    return { ok: false, message: "That is not a telephony provider we support." };
  }

  const provider = findProvider("telephony", parsedId.data);
  if (provider === undefined || provider.kind !== "telephony") {
    return { ok: false, message: "That is not a telephony provider we support." };
  }

  if (!provider.numberProvisioning) {
    return {
      ok: false,
      message: `${provider.name} does not offer number provisioning through its API. Buy the number in their console and add it here.`,
    };
  }

  const adapter = telephonyFor(parsedId.data);
  if (adapter === undefined) {
    return {
      ok: false,
      message: `${provider.name} is in the catalogue but has no adapter yet, so numbers cannot be bought through it.`,
    };
  }

  const credentials = await getCredential({
    workspaceId: params.workspaceId,
    provider: parsedId.data,
  });

  if (!credentials.ok) {
    // The provider's own message names the fix, which is to connect the credential.
    return { ok: false, message: credentials.error.message };
  }

  return { ok: true, adapter, credentials: credentials.value };
}

export type SearchNumbersResult =
  | { readonly status: "ok"; readonly numbers: readonly AvailableNumber[] }
  | { readonly status: "error"; readonly message: string };

/**
 * Searches a carrier's inventory.
 *
 * A read, but a server action rather than a page query because it hits a third party
 * with the workspace's credentials and takes an argument the user types. Doing it in a
 * server component would mean the search terms lived in the URL and every navigation
 * re-billed the carrier's lookup.
 */
export async function searchAvailableNumbers(input: {
  readonly provider: string;
  readonly country: string;
  readonly areaCode?: string;
}): Promise<SearchNumbersResult> {
  const { workspace } = await requireWorkspace();

  if (!canAdminister(workspace.role)) {
    return { status: "error", message: "Only an owner or admin can buy numbers." };
  }

  // ISO 3166-1 alpha-2, which is what the adapters take. Validated here rather than
  // passed through, because a malformed country reaches the carrier as a bad request
  // whose error message is theirs rather than ours.
  const country = input.country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) {
    return { status: "error", message: "Pick a country." };
  }

  const areaCode = input.areaCode?.trim();
  if (areaCode !== undefined && areaCode !== "" && !/^\d{2,6}$/.test(areaCode)) {
    return { status: "error", message: "An area code is 2 to 6 digits." };
  }

  const resolved = await resolveProvisioner({
    workspaceId: workspace.id,
    providerId: input.provider,
  });
  if (!resolved.ok) {
    return { status: "error", message: resolved.message };
  }

  const { adapter, credentials } = resolved;
  if (adapter.searchNumbers === undefined) {
    return {
      status: "error",
      message: `${adapter.providerId} cannot search for numbers through its API.`,
    };
  }

  // Omitted rather than passed as `undefined`: the parameter is optional and under
  // `exactOptionalPropertyTypes` an explicit `undefined` is a different type from an
  // absent key.
  const result = await adapter.searchNumbers(
    areaCode === undefined || areaCode === ""
      ? { credentials, country }
      : { credentials, country, areaCode },
  );

  if (!result.ok) {
    return { status: "error", message: result.error.message };
  }

  return { status: "ok", numbers: result.value };
}

/**
 * Buys a number and records it.
 *
 * See the note at the top of this file about the ordering: the carrier is charged
 * first, so a failed insert is reported with the number in the message rather than
 * being silently released.
 */
export async function buyNumber(input: {
  readonly provider: string;
  readonly phoneNumber: string;
  readonly country: string;
  readonly label?: string;
}): Promise<NumberActionResult> {
  const { workspace } = await requireWorkspace();

  if (!canAdminister(workspace.role)) {
    return { status: "error", message: "Only an owner or admin can buy numbers." };
  }

  const parsedNumber = e164Schema.safeParse(input.phoneNumber);
  if (!parsedNumber.success) {
    return { status: "error", message: "That is not a valid phone number." };
  }

  const resolved = await resolveProvisioner({
    workspaceId: workspace.id,
    providerId: input.provider,
  });
  if (!resolved.ok) {
    return { status: "error", message: resolved.message };
  }

  const { adapter, credentials } = resolved;
  if (adapter.buyNumber === undefined) {
    return {
      status: "error",
      message: `${adapter.providerId} cannot buy numbers through its API.`,
    };
  }

  const db = getDb();

  /*
    Refuse before spending money if we already hold this number.

    `phone_number.e164` is unique across the platform, so the insert below would fail
    anyway — but it would fail *after* the carrier charged us, which is the expensive
    ordering. This also catches the case where another workspace holds it, where the
    unique index gives no usable message.
  */
  const existing = await db
    .select({ workspaceId: schema.phoneNumber.workspaceId })
    .from(schema.phoneNumber)
    .where(eq(schema.phoneNumber.e164, parsedNumber.data))
    .limit(1);

  const held = existing[0];
  if (held !== undefined) {
    return {
      status: "error",
      message:
        held.workspaceId === workspace.id
          ? "This workspace already has that number."
          : "That number is already in use on this platform. Search again for another.",
    };
  }

  const purchase = await adapter.buyNumber({
    credentials,
    phoneNumber: parsedNumber.data,
    voiceWebhookUrl: inboundWebhookUrl(),
  });

  if (!purchase.ok) {
    return { status: "error", message: purchase.error.message };
  }

  try {
    await db.insert(schema.phoneNumber).values({
      workspaceId: workspace.id,
      e164: parsedNumber.data,
      provider: adapter.providerId,
      providerNumberId: purchase.value.providerNumberId,
      country: input.country.trim().toUpperCase(),
      label: input.label?.trim() === "" ? null : (input.label?.trim() ?? null),
    });
  } catch (cause) {
    /*
      The carrier has charged us and we could not record it. Reported with the number
      itself, so an operator can find it in the carrier's console and either add it by
      hand or release it there.

      Deliberately not auto-released: a release is irreversible, and this failure is
      most likely transient (a connection blip), so destroying a number the workspace
      now owns would turn a recoverable bookkeeping problem into a permanent loss.
    */
    throw new Error(
      `Bought ${parsedNumber.data} from ${adapter.providerId} but could not save it. The number is live at the carrier and must be added by hand or released there.`,
      { cause },
    );
  }

  revalidatePath("/numbers");
  return { status: "ok" };
}

/**
 * Releases a number back to the carrier.
 *
 * Soft-deleted here rather than removed: `phone_number.releasedAt` exists so
 * historical calls still resolve the number they were placed from. A hard delete would
 * be a foreign-key violation against every call that used it, and cascading would
 * destroy the billing record.
 */
export async function releaseNumber(numberId: string): Promise<NumberActionResult> {
  const { workspace } = await requireWorkspace();

  if (!canAdminister(workspace.role)) {
    return { status: "error", message: "Only an owner or admin can release numbers." };
  }

  const db = getDb();

  // Workspace-scoped, so a number id from another tenant is simply not found. This is
  // the ownership check as well as the read.
  const rows = await db
    .select({
      e164: schema.phoneNumber.e164,
      provider: schema.phoneNumber.provider,
      providerNumberId: schema.phoneNumber.providerNumberId,
      releasedAt: schema.phoneNumber.releasedAt,
    })
    .from(schema.phoneNumber)
    .where(
      and(eq(schema.phoneNumber.id, numberId), eq(schema.phoneNumber.workspaceId, workspace.id)),
    )
    .limit(1);

  const number = rows[0];
  if (number === undefined) {
    return { status: "error", message: "That number is not in this workspace." };
  }
  if (number.releasedAt !== null) {
    return { status: "error", message: "That number has already been released." };
  }

  const adapter = telephonyFor(number.provider);

  /*
    Tell the carrier first, when we can.

    A number marked released here but still live at the carrier keeps billing the
    customer monthly, which is the failure worth avoiding — so the local write only
    happens after the carrier confirms. For a provider with no provisioning API there is
    nothing to call, and the row is marked released so the product stops offering it
    while the customer removes it at the provider themselves.
  */
  if (adapter?.releaseNumber !== undefined && number.providerNumberId !== null) {
    const credentials = await getCredential({
      workspaceId: workspace.id,
      provider: number.provider,
    });

    // An unreadable credential means we cannot ask the carrier, and therefore cannot
    // prove the number stopped billing. The local row stays unreleased rather than
    // claiming something we did not verify.
    if (!credentials.ok) {
      return { status: "error", message: credentials.error.message };
    }

    const released = await adapter.releaseNumber({
      credentials: credentials.value,
      providerNumberId: number.providerNumberId,
    });

    if (!released.ok) {
      return {
        status: "error",
        message: `${number.e164} could not be released at the carrier: ${released.error.message}`,
      };
    }
  }

  await db
    .update(schema.phoneNumber)
    .set({
      releasedAt: new Date(),
      // Unbound as it is released, so an agent is not left pointing at a number that no
      // longer reaches it.
      inboundAgentId: null,
    })
    .where(
      and(
        eq(schema.phoneNumber.id, numberId),
        eq(schema.phoneNumber.workspaceId, workspace.id),
        // Conditional, so two operators releasing at once do not both write a
        // `releasedAt` and lose the real one.
        isNull(schema.phoneNumber.releasedAt),
      ),
    );

  revalidatePath("/numbers");
  return { status: "ok" };
}

/**
 * Points a number's inbound calls at an agent, or unbinds it.
 *
 * The write that makes an inbound agent reachable. Until it happens the agent exists
 * and nobody can call it, which is invisible from the agent's own page.
 */
export async function setInboundAgent(input: {
  readonly numberId: string;
  /** Null unbinds the number, leaving it in the workspace. */
  readonly agentId: string | null;
}): Promise<NumberActionResult> {
  const { workspace } = await requireWorkspace();

  if (!canAdminister(workspace.role)) {
    return { status: "error", message: "Only an owner or admin can change routing." };
  }

  const db = getDb();

  /*
    Both ids verified against this workspace before the write.

    The agent check is the one that matters: without it a crafted request could point
    this workspace's number at another tenant's agent, which would route a real caller
    into a stranger's prompt.
  */
  if (input.agentId !== null) {
    const agentRows = await db
      .select({ id: schema.agent.id })
      .from(schema.agent)
      .where(
        and(
          eq(schema.agent.id, input.agentId),
          eq(schema.agent.workspaceId, workspace.id),
          isNull(schema.agent.archivedAt),
        ),
      )
      .limit(1);

    if (agentRows.length === 0) {
      return { status: "error", message: "That agent is not available in this workspace." };
    }
  }

  const updated = await db
    .update(schema.phoneNumber)
    .set({ inboundAgentId: input.agentId })
    .where(
      and(
        eq(schema.phoneNumber.id, input.numberId),
        eq(schema.phoneNumber.workspaceId, workspace.id),
        isNull(schema.phoneNumber.releasedAt),
      ),
    )
    .returning({ id: schema.phoneNumber.id });

  if (updated.length === 0) {
    return { status: "error", message: "That number is not available in this workspace." };
  }

  revalidatePath("/numbers");
  return { status: "ok" };
}
