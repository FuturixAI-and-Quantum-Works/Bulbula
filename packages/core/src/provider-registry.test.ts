import assert from "node:assert/strict";
import { test } from "node:test";
import { allProviders, type Provider } from "./provider-registry";

/**
 * Credentials are stored one row per provider id, with no kind, so every kind that
 * shares an id reads the same row. The dashboard merges fields into that row rather
 * than replacing it (see `collectFields` in `apps/web/app/(dashboard)/connections/actions.ts`),
 * which only works while each field key means the same thing to every kind that
 * declares it.
 */

function entriesById(): ReadonlyMap<string, readonly Provider[]> {
  const byId = new Map<string, Provider[]>();
  for (const provider of allProviders) {
    const entries = byId.get(provider.id);
    if (entries === undefined) byId.set(provider.id, [provider]);
    else entries.push(provider);
  }
  return byId;
}

function sharedIds(): readonly string[] {
  return [...entriesById()]
    .filter(([, entries]) => entries.length > 1)
    .map(([id]) => id)
    .toSorted();
}

test("kinds sharing a provider id declare each shared field the same way", () => {
  for (const [id, entries] of entriesById()) {
    if (entries.length < 2) continue;

    const fieldsByKey = new Map<string, { kind: string; storage: unknown }[]>();
    for (const entry of entries) {
      for (const field of entry.credentials) {
        // The parts of a field the stored value depends on. `label` and `hint` are
        // per-kind copy and may differ.
        const storage = {
          secret: field.secret,
          multiline: field.multiline ?? false,
          optional: field.optional ?? false,
          minLength: field.minLength,
        };
        const declared = fieldsByKey.get(field.key);
        if (declared === undefined) fieldsByKey.set(field.key, [{ kind: entry.kind, storage }]);
        else declared.push({ kind: entry.kind, storage });
      }
    }

    for (const [key, declared] of fieldsByKey) {
      const [first, ...rest] = declared;
      if (first === undefined) continue;
      for (const other of rest) {
        assert.deepEqual(
          other.storage,
          first.storage,
          `provider "${id}" declares field "${key}" differently for ${first.kind} and ${other.kind}; they share one credential row, so the field must have the same secret, multiline, optional and minLength`,
        );
      }
    }
  }
});

test("the provider ids shared across kinds are the known set", () => {
  assert.deepEqual(
    sharedIds(),
    ["azure-speech", "deepgram", "elevenlabs", "google", "openai", "sarvam", "smallest"],
    "The set of provider ids that serve more than one kind changed. Those kinds share one credential row: re-read collectFields in apps/web/app/(dashboard)/connections/actions.ts, confirm the new id's kinds need compatible fields (or give it separate ids, as azure-speech and azure-openai are), then update this list.",
  );
});
