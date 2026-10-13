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
 * The file tab explains rather than uploads: a file source needs its bytes in object
 * storage, which only the worker's environment configures, so a row written here would
 * fail later with no stored file to read. The tab says what is missing instead of
 * disabling it silently, and states the PDF refusal before a file is chosen.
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
              hint="A web page starting with http or https. Menus and scripts are ignored."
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
            One page per source. A page is read once, so if it changes, add it again.
          </Text>
        </Stack>
      </TabPanel>

      <TabPanel value="file">
        <Stack gap="md">
          {/* The limitation first: choosing a file only to learn it can't upload wastes effort. */}
          <Callout tone="warning" title="File upload isn't available in this installation">
            No file storage is set up here. Add sources by web page address for now.
          </Callout>

          <FileInput
            label="Document"
            accept={ACCEPTED_SOURCE_EXTENSIONS}
            fileName={fileName}
            disabled
            hint="Plain text, Markdown, HTML, CSV, or JSON."
            onFileChange={(file) => setFileName(file?.name)}
          />

          <Callout
            tone="info"
            title="PDF and Office files aren't supported"
            icon={<Icon icon={AlertCircleIcon} />}
          >
            {UNSUPPORTED_SOURCE_NOTE}
          </Callout>

          {fileName !== undefined && looksUnsupported(fileName) ? (
            <Text size="sm" tone="danger">
              {fileName} is one of those formats. Convert it first.
            </Text>
          ) : null}
        </Stack>
      </TabPanel>
    </Tabs>
  );
}
