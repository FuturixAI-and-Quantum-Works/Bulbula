import { AlertCircleIcon, Download04Icon } from "@hugeicons/core-free-icons";
import { CONTACT_CSV_TEMPLATE, MAX_CONTACT_ROWS } from "@voxai/core";
import { Callout, FileInput, Icon, Row, Stack, Text, TextLink } from "@voxai/ui";
import type { ContactFile } from "../lib/use-contact-file";

/**
 * Where a contact file is chosen: the file row, the format rule under it and, when the
 * file could not be read at all, why.
 *
 * Not a client component itself. The file state is the form's, handed in as `file`, so
 * this stays a plain view of it and the layout around it is the form's choice.
 */

const TEMPLATE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(CONTACT_CSV_TEMPLATE)}`;

export type ContactFileDropProps = {
  file: ContactFile;
};

export function ContactFileDrop({ file }: ContactFileDropProps) {
  return (
    <Stack gap="md">
      <FileInput
        label="Contact list"
        layout="row"
        accept=".csv,.tsv,text/csv,text/tab-separated-values"
        fileName={file.fileName}
        detail={file.detail}
        invalid={file.error !== null}
        hint={`A CSV with a phone_number column in full international format, such as +14155550142. Up to ${MAX_CONTACT_ROWS.toLocaleString("en-US")} rows.`}
        onFileChange={(next) => void file.choose(next)}
      />

      <Row gap="xs" align="center">
        <Icon icon={Download04Icon} size="sm" />
        <Text size="sm" tone="muted">
          Every other column becomes a prompt variable. Not sure of the format?{" "}
          <TextLink
            href={TEMPLATE_HREF}
            download="voxai-contacts-template.csv"
            tone="accent"
            variant="inline"
          >
            Download a template
          </TextLink>
          .
        </Text>
      </Row>

      {file.isReading ? (
        <Text size="sm" tone="muted" aria-live="polite">
          Reading the file…
        </Text>
      ) : null}

      {file.error === null ? null : (
        <Callout
          tone="danger"
          title="This file cannot be used"
          icon={<Icon icon={AlertCircleIcon} />}
          live
        >
          {file.error}
        </Callout>
      )}
    </Stack>
  );
}
