import { Callout, Icon, Stack, Text } from "@voxai/ui";
import { Clock01Icon } from "@hugeicons/core-free-icons";
import { formatWindowHour, type CallGuardrails } from "@voxai/core";

/**
 * Warns, where a campaign is set up and watched, when the agent's calling window would
 * have it dial at any hour or never. An ordinary window says nothing.
 *
 * The window is not a campaign setting. It lives on the agent's `callGuardrails`, and
 * `callGuardrailsSchema` is explicit that it is a legal requirement in most
 * jurisdictions, so the campaign form points at the agent rather than offering it.
 */

export type CallingWindowNoticeProps = {
  guardrails: CallGuardrails;
  /** The agent's name, so "change it on the agent" points somewhere specific. */
  agentName: string;
};

export function CallingWindowNotice({ guardrails, agentName }: CallingWindowNoticeProps) {
  /*
    `callGuardrailsSchema` allows a disabled window for a callback the recipient
    explicitly asked for. On a bulk campaign it means dialling strangers at any hour,
    so it must not look like an ordinary configuration.
  */
  if (!guardrails.enabled) {
    return (
      <Callout
        tone="danger"
        title="This agent has no calling window"
        icon={<Icon icon={Clock01Icon} />}
      >
        <Stack gap="xs">
          <Text size="sm" tone="muted">
            {agentName} will dial at any hour, including the middle of the night in the
            recipient&apos;s own timezone. That is only defensible for a callback someone explicitly
            asked for — on a contact list it is a legal problem in most jurisdictions, not a
            preference.
          </Text>
          <Text size="sm" tone="muted">
            Turn the window back on in the agent&apos;s call guardrails before starting a campaign.
          </Text>
        </Stack>
      </Callout>
    );
  }

  // An inverted window passes the schema — it bounds each hour to 0-23 but cannot
  // express the relation between them — and the worker refuses it at dial time,
  // skipping every contact. Better to say so here than to let a campaign start and
  // reach nobody.
  if (guardrails.callStartHour > guardrails.callEndHour) {
    return (
      <Callout
        tone="danger"
        title="This agent's calling window is inverted"
        icon={<Icon icon={Clock01Icon} />}
      >
        The window runs from {formatWindowHour(guardrails.callStartHour)} to{" "}
        {formatWindowHour(guardrails.callEndHour)}, which ends before it starts. A window may not
        span midnight, so no contact will be dialled at all. Fix it in {agentName}&apos;s call
        guardrails.
      </Callout>
    );
  }

  return null;
}
