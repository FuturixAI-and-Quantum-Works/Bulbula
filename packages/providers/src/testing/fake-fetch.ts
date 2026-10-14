import type { TestContext } from "node:test";

export type RecordedRequest = {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | null;
  readonly contentType: string | null;
  /** A string body as sent. Null for no body and for a multipart one, which is in `form`. */
  readonly body: string | null;
  /** Every header, with names lower-cased, so a test can compare two requests' auth. */
  readonly headers: Readonly<Record<string, string>>;
  /** A multipart body. Null when the body was not `FormData`. */
  readonly form: FormData | null;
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
    const form = body instanceof FormData ? body : null;
    const request: RecordedRequest = {
      method: init?.method ?? "GET",
      url: String(input),
      authorization: headers.get("authorization"),
      contentType: headers.get("content-type"),
      body: body === undefined || body === null || form !== null ? null : String(body),
      headers: allHeaders,
      form,
    };
    // Non-enumerable, so tests that compare a whole request with `deepStrictEqual` keep
    // comparing only the fields they list.
    Object.defineProperty(request, "headers", { enumerable: false });
    Object.defineProperty(request, "form", { enumerable: false });
    sent.push(request);
    const answer = respond(request);
    return Response.json(answer.json, { status: answer.status ?? 200 });
  });
  return sent;
}
