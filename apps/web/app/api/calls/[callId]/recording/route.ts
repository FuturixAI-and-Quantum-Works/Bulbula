import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import { requireWorkspace } from "../../../../../lib/session";

/**
 * A call's recording, streamed through us rather than linked from the carrier.
 *
 * ## Why this route exists at all
 *
 * The obvious alternative is to put `call.recordingUrl` straight into the player's
 * `src`, and it is wrong twice over. That URL is the *carrier's*, and its own schema
 * comment says it is time-limited — some providers sign it to expire well before
 * their retention window — so a page built on it works today and breaks silently
 * next week. It is also outside our control entirely: handing a browser a
 * third-party URL means the audio of a customer's phone call is fetched from a host
 * we do not own, with whatever access rules they happen to have.
 *
 * ## The authorization boundary
 *
 * This is the most sensitive route in the product: it serves the audio of a real
 * conversation with a real person. Two things make it safe, and both are necessary.
 *
 * `requireWorkspace()` establishes who is asking and which workspace they are
 * currently in — it reads the active organization from the session rather than from
 * anything in the request, so a caller cannot name a workspace.
 *
 * The lookup then filters on `workspaceId` *and* `callId` in one `where`. Not a
 * fetch followed by a comparison: there is no point at which this handler holds a
 * row it is not allowed to serve. A miss returns 404 rather than 403, so the
 * response does not confirm that the id exists in some other workspace.
 *
 * ## Streaming is not implemented, and says so
 *
 * Object storage is not configured in every environment — `render.yaml` notes Render
 * has no storage product, so this is S3 or R2 — and the S3 client lives in
 * `apps/worker`, which the web app does not depend on. Rather than adding that
 * dependency speculatively, this returns 503 with a plain explanation when the
 * bucket is unset.
 *
 * That is deliberate over the alternative of redirecting to `recordingUrl`. A
 * redirect would appear to work, and would quietly reintroduce both problems above —
 * an expiring link, and the customer's audio served from a host we do not control.
 * A route that says "not configured" is honest; one that leaks is not.
 */

/** Whether object storage is configured in this environment. */
function storageBucket(): string | null {
  const bucket = process.env["S3_BUCKET"];
  return bucket === undefined || bucket === "" ? null : bucket;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ callId: string }> },
): Promise<Response> {
  const { callId } = await params;

  // Establishes the session and the active workspace. Redirects when there is no
  // session, which for a media request the browser follows to the sign-in page — the
  // audio element then fails to decode it and the player reports the failure, which
  // is the correct outcome for an expired session.
  const { workspace } = await requireWorkspace();

  const db = getDb();
  const rows = await db
    .select({
      recordingStorageKey: schema.call.recordingStorageKey,
      recordingBytes: schema.call.recordingBytes,
    })
    .from(schema.call)
    // Both predicates in one clause. This is the line that stops one customer
    // fetching another's call audio.
    .where(and(eq(schema.call.id, callId), eq(schema.call.workspaceId, workspace.id)))
    .limit(1);

  const call = rows[0];
  if (call === undefined) {
    // Deliberately indistinguishable from a call that does not exist.
    return new Response("Not found", { status: 404 });
  }

  if (call.recordingStorageKey === null) {
    // The carrier may still have it; we have not fetched it. The detail page
    // distinguishes these two states before it ever renders a player, so reaching
    // here means a stale page.
    return new Response("No stored recording for this call", { status: 404 });
  }

  const bucket = storageBucket();
  if (bucket === null) {
    return new Response(
      "Recording playback is not available: object storage is not configured in this environment.",
      {
        status: 503,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          // Never cached. The answer changes the moment storage is configured.
          "cache-control": "no-store",
        },
      },
    );
  }

  /*
    The remaining work, once the S3 client is available to this app: fetch the object
    at `recordingStorageKey` and stream it back, forwarding the request's `Range`
    header and the response's `Accept-Ranges`, `Content-Range`, and `Content-Length`.

    Range support is the part that matters rather than an optimisation. `<audio>`
    seeks by issuing a range request, so without it the browser downloads a
    twenty-minute recording in full before the user can scrub to the middle — and
    `recordingBytes` is already stored for exactly this response's `Content-Length`.
  */
  return new Response("Recording streaming is not implemented yet.", {
    status: 501,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
