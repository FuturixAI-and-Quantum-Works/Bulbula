import { routeFromWebhook, type InboundRoute } from "./number-routing";

/** What asking one carrier about its numbers produced. */
export type CarrierCheck =
  | {
      readonly kind: "listed";
      /** The numbers on the carrier account, with where each sends its calls. */
      readonly numbers: readonly {
        readonly phoneNumber: string;
        readonly providerNumberId: string;
        readonly inboundUrl: string | null;
        readonly onTrunk: boolean;
      }[];
      /** This engine's incoming URL for the carrier. */
      readonly expectedUrl: string;
    }
  | {
      readonly kind: "unchecked";
      readonly reason: "manual" | "not_connected" | "unreachable";
      readonly message?: string;
    };

/**
 * The inbound route of each stored number on one carrier, keyed by row id.
 *
 * A row matches a listed number by the carrier's id, or by the number itself for rows
 * whose stored id is not the one the carrier lists (older rows, or a number re-added by
 * hand). A row the carrier does not list is `missing`.
 */
export function classifyRoutes(
  rows: readonly {
    readonly id: string;
    readonly e164: string;
    readonly providerNumberId: string | null;
  }[],
  check: CarrierCheck,
): ReadonlyMap<string, InboundRoute> {
  const routes = new Map<string, InboundRoute>();

  if (check.kind === "unchecked") {
    const route: InboundRoute =
      check.message === undefined
        ? { kind: "unchecked", reason: check.reason }
        : { kind: "unchecked", reason: check.reason, message: check.message };
    for (const row of rows) routes.set(row.id, route);
    return routes;
  }

  const byId = new Map(check.numbers.map((number) => [number.providerNumberId, number]));
  const byNumber = new Map(check.numbers.map((number) => [number.phoneNumber, number]));

  for (const row of rows) {
    const listed =
      (row.providerNumberId === null ? undefined : byId.get(row.providerNumberId)) ??
      byNumber.get(row.e164);
    if (listed === undefined) routes.set(row.id, { kind: "missing" });
    else if (listed.onTrunk) routes.set(row.id, { kind: "trunk" });
    else routes.set(row.id, routeFromWebhook(listed.inboundUrl, check.expectedUrl));
  }
  return routes;
}
