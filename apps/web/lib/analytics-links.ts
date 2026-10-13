import type { CallDirection, CallStatus, HangupReason } from "@voxai/core";

/**
 * Where a chart bar or a breakdown row leads: the Calls list, filtered.
 *
 * Uses exactly the parameters `callFiltersSchema` parses, so what the page counted and
 * what the list shows are the same calls. The day bounds are UTC days on both sides.
 */
export type CallsDrill = {
  readonly from: string;
  readonly to: string;
  readonly status?: CallStatus;
  readonly direction?: CallDirection;
  readonly agentId?: string;
  readonly hangupReason?: HangupReason;
};

export function callsHref(drill: CallsDrill): string {
  const query = new URLSearchParams();
  query.set("from", drill.from);
  query.set("to", drill.to);
  if (drill.status !== undefined) query.set("status", drill.status);
  if (drill.direction !== undefined) query.set("direction", drill.direction);
  if (drill.agentId !== undefined) query.set("agentId", drill.agentId);
  if (drill.hangupReason !== undefined) query.set("hangupReason", drill.hangupReason);
  return `/calls?${query.toString()}`;
}
