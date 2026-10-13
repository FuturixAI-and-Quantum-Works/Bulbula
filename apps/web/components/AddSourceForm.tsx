"use client";

import { useState, useTransition } from "react";
import { AlertCircleIcon, Link01Icon } from "@hugeicons/core-free-icons";
import {
  Button,
  Callout,
  Field,
  FileInput,
  Icon,
  Input,
  Row,
  Stack,
  Tabs,
  TabPanel,
  Text,
  toast,
} from "@voxai/ui";
import { addUrlSource } from "../app/(dashboard)/knowledge/actions";
import {
  ACCEPTED_SOURCE_EXTENSIONS,
  looksUnsupported,
  UNSUPPORTED_SOURCE_NOTE,
} from "../lib/knowledge-status";

/**
 * Adding a source to a knowledge base.
 *
 * ## Why the file tab explains rather than uploads
 *
 * A file source needs its bytes in object storage before the worker can read them, and
 * object storage is configured in the worker's environment rather than the web app's —
 * `S3_BUCKET` and friends are absent from `.env` entirely. Writing a `file` row without
 * them produces a source that fails hours later with "This uploaded source has no
 * stored file to read", which is the failure this component exists to avoid.
 *
 * So the tab is present, the picker works, and it tells the truth about what will happen
 * — including the PDF refusal, which is the thing users most need to know before
 * choosing a file. A disabled tab would leave people wondering whether uploads exist;
 * this says what is missing and what to do instead.
 *
 * ## Why PDF is called out before a file is chosen
 *
 * `extract.ts` refuses PDF and Office documents deliberately rather than mangling them,
 * and that decision is invisible until an upload fails. Stating it next to the picker
 * turns a silent failure into a choice the user makes with the facts.
 */

export type AddSourceFormProps = {
  knowledgeBaseId: string;
};

export function AddSourceForm({ knowledgeBaseId }: AddSourceFormProps) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  /** The chosen file's name, only so the warning can name it back. */
  const [fileName, setFileName] = useState<string | undefined>(undefined);

  function handleAddUrl(): void {
    setError(null);
    startTransition(async () => {
      const result = await addUrlSource({ knowledgeBaseId, url });
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      toast.success("Page added. It will be indexed when the worker picks it up.");
      setUrl("");
    });
  }

  return (
    <Tabs
      label="How to add a source"
      tabs={[
        { value: "url", label: "From a URL" },
        { value: "file", label: "From a file" },
      ]}
    >
      <TabPanel value="url">
        <Stack gap="md">
          <Row gap="sm" align="end" stackOnMobile>
            <Field
              label="Page address"
              hint="An http or https page. Navigation, scripts, and styles are stripped; the prose is kept."
              className="grow"
            >
              {(control) => (
                <Input
                  {...control}
                  type="url"
                  placeholder="https://example.com/pricing"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                />
              )}
            </Field>
            <Button
              variant="primary"
              loading={isPending}
              disabled={url.trim() === ""}
              startIcon={<Icon icon={Link01Icon} />}
              onClick={handleAddUrl}
            >
              Add page
            </Button>
          </Row>

          {error === null ? null : (
            <Callout tone="danger" title="That page was not added" live>
              {error}
            </Callout>
          )}

          <Text size="xs" tone="subtle">
            One page per source. A URL is fetched once when it is indexed rather than
            followed or re-checked, so a page that changes has to be added again.
          </Text>
        </Stack>
      </TabPanel>

      <TabPanel value="file">
        <Stack gap="md">
          {/*
            The limitation first, before the picker. A user who chooses a file and only
            then learns it cannot be uploaded has wasted the effort.
          */}
          <Callout tone="warning" title="File upload is not wired up in this installation">
            The worker reads uploaded files out of object storage, and no storage bucket is
            configured here. Until one is, add sources by URL — or paste the content into a
            page the indexer can fetch.
          </Callout>

          <FileInput
            label="Document"
            accept={ACCEPTED_SOURCE_EXTENSIONS}
            fileName={fileName}
            disabled
            hint="Plain text, Markdown, HTML, CSV, or JSON."
            onFileChange={(file) => setFileName(file?.name)}
          />

          {/*
            The refusal, stated as a design decision rather than a limitation, because
            that is what it is. Shown unconditionally: it is the single most useful thing
            to know before preparing a document.
          */}
          <Callout
            tone="info"
            title="PDF and Office files are refused, not half-read"
            icon={<Icon icon={AlertCircleIcon} />}
          >
            {UNSUPPORTED_SOURCE_NOTE}
          </Callout>

          {fileName !== undefined && looksUnsupported(fileName) ? (
            <Text size="sm" tone="danger">
              {fileName} is one of those formats, so it would be rejected even once uploads
              work. Convert it first.
            </Text>
          ) : null}
        </Stack>
      </TabPanel>
    </Tabs>
  );
}
