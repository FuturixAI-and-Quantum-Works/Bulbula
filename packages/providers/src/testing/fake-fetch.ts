import type { TestContext } from "node:test";

export type RecordedRequest = {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | null;
  readonly contentType: string | null;
  readonly body: string | null;
  /** Every header, with names lower-cased, so a test can compare two requests' auth. */
  readonly headers: Readonly<Record<string, string>>;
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
    const allHeaders: Record<string, string> = {};
    headers.forEach((value, name) => {
      allHeaders[name] = value;
    });
    const request: RecordedRequest = {
      method: init?.method ?? "GET",
      url: String(input),
      authorization: headers.get("authorization"),
      contentType: headers.get("content-type"),
      body: body === undefined || body === null ? null : String(body),
      headers: allHeaders,
    };
    // Non-enumerable, so tests that compare a whole request with `deepStrictEqual` keep
    // comparing only the fields they list.
    Object.defineProperty(request, "headers", { enumerable: false });
    sent.push(request);
    const answer = respond(request);
    return Response.json(answer.json, { status: answer.status ?? 200 });
  });
  return sent;
}
