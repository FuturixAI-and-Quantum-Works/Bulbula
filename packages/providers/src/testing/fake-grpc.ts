import { eventChannel, type GrpcStream } from "../google-cloud";

/** A gRPC failure as the clients raise it: a status code and Google's explanation. */
export type GrpcFailure = { readonly code: number; readonly details: string };

/**
 * A fake gRPC duplex call for the Google adapters' seam.
 *
 * Records what the adapter wrote, and lets a test push responses, end the call, or
 * fail it. Cancelling leaves `responses` open, so a test can deliver a response that
 * was already in flight when the adapter cancelled.
 */
export type FakeGrpcStream<Request, Response> = GrpcStream<Request> & {
  readonly requests: Request[];
  readonly isEnded: () => boolean;
  readonly isCancelled: () => boolean;
  readonly respond: (response: Response) => void;
  readonly complete: () => void;
  readonly fail: (failure: GrpcFailure) => void;
};

export function fakeGrpcStream<Request, Response>(): FakeGrpcStream<Request, Response> {
  const requests: Request[] = [];
  const channel = eventChannel<
    { readonly response: Response } | { readonly failure: GrpcFailure }
  >();
  let isEnded = false;
  let isCancelled = false;

  async function* responses(): AsyncIterable<Response> {
    for await (const item of channel.events) {
      if ("failure" in item) throw Object.assign(new Error(item.failure.details), item.failure);
      yield item.response;
    }
  }

  return {
    requests,
    write(request) {
      if (!isEnded && !isCancelled) requests.push(request);
    },
    end() {
      isEnded = true;
    },
    cancel() {
      isCancelled = true;
    },
    responses: responses(),
    isEnded: () => isEnded,
    isCancelled: () => isCancelled,
    respond: (response) => channel.push({ response }),
    complete: () => channel.close(),
    fail(failure) {
      channel.push({ failure });
      channel.close();
    },
  };
}

/** Lets queued promise callbacks run, so pushed responses reach the adapter. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    // Sequential on purpose: each round lets the previous round's callbacks run.
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

/** A dummy service account key file. The key is not a real key. */
export const dummyServiceAccountJson = JSON.stringify({
  type: "service_account",
  project_id: "voxai-test",
  client_email: "voxai@voxai-test.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----\n",
});
