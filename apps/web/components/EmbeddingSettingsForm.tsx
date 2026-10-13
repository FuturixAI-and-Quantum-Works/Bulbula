"use client";

import { useState, useTransition } from "react";
import { Button, Callout, Field, Input, Row, Select, Stack, Text, toast } from "@voxai/ui";
import { updateEmbeddingSettings } from "../app/(dashboard)/knowledge/actions";

/**
 * The service that indexes a knowledge base: any OpenAI-compatible embeddings server.
 *
 * Re-indexing is a second, explicit step. A new model, output size, or service URL makes
 * every stored vector incomparable with the new ones, so the server deletes them and
 * queues every source again. When passages exist the first save returns their count and
 * this form asks before resending with the confirmation. Changing only the key needs no
 * confirmation, because the vectors stay valid.
 */

/** The value the key select uses for "send no key". Not a provider id. */
const NO_KEY = "none";

export type EmbeddingCredentialOption = {
  readonly id: string;
  readonly name: string;
};

export type EmbeddingSettingsFormProps = {
  knowledgeBaseId: string;
  baseUrl: string;
  model: string;
  dimensions: number;
  credentialProvider: string | null;
  /**
   * Connected providers whose stored credential has an API key, plus the configured
   * one if it has since been disconnected.
   */
  credentialOptions: readonly EmbeddingCredentialOption[];
};

export function EmbeddingSettingsForm(props: EmbeddingSettingsFormProps) {
  const [baseUrl, setBaseUrl] = useState(props.baseUrl);
  const [model, setModel] = useState(props.model);
  const [dimensions, setDimensions] = useState(String(props.dimensions));
  const [credential, setCredential] = useState(props.credentialProvider ?? NO_KEY);
  const [error, setError] = useState<string | null>(null);
  /** Set when the server needs confirmation before deleting this many passages. */
  const [pendingDeletion, setPendingDeletion] = useState<number | null>(null);
  const [isPending, startTransition] = useTransition();

  function save(confirmReembed: boolean): void {
    setError(null);
    startTransition(async () => {
      const result = await updateEmbeddingSettings({
        knowledgeBaseId: props.knowledgeBaseId,
        baseUrl,
        model,
        dimensions: Number(dimensions),
        credentialProvider: credential === NO_KEY ? null : credential,
        confirmReembed,
      });

      switch (result.status) {
        case "error":
          setError(result.message);
          return;
        case "confirmation_required":
          setPendingDeletion(result.chunkCount);
          return;
        case "unchanged":
          setPendingDeletion(null);
          toast.success("Nothing changed.");
          return;
        case "saved":
          setPendingDeletion(null);
          toast.success(
            result.isReindexing
              ? "Saved. Every source will be indexed again."
              : "Indexing service saved.",
          );
          return;
      }
    });
  }

  /** Editing after a confirmation request makes the count stale, so it is withdrawn. */
  function edited<T>(set: (value: T) => void): (value: T) => void {
    return (value) => {
      set(value);
      setPendingDeletion(null);
    };
  }

  return (
    <Stack gap="md">
      <Row gap="md" align="start" className="grid grid-cols-1 md:grid-cols-2">
        <Field
          label="Service URL"
          hint="Any OpenAI-compatible service, such as http://localhost:11434/v1 for Ollama."
        >
          {(control) => (
            <Input
              {...control}
              type="url"
              value={baseUrl}
              onChange={(event) => edited(setBaseUrl)(event.target.value)}
            />
          )}
        </Field>
        <Field label="Model" hint="As the service names it, such as nomic-embed-text.">
          {(control) => (
            <Input
              {...control}
              value={model}
              onChange={(event) => edited(setModel)(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Output size"
          hint="A number up to 1536. It must match what the model returns."
        >
          {(control) => (
            <Input
              {...control}
              type="number"
              inputMode="numeric"
              min={1}
              max={1536}
              value={dimensions}
              onChange={(event) => edited(setDimensions)(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Key from"
          hint="Uses the key of a connected provider. Local services usually need none."
        >
          {(control) => (
            <Select
              {...control}
              value={credential}
              onChange={(event) => edited(setCredential)(event.target.value)}
            >
              <option value={NO_KEY}>No key</option>
              {props.credentialOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Row>

      {error === null ? null : (
        <Callout tone="danger" title="The settings were not saved" live>
          {error}
        </Callout>
      )}

      {pendingDeletion === null ? (
        <Row gap="sm" align="center">
          <Button variant="primary" loading={isPending} onClick={() => save(false)}>
            Save indexing service
          </Button>
        </Row>
      ) : (
        <Callout tone="warning" title="This change indexes the whole knowledge base again" live>
          <Stack gap="sm">
            <Text size="sm">
              {pendingDeletion.toLocaleString("en-US")}{" "}
              {pendingDeletion === 1 ? "passage was" : "passages were"} indexed with the current
              model, and passages from two models can't be mixed. Saving deletes them and queues
              every source again. Agents find nothing in this base until indexing finishes.
            </Text>
            <Row gap="sm" align="center">
              <Button variant="danger" loading={isPending} onClick={() => save(true)}>
                Delete passages and re-index
              </Button>
              <Button variant="ghost" disabled={isPending} onClick={() => setPendingDeletion(null)}>
                Cancel
              </Button>
            </Row>
          </Stack>
        </Callout>
      )}
    </Stack>
  );
}
