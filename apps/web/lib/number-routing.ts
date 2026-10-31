import type { CarrierNumber } from "@voxai/providers";
import type { ActionResult } from "./action-result";

/**
 * Where a workspace's phone numbers send their inbound calls, as the numbers page and its
 * actions see it.
 *
 * Bulbula never buys or releases a number. A number lives on the user's own carrier account,
 * and Bulbula imports it, points its incoming-call webhook at this install's engine, and
 * decides which agent answers. So a number has two independent ways to reach nobody: no
 * agent is attached, or the carrier sends its calls somewhere other than this engine. The
 * second is invisible from inside Bulbula unless the carrier is asked, which is what
 * `InboundRoute` records.
 */

/** Where the carrier sends a number's inbound calls, as last checked. */
export type InboundRoute =
  /** The carrier's webhook is this engine's incoming URL for that carrier. */
  | { readonly kind: "engine" }
  /** The carrier sends calls to another URL, or to none (`url` null). */
  | { readonly kind: "elsewhere"; readonly url: string | null }
  /** The carrier account no longer has this number. */
  | { readonly kind: "missing" }
  /**
   * A SIP trunk owns the number's routing (Twilio Elastic SIP Trunking). Bulbula does not take
   * a number off a trunk; the user removes it from the trunk in the carrier's console.
   */
  | { readonly kind: "trunk" }
  /**
   * Not checked. `manual`: the carrier has no API to read a number's webhook (Exotel,
   * Vonage). `not_connected`: the workspace has no credential for the carrier.
   * `unreachable`: the carrier's API failed, with its message.
   */
  | {
      readonly kind: "unchecked";
      readonly reason: "manual" | "not_connected" | "unreachable";
      readonly message?: string;
    };

/** Something about a number that means a call to it will not reach an agent. */
export type NumberProblem = "no_agent" | "not_routed" | "missing";

export type NumberRow = {
  readonly id: string;
  readonly e164: string;
  readonly provider: string;
  readonly providerName: string;
  readonly label: string | null;
  readonly country: string | null;
  readonly voiceEnabled: boolean;
  readonly smsEnabled: boolean;
  readonly inboundAgentId: string | null;
  readonly inboundAgentName: string | null;
  readonly route: InboundRoute;
  /** Whether Bulbula can point this number's webhook at the engine through the carrier API. */
  readonly canPointAtEngine: boolean;
};

/**
 * The problems to flag on a row, most severe first.
 *
 * An unchecked route is not a problem: a manual carrier is not wrong, only unverifiable,
 * and the row says so in its own words rather than warning.
 */
export function numberProblems(row: Pick<NumberRow, "voiceEnabled" | "inboundAgentId" | "route">) {
  const problems: NumberProblem[] = [];
  if (row.route.kind === "missing") problems.push("missing");
  if (row.route.kind === "elsewhere" || row.route.kind === "trunk") problems.push("not_routed");
  if (row.voiceEnabled && row.inboundAgentId === null) problems.push("no_agent");
  return problems;
}

/**
 * The banner above the numbers table: how many numbers will not reach an agent, and why.
 *
 * A number counts once however many things are wrong with it, so the title's count is of
 * numbers and the sentences below it are of causes. Null when every number is fine.
 */
export function numberProblemSummary(
  rows: readonly Pick<NumberRow, "voiceEnabled" | "inboundAgentId" | "route">[],
): { readonly title: string; readonly detail: string } | null {
  let unreachable = 0;
  let notRouted = 0;
  let noAgent = 0;
  let missing = 0;
  for (const row of rows) {
    const problems = numberProblems(row);
    if (problems.length === 0) continue;
    unreachable += 1;
    if (problems.includes("not_routed")) notRouted += 1;
    if (problems.includes("no_agent")) noAgent += 1;
    if (problems.includes("missing")) missing += 1;
  }
  if (unreachable === 0) return null;

  const causes: string[] = [];
  if (notRouted > 0) {
    causes.push(
      notRouted === 1
        ? "One sends its calls to another URL."
        : `${notRouted} send their calls to another URL.`,
    );
  }
  if (noAgent > 0) {
    causes.push(noAgent === 1 ? "One has no agent chosen." : `${noAgent} have no agent chosen.`);
  }
  if (missing > 0) {
    causes.push(
      missing === 1
        ? "One is no longer on its carrier account."
        : `${missing} are no longer on their carrier account.`,
    );
  }
  const fixes = unreachable === 1 ? "it" : unreachable === 2 ? "both" : "them";
  causes.push(`Callers hear nothing until you fix ${fixes}.`);

  return {
    title:
      unreachable === 1
        ? "1 number won't reach an agent"
        : `${unreachable} numbers won't reach an agent`,
    detail: causes.join(" "),
  };
}

/**
 * A country's name from its ISO 3166 code, for the line under a number. Falls back to the
 * code itself when the runtime does not know it, so a row never loses the information.
 */
export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

function parseWebhookUrl(value: string): URL | null {
  try {
    return new URL(value.trim());
  } catch {
    return null;
  }
}

function webhookPath(url: URL): string {
  return url.pathname.replace(/\/+$/, "");
}

/**
 * Whether two webhook URLs name the same endpoint.
 *
 * Carriers echo back what they were given, but a user who set the URL by hand may have
 * typed a trailing slash or an uppercase host, and those still reach the engine. The query
 * string is ignored for the same reason: it carries nothing the route depends on.
 */
export function isSameWebhook(actual: string | null, expected: string): boolean {
  if (actual === null || actual.trim() === "") return false;
  const left = parseWebhookUrl(actual);
  const right = parseWebhookUrl(expected);
  if (left === null || right === null) return false;
  return (
    left.protocol === right.protocol &&
    left.host.toLowerCase() === right.host.toLowerCase() &&
    webhookPath(left) === webhookPath(right)
  );
}

/** Where the carrier sends a listed number's calls, for the import dialog. */
export function candidateRoute(
  number: Pick<CarrierNumber, "onTrunk" | "inboundUrl">,
  expectedUrl: string,
): ImportCandidate["route"] {
  if (number.onTrunk) return "trunk";
  if (number.inboundUrl === null) return "none";
  return isSameWebhook(number.inboundUrl, expectedUrl) ? "engine" : "elsewhere";
}

// ------------------------------------------------------------- action contracts

export type NumberActionResult = ActionResult<{ readonly status: "ok" }>;

/** One number on the carrier account, as the import dialog lists it. */
export type ImportCandidate = {
  readonly providerNumberId: string;
  readonly e164: string;
  /** The carrier's own friendly name for the number, when it has one. */
  readonly label: string | null;
  readonly voice: boolean;
  readonly sms: boolean;
  /**
   * Where the carrier sends its calls today. `trunk`: a SIP trunk owns its routing, so an
   * import adds it without pointing it at the engine.
   */
  readonly route: "engine" | "elsewhere" | "none" | "trunk";
  /**
   * Whether it can be imported. A number is active in at most one workspace on an install,
   * because the engine finds the answering workspace from the dialled number alone.
   */
  readonly availability: "available" | "in_this_workspace" | "in_another_workspace";
};

export type ListCarrierNumbersResult = ActionResult<{
  readonly status: "ok";
  readonly numbers: readonly ImportCandidate[];
}>;

export type ImportOutcome = {
  readonly e164: string;
  /**
   * `imported`: in the workspace and pointed at the engine. `imported_not_routed`: in the
   * workspace, but pointing the carrier's webhook failed, with the carrier's message.
   * `skipped`: not imported, with the reason.
   */
  readonly outcome: "imported" | "imported_not_routed" | "skipped";
  readonly message?: string;
};

export type ImportNumbersResult = ActionResult<{
  readonly status: "ok";
  readonly results: readonly ImportOutcome[];
}>;

/**
 * Removing a number from Bulbula never releases it at the carrier. `carrier` says what
 * happened to its webhook: `reset` cleared it, `left_unchanged` means the carrier offers
 * no way to clear it (or it pointed elsewhere already), `reset_failed` carries the reason.
 */
export type RemoveNumberResult =
  | {
      readonly status: "ok";
      readonly carrier: "reset" | "left_unchanged" | "reset_failed";
      readonly message?: string;
    }
  | { readonly status: "error"; readonly message: string };

/** A connected carrier, as the import dialog offers it. */
export type ImportableCarrier = {
  readonly id: string;
  readonly name: string;
  /** `list`: Bulbula reads the account's numbers. `manual`: the user types the number in. */
  readonly mode: "list" | "manual";
  /** The URL the carrier must send incoming calls to, shown in manual instructions. */
  readonly incomingUrl: string;
  /** The status callback URL, for carriers whose setup asks for one. */
  readonly statusUrl: string;
};

/** The route a carrier's current webhook implies, given the URL this engine expects. */
export function routeFromWebhook(actual: string | null, expected: string): InboundRoute {
  return isSameWebhook(actual, expected) ? { kind: "engine" } : { kind: "elsewhere", url: actual };
}
