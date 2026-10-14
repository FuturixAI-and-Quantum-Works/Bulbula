import { err, ok } from "@voxai/core";
import { closeDb, getCredential } from "@voxai/db";
import { z } from "zod";
import { CallManager } from "./calls/manager.js";
import { createCallSetup } from "./calls/setup.js";
import { readEnv } from "./env.js";
import { createEngineServer } from "./http/server.js";
import type { WebhookIntakeStore } from "./http/webhook-intake.js";
import { configureLogging, log } from "./log.js";
import {
  applyProviderStatus,
  attachRecording,
  findCallWorkspace,
  findInboundAgent,
} from "./store/call.js";

/**
 * The engine process: start up, serve calls, drain, stop.
 *
 * ## Why shutdown is the most carefully written part of this file
 *
 * Everything else here is four lines of wiring. Shutdown is not, because a voice worker is
 * the one service in this product where a deploy can be heard by a customer. `render.yaml`
 * says why it allows 240 seconds: "a call in progress needs time to say goodbye and flush its
 * transcript rather than dropping mid-sentence."
 *
 * The sequence, and why it is this order:
 *
 * 1. **Stop accepting new work, synchronously.** `drain()` sets its flag before it awaits
 *    anything, so a call arriving in the same tick as the SIGTERM is refused. The health check
 *    starts answering 503 at the same moment, which takes the instance out of rotation.
 * 2. **Close the listener.** New connections are refused at the socket while existing ones
 *    keep running. Doing this *before* waiting is what stops the drain window being spent on
 *    calls that started after the signal.
 * 3. **Wait for the calls.** Up to `DRAIN_TIMEOUT_SEC`, then abort what remains so each
 *    session's teardown gets a chance to write its final record.
 * 4. **Close the database pool last.** Every step above writes transcript turns and call
 *    records; closing the pool before them would turn a graceful drain into a call that
 *    finished cleanly and lost its transcript.
 *
 * ## Why the process does not exit on an unhandled rejection
 *
 * Node's default is to crash, and for most services that is right. Here it means one bad
 * provider response takes down every concurrent call on the instance. Every call already runs
 * inside an error boundary in `CallManager`, so a rejection reaching this handler is a bug we
 * have not found — logged loudly, with the process kept alive for the calls that are fine.
 * That is a deliberate trade, and it is only defensible because the boundary below it exists.
 */

/**
 * The name of whatever a rejection carried.
 *
 * `unhandledRejection` hands over the rejection value, which can be anything at all — an
 * `Error`, a provider `Response`, a string. Narrowed with a schema rather than a `typeof`
 * chain, and only the constructor name is kept: the value itself may hold request headers, and
 * this is the one place an unsanitised one could reach a log.
 */
function errorName(cause: unknown): string {
  const parsed = z.instanceof(Error).safeParse(cause);
  return parsed.success ? parsed.data.name : "unknown";
}

/** The webhook intake's store, backed by the real database. */
const webhookStore: WebhookIntakeStore = {
  workspaceForNumber: async (dialled) => {
    const routed = await findInboundAgent(dialled);
    return routed.ok ? ok(routed.value.workspaceId) : err(routed.error);
  },
  workspaceForCall: async (params) => {
    const call = await findCallWorkspace(params);
    return call.ok ? ok(call.value.workspaceId) : err(call.error);
  },
  credentialsFor: getCredential,
  applyProviderStatus,
  attachRecording,
};

async function main(): Promise<void> {
  // Parsed first, and throws on failure. A process that cannot build a reachable stream URL
  // has nothing useful to do, and failing at boot is far better than accepting a call and
  // failing halfway through it.
  const env = readEnv();
  configureLogging(env.LOG_LEVEL);

  const calls = new CallManager(env);
  const setup = createCallSetup({ env, calls });
  const engine = createEngineServer({ env, calls, setup, webhookStore });

  log.info("The engine is starting.", {
    nodeEnv: env.NODE_ENV,
    // The origin, never a credential. `PUBLIC_ENGINE_URL` is public by definition.
    publicUrl: env.PUBLIC_ENGINE_URL,
    drainTimeoutSec: env.DRAIN_TIMEOUT_SEC,
  });

  if (env.ENGINE_INTERNAL_TOKEN === undefined) {
    log.warn("ENGINE_INTERNAL_TOKEN is unset, so POST /calls accepts any caller.", {
      nodeEnv: env.NODE_ENV,
    });
  }

  if (env.ENGINE_STUB_PROVIDERS) {
    log.warn(
      "ENGINE_STUB_PROVIDERS is on: every call runs on stub providers and no real transcriber, model or voice is used.",
      { nodeEnv: env.NODE_ENV },
    );
  }

  if (env.OUTBOUND_ALLOW_PRIVATE_NETWORKS) {
    log.warn(
      "OUTBOUND_ALLOW_PRIVATE_NETWORKS is on, so agent HTTP tools can reach private and internal addresses.",
      { nodeEnv: env.NODE_ENV },
    );
  }

  if (env.WEB_APP_ORIGIN === undefined) {
    log.warn("WEB_APP_ORIGIN is unset, so browser test calls are refused.", {
      nodeEnv: env.NODE_ENV,
    });
  }

  await engine.listen();

  /** Guards against a second signal starting a second shutdown mid-drain. */
  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      log.warn("A second shutdown signal arrived; the drain is already running.", { signal });
      return;
    }
    shuttingDown = true;

    log.info("Shutting down.", { signal, activeCalls: calls.activeCount });

    // Refuses new calls immediately — the flag is set before any await — and starts the wait
    // for the calls in flight. Kicked off before the listener closes so the two overlap.
    const drained = calls.drain();

    // The listener goes down while live calls keep their sockets. A carrier that dials us now
    // gets a connection refusal and will use its failover, which is a better outcome than
    // being answered by an instance that is going away.
    await engine.close();
    await drained;

    // Last, because everything above writes transcripts and call records.
    await closeDb();

    log.info("Shutdown complete.");
    process.exit(0);
  };

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      void shutdown(signal);
    });
  }

  process.on("unhandledRejection", (reason) => {
    // Deliberately not fatal. See the note at the top of this file: crashing here would drop
    // every call on the instance because of one that misbehaved. Only the error's *name*
    // reaches the log, never its content — a rejected provider response can carry an
    // `Authorization` header, and this is the one place a raw one could arrive.
    log.error("An unhandled rejection escaped a call's error boundary.", {
      reason: errorName(reason),
    });
  });

  process.on("uncaughtException", (error: Error) => {
    // An uncaught *exception*, unlike a rejection, leaves the runtime in a state Node itself
    // documents as unsafe to continue from. So this drains and exits rather than carrying on:
    // the calls in flight get a chance to finish, and the instance does not keep serving from
    // a process whose invariants may be broken.
    log.error("An uncaught exception is ending this instance.", { name: error.name });
    void shutdown("uncaughtException").then(() => process.exit(1));
  });
}

// Awaited at the top level, which the `module: NodeNext` output supports. A rejection here is a
// startup failure — bad configuration, a port already bound — and crashing is correct: there
// are no calls to protect yet.
await main();
