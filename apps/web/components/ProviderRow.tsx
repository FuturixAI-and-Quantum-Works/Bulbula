import { Button, ItemRow, MonogramTile, Status, Tag, Text } from "@voxai/ui";
import { connectionState, layerFor, usageSummary, type ProviderEntry } from "../lib/connections";

/**
 * One provider in the Connections list: its name, the jobs its key does, its state once
 * connected, and the button that opens its drawer.
 *
 * Kept to one line of facts on purpose. A provider that is not connected yet says only
 * what it would cover, because that is what someone choosing between them compares; the
 * key form, the setup guide and the capability notes are in the drawer, where the person
 * who opened it wants them.
 */

export type ProviderRowProps = {
  entry: ProviderEntry;
  canEdit: boolean;
  onOpen: (entry: ProviderEntry) => void;
};

export function ProviderRow({ entry, canEdit, onOpen }: ProviderRowProps) {
  const item = entry.primary;
  const state = connectionState(item);
  const usage = usageSummary({ ...item, agentNames: entry.agentNames });
  const isWarning = usage?.isWarning === true;

  const description = entry.isConnected ? (
    <>
      {item.displayHint === null ? null : (
        <Text as="span" size="xs" tone="subtle" mono>
          {`${item.displayHint} · `}
        </Text>
      )}
      {usage?.text ?? null}
    </>
  ) : isWarning ? (
    <Text as="span" size="xs" tone="warning">
      {usage?.text}
    </Text>
  ) : null;

  return (
    <ItemRow
      data-item={entry.id}
      leading={<MonogramTile name={entry.name} />}
      title={entry.name}
      status={
        entry.isConnected ? (
          <Status tone={state.tone} size="sm">
            {state.label}
          </Status>
        ) : null
      }
      description={description}
      meta={entry.kinds.map((kind) => (
        <Tag key={kind}>{layerFor(kind).short}</Tag>
      ))}
      action={
        canEdit || entry.isConnected ? (
          <Button
            size="sm"
            variant={entry.isConnected ? "ghost" : "secondary"}
            aria-haspopup="dialog"
            onClick={() => onOpen(entry)}
          >
            {entry.isConnected ? "Manage" : "Connect"}
          </Button>
        ) : undefined
      }
    />
  );
}
