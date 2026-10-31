"use client";

import { useState, useTransition } from "react";
import { AlertCircleIcon, Link01Icon } from "@hugeicons/core-free-icons";
import {
  Button,
  Callout,
  Field,
  FileInput,
  Grid,
  Icon,
  Input,
  Row,
  Stack,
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
 * Adding a document to a knowledge base: a file or a page address, side by side.
 *
 * The file side explains rather than uploads: a file source needs its bytes in object
 * storage, which only the worker's environment configures, so a row written here would
 * fail later with no stored file to read. It says what is missing instead of disabling
 * the control silently, and states the PDF refusal before a file is chosen.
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
      toast.success("Page added.");
      setUrl("");
    });
  }

  return (
    <Stack gap="lg">
      <Grid columns="md" gap="xl" align="start">
        <Stack gap="sm">
          <FileInput
            label="Document"
            accept={ACCEPTED_SOURCE_EXTENSIONS}
            fileName={fileName}
            disabled
            hint="Plain text, Markdown, HTML, CSV or JSON."
            onFileChange={(file) => setFileName(file?.name)}
          />
          {/* The limitation beside the control: choosing a file only to learn it can't upload wastes effort. */}
          <Text size="xs" tone="muted">
            File upload isn&apos;t available in this installation. No file storage is set up here,
            so add pages by address for now.
          </Text>
          {fileName !== undefined && looksUnsupported(fileName) ? (
            <Text size="sm" tone="danger">
              {fileName} is one of those formats. Convert it first.
            </Text>
          ) : null}
        </Stack>

        <Stack gap="md">
          <Row gap="sm" align="end" stackOnMobile>
            <Field
              label="Page address"
              hint="A web page starting with http or https. Menus and scripts are ignored. A page is read once, so if it changes, add it again."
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
        </Stack>
      </Grid>

      <Callout
        tone="info"
        title="PDF and Office files aren't supported"
        icon={<Icon icon={AlertCircleIcon} />}
      >
        {UNSUPPORTED_SOURCE_NOTE}
      </Callout>
    </Stack>
  );
}
