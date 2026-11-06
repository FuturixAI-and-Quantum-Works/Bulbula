import type { CredentialField } from "@voxai/core";
import {
  Callout,
  ExternalLink,
  Field,
  Form,
  Icon,
  Input,
  MonogramTile,
  PasswordInput,
  Row,
  Stack,
  Tag,
  Text,
  Textarea,
} from "@voxai/ui";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { joinNames } from "../../lib/connections";
import { STACK_LAYER_COPY, type StackKind } from "../../lib/stack-layers";
import type { ConnectError } from "./use-connect-provider";
import { LAYER_GLYPH } from "./layer-glyphs";

/**
 * The key form for one provider: who it is, what it adds, and the fields the registry
 * says it needs.
 *
 * Presentational, so every state of the sheet can be shown with fixed values. The fields
 * come from the provider's declared credentials rather than from its name: a secret is
 * masked, a value that spans lines or holds a JSON document gets a text area, and a blank
 * secret on a provider that is already connected means "keep the stored key", as on the
 * Connections page.
 */

export type ConnectProviderFormProps = {
  providerName: string;
  /** The layers this key adds the provider to. */
  serves: readonly StackKind[];
  fields: readonly CredentialField[];
  /** Where the provider hands out keys, when it has a console page. */
  docsUrl: string | undefined;
  /** A key is stored already, so a blank secret keeps it. */
  isConnected: boolean;
  values: Readonly<Record<string, string>>;
  onValueChange: (key: string, value: string) => void;
  error: ConnectError | null;
  /** Saving or testing: the fields are held still. */
  isWorking: boolean;
  /** The id the footer's submit button points at, since it sits outside the form. */
  formId: string;
  onSubmit: () => void;
};

function isMultiline(field: CredentialField): boolean {
  return field.multiline === true || field.key.toLowerCase().includes("json");
}

function hintFor(
  field: CredentialField,
  isFirstSecret: boolean,
  isConnected: boolean,
  docsUrl: string | undefined,
): React.ReactNode {
  if (field.hint !== undefined) return field.hint;
  if (isConnected && field.secret) return "Leave blank to keep the stored value.";
  if (isFirstSecret && docsUrl !== undefined) {
    return <ExternalLink href={docsUrl}>Where do I find my key?</ExternalLink>;
  }
  return undefined;
}

export function ConnectProviderForm({
  providerName,
  serves,
  fields,
  docsUrl,
  isConnected,
  values,
  onValueChange,
  error,
  isWorking,
  formId,
  onSubmit,
}: ConnectProviderFormProps) {
  const firstSecret = fields.find((field) => field.secret)?.key;

  return (
    <Stack gap="xl">
      <Row gap="lg" align="center" wrap={false}>
        <MonogramTile name={providerName} size="lg" />
        <Stack gap="xs">
          <Text weight="medium">{providerName}</Text>
          <Text size="sm" tone="subtle">
            Provides {joinNames(serves.map((layer) => STACK_LAYER_COPY[layer].noun.toLowerCase()))}.
          </Text>
          <Row gap="sm">
            {serves.map((layer) => (
              <Tag key={layer} startIcon={<Icon icon={LAYER_GLYPH[layer]} />}>
                {STACK_LAYER_COPY[layer].noun}
              </Tag>
            ))}
          </Row>
        </Stack>
      </Row>

      <Form id={formId} onSubmit={onSubmit} className="gap-4">
        {fields.map((field) => {
          const hint = hintFor(field, field.key === firstSecret, isConnected, docsUrl);
          const fieldError =
            error !== null && error.field === field.key ? error.message : undefined;
          return (
            <Field
              key={field.key}
              label={field.label}
              required={field.optional !== true && !isConnected}
              {...(hint === undefined ? {} : { hint })}
              {...(fieldError === undefined ? {} : { error: fieldError })}
            >
              {(control) => {
                const value = values[field.key] ?? "";
                const change = (next: string): void => onValueChange(field.key, next);
                if (isMultiline(field)) {
                  return (
                    <Textarea
                      {...control}
                      rows={4}
                      value={value}
                      disabled={isWorking}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => change(event.target.value)}
                    />
                  );
                }
                return field.secret ? (
                  <PasswordInput
                    {...control}
                    mono
                    value={value}
                    disabled={isWorking}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => change(event.target.value)}
                  />
                ) : (
                  <Input
                    {...control}
                    value={value}
                    disabled={isWorking}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => change(event.target.value)}
                  />
                );
              }}
            </Field>
          );
        })}
      </Form>

      {error !== null && error.field === null ? (
        <Callout tone="danger" title={error.message} icon={<Icon icon={AlertCircleIcon} />} live />
      ) : null}
    </Stack>
  );
}
