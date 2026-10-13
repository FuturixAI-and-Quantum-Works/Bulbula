import { Callout, Icon, Stack, Text } from "@voxai/ui";
import { Clock01Icon } from "@hugeicons/core-free-icons";
import { formatWindowHour, type CallGuardrails } from "@voxai/core";

/**
 * What the calling window means, stated where a campaign is set up and watched.
 *
 * ## Why this is a callout and not a form field
 *
 * The window is **not a campaign setting**. It lives on the agent's
 * `callGuardrails`, and `callGuardrailsSchema` is explicit that it is a legal
 * requirement in most jurisdictions rather than a preference. So the campaign form
 * must not offer it as something to choose per batch — that would imply a user may
 * widen it for one campaign, which is exactly the decision the law does not leave
 * open. What the campaign form owes the user instead is disclosure: these are the
 * hours this agent may call in, they are read in each recipient's own local time, and
 * here is where to change them if they are wrong.
 *
 * ## Why the recipient's timezone is the headline
 *
 * The mistake this prevents is reading the window as workspace-local. A campaign to
 * Indian numbers run from a London workspace with a 9-21 window calls between 9am and
 * 9pm *in India*, and an operator who assumes otherwise will conclude the campaign is
 * broken when it dials nothing at 4pm their afternoon. So the zone rule comes before
 * the hours, and the contact's own `timezone` column is named as the mechanism.
 */

export type CallingWindowNoticeProps = {
  guardrails: CallGuardrails;
  /** The agent's name, so "change it on the agent" points somewhere specific. */
  agentName: string;
  /**
   * Whether any uploaded contact carried a timezone. When none did, every contact
   * falls back to one zone, and saying so is the difference between a campaign that
   * respects local hours and one that only appears to.
   *
   * Three states, not two, which is why this is explicitly `| undefined` rather than
   * merely optional: `true` and `false` are answers about a list that has been
   * uploaded, and `undefined` means no list yet — a distinction the caller holds in
   * state and passes straight through. Under `exactOptionalPropertyTypes` a bare
   * `contactsCarryTimezone?: boolean` rejects that and would push a conditional
   * spread into the call site.
   */
  contactsCarryTimezone?: boolean | undefined;
};

export function CallingWindowNotice({
  guardrails,
  agentName,
  contactsCarryTimezone,
}: CallingWindowNoticeProps) {
  /*
    A disabled window is the one case that deserves a warning rather than information.
    `callGuardrailsSchema` allows it for a callback the recipient explicitly asked for,
    which is a narrow and legitimate case — and on a bulk campaign it means dialling
    strangers at any hour, so it must not look like an ordinary configuration.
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
            recipient&apos;s own timezone. That is only defensible for a callback someone
            explicitly asked for — on a contact list it is a legal problem in most
            jurisdictions, not a preference.
          </Text>
          <Text size="sm" tone="muted">
            Turn the window back on in the agent&apos;s call guardrails before starting a
            campaign.
          </Text>
        </Stack>
      </Callout>
    );
  }

  // An inverted window passes the schema — it bounds each hour to 0-23 but cannot
  // express the relation between them — and the worker refuses it at dial time,
  // skipping every contact. Better to say so here than to let a campaign start and
  // reach nobody.
  const isInverted = guardrails.callStartHour > guardrails.callEndHour;

  if (isInverted) {
    return (
      <Callout
        tone="danger"
        title="This agent's calling window is inverted"
        icon={<Icon icon={Clock01Icon} />}
      >
        The window runs from {formatWindowHour(guardrails.callStartHour)} to{" "}
        {formatWindowHour(guardrails.callEndHour)}, which ends before it starts. A window
        may not span midnight, so no contact will be dialled at all. Fix it in{" "}
        {agentName}&apos;s call guardrails.
      </Callout>
    );
  }

  return (
    <Callout
      tone="info"
      title={`Calls go out between ${formatWindowHour(guardrails.callStartHour)} and ${formatWindowHour(guardrails.callEndHour)} in each recipient's local time`}
      icon={<Icon icon={Clock01Icon} />}
    >
      <Stack gap="xs">
        <Text size="sm" tone="muted">
          {/*
            The zone rule first. This is the sentence that stops an operator concluding
            the campaign is broken when it dials nothing during their own afternoon.
          */}
          Not your timezone — each contact&apos;s. A contact outside the window is held until
          it opens for them, so a list spanning several countries dials in waves rather
          than all at once.
        </Text>
        <Text size="sm" tone="muted">
          {contactsCarryTimezone === false
            ? `None of the uploaded contacts carries a timezone column, so every one of them is treated as ${guardrails.fallbackTimezone}. Add a timezone column to the file if the list spans more than one zone.`
            : `A contact with no timezone column falls back to ${guardrails.fallbackTimezone}.`}
        </Text>
        <Text size="xs" tone="subtle">
          These hours are a legal constraint in most jurisdictions rather than a
          preference, so they belong to {agentName} rather than to this campaign. Change
          them in the agent&apos;s call guardrails.
        </Text>
      </Stack>
    </Callout>
  );
}
