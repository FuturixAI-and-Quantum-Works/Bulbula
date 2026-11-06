"use client";

import { CallOutgoing01Icon } from "@hugeicons/core-free-icons";
import { findProvider, type TransferConfig } from "@voxai/core";
import { Icon, SettingRow, Switch } from "@voxai/ui";
import { DEFAULT_TRANSFER, TransferFields } from "../TransferFields";
import type { AbilityProps } from "./ability-props";

/**
 * Whether the agent may hand a caller to a person. The number it hands to and how the
 * handover sounds open under the row while it is on.
 */
export function AbilityTransfer({ config, updateConfig, errorFor, state }: AbilityProps) {
  const carrier = findProvider("telephony", config.telephonyProvider);
  const setTransfer = (transfer: TransferConfig | undefined) =>
    updateConfig((current) => ({
      ...current,
      conversation: { ...current.conversation, transfer },
    }));

  return (
    <SettingRow
      icon={<Icon icon={CallOutgoing01Icon} size="sm" />}
      title="Transfer to a person"
      description={state.line}
      control={
        <Switch
          label="Transfer to a person"
          labelHidden
          checked={state.isOn}
          onChange={(event) => setTransfer(event.target.checked ? DEFAULT_TRANSFER : undefined)}
        />
      }
    >
      {config.conversation.transfer === undefined ? null : (
        <TransferFields
          switchHidden
          value={config.conversation.transfer}
          onChange={setTransfer}
          carrierSupportsTransfer={
            carrier !== undefined && "callTransfer" in carrier && carrier.callTransfer
          }
          carrierName={carrier?.name ?? config.telephonyProvider}
          errorFor={(field) => errorFor(`config.conversation.transfer.${field}`)}
        />
      )}
    </SettingRow>
  );
}
