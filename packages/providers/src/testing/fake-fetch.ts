import type { TestContext } from "node:test";

export type RecordedRequest = {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | null;
  readonly contentType: string | null;
  readonly body: string | null;
};

/**
 * Replaces `fetch` for one test. Each request is recorded, then answered with the JSON and
 * status `respond` returns for it.
 */
export function scriptFetch(
  t: TestContext,
  respond: (request: RecordedRequest) => { readonly status?: number; readonly json: unknown },
): RecordedRequest[] {
  const sent: RecordedRequest[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const body = init?.body;
    const request: RecordedRequest = {
      method: init?.method ?? "GET",
      url: String(input),
      authorization: headers.get("authorization"),
      contentType: headers.get("content-type"),
      body: body === undefined || body === null ? null : String(body),
    };
    sent.push(request);
    const answer = respond(request);
    return Response.json(answer.json, { status: answer.status ?? 200 });
  });
  return sent;
}
