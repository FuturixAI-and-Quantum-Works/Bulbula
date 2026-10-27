import { appError, err, ok, type AgentConfig, type Result } from "@voxai/core";
import { getCredential } from "@voxai/db";
import {
  llmFor,
  synthesizerFor,
  transcriberFor,
  type LlmAdapter,
  type SynthesizerAdapter,
  type TranscriberAdapter,
} from "@voxai/providers";
import type { Env } from "../env.js";
import { stubProviders } from "./stub-providers.js";

/**
 * Resolving the three provider adapters a call needs, with their credentials.
 *
 * ## Why this happens once, before any audio flows
 *
 * A call needs a transcriber, a model, and a synthesizer, and each needs a credential
 * decrypted from the workspace's own store. Every one of those can fail — an unimplemented
 * provider, a revoked key, a missing `CREDENTIAL_ENCRYPTION_KEY` — and all of them are
 * configuration problems rather than call failures.
 *
 * So they are resolved up front and reported as one `Result`. The alternative is
 * discovering a missing ElevenLabs key after the caller has already been greeted, which
 * turns a clear "reconnect your provider" message into a call that answers and then goes
 * silent.
 *
 * ## Credentials never leave this module's return value
 *
 * `getCredential` is the only sanctioned path to a provider secret, and its result is
 * carried straight into the adapter calls. Nothing here logs, formats, or inspects a
 * credential value — `AGENTS.md` §5 — and the errors below name a provider and never a key.
 */

/** An adapter paired with the credentials it will be called with. */
export type ResolvedProvider<Adapter> = {
  readonly adapter: Adapter;
  readonly credentials: Readonly<Record<string, string>>;
};

export type CallProviders = {
  readonly transcriber: ResolvedProvider<TranscriberAdapter>;
  readonly llm: ResolvedProvider<LlmAdapter>;
  readonly synthesizer: ResolvedProvider<SynthesizerAdapter>;
};

/**
 * Reports a provider the catalogue lists but no adapter implements.
 *
 * The registries return `undefined` for these deliberately, so that "we have not built
 * this yet" is distinguishable from "your key is wrong". Both are the user's problem to
 * resolve, but only one of them is fixable by them.
 */
function unimplemented(kind: string, providerId: string) {
  return appError(
    "invalid_state",
    `Bulbula does not have a ${kind} adapter for ${providerId} yet. Choose a different ${kind} provider on this agent.`,
    { details: { kind, provider: providerId }, retryable: false },
  );
}

/**
 * The providers a call runs on: the stubs under `ENGINE_STUB_PROVIDERS`, the agent's own
 * otherwise.
 *
 * The one place that choice is made. `POST /calls/web` resolves providers before handing the
 * browser a media URL, so a missing key is reported while the user is still looking at the
 * button rather than after the call connects; the call manager resolves them again when the
 * media arrives. If the two chose differently, the check up front would vouch for providers
 * the call never uses.
 */
export async function providersForCall(
  env: Pick<Env, "ENGINE_STUB_PROVIDERS">,
  params: { readonly workspaceId: string; readonly config: AgentConfig },
): Promise<Result<CallProviders>> {
  return env.ENGINE_STUB_PROVIDERS ? ok(stubProviders) : resolveProviders(params);
}

/**
 * Resolves all three providers for a call.
 *
 * The three credential reads run concurrently. They are independent database round trips
 * on the path between a phone being answered and the agent speaking, and doing them in
 * sequence adds two needless latencies to the moment the caller is already listening.
 */
async function resolveProviders(params: {
  readonly workspaceId: string;
  readonly config: AgentConfig;
}): Promise<Result<CallProviders>> {
  const { config } = params;

  const transcriberAdapter = transcriberFor(config.transcriber.provider);
  if (transcriberAdapter === undefined) {
    return err(unimplemented("transcription", config.transcriber.provider));
  }

  const llmAdapter = llmFor(config.llm.provider);
  if (llmAdapter === undefined) {
    return err(unimplemented("model", config.llm.provider));
  }

  const synthesizerAdapter = synthesizerFor(config.synthesizer.provider);
  if (synthesizerAdapter === undefined) {
    return err(unimplemented("voice", config.synthesizer.provider));
  }

  const [transcriberCredentials, llmCredentials, synthesizerCredentials] = await Promise.all([
    getCredential({ workspaceId: params.workspaceId, provider: config.transcriber.provider }),
    getCredential({ workspaceId: params.workspaceId, provider: config.llm.provider }),
    getCredential({ workspaceId: params.workspaceId, provider: config.synthesizer.provider }),
  ]);

  if (!transcriberCredentials.ok) return transcriberCredentials;
  if (!llmCredentials.ok) return llmCredentials;
  if (!synthesizerCredentials.ok) return synthesizerCredentials;

  return ok({
    transcriber: { adapter: transcriberAdapter, credentials: transcriberCredentials.value },
    llm: { adapter: llmAdapter, credentials: llmCredentials.value },
    synthesizer: { adapter: synthesizerAdapter, credentials: synthesizerCredentials.value },
  });
}
