"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CallOutgoing01Icon, Delete02Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Box,
  Button,
  Callout,
  Card,
  ChoiceCards,
  DescriptionList,
  Divider,
  Field,
  Fieldset,
  Form,
  Heading,
  HelpText,
  Icon,
  IconButton,
  Input,
  Row,
  Select,
  Stack,
  Text,
  toast,
  TranscriptTurn,
  type DescriptionItem,
} from "@voxai/ui";
import { scheduleCall } from "../app/(dashboard)/calls/actions";
import { previewOpeningLine } from "../lib/call-preview";
import { formatLocalSlot, formatPhoneNumber } from "../lib/format";

/**
 * Placing one call, now or at a time: "call Ravi at 5pm tomorrow".
 *
 * The agent, who to call, optional details the agent's prompt can use as `{name}`, and
 * when. A time is chosen in the workspace's timezone, said beside the picker, because the
 * person scheduling may be somewhere else and 5pm means the workspace's 5pm.
 *
 * Beside the form, a preview that follows it: what the agent will say first with the
 * details filled in, and a summary of the call as it is set up now. Both read the form's
 * own state, which is why the two columns are one component.
 */

export type PlaceCallAgent = {
  readonly id: string;
  readonly name: string;
  /** False for an agent that has never been saved, which cannot take a call yet. */
  readonly isCallable: boolean;
  /** The saved version a call would run. Null when the agent has none. */
  readonly version: number | null;
  /** The agent's welcome message, with `{name}` placeholders. Empty when it waits to be spoken to. */
  readonly openingLine: string | null;
  /** The agent's main language by name, "Hindi". */
  readonly language: string | null;
  /** The carrier the agent's calls go out on, "Exotel". */
  readonly carrier: string | null;
};

export type PlaceCallFormProps = {
  agents: readonly PlaceCallAgent[];
  numbers: readonly { readonly id: string; readonly e164: string; readonly label: string | null }[];
  /** The workspace's IANA zone, which the date and time are read in. */
  timezone: string;
  /** A suggested time an hour ahead, as `YYYY-MM-DD` and `HH:MM` in the workspace's zone. */
  suggestedDate: string;
  suggestedTime: string;
};

type Detail = { name: string; value: string };

type When = "now" | "later";

export function PlaceCallForm({
  agents,
  numbers,
  timezone,
  suggestedDate,
  suggestedTime,
}: PlaceCallFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const callable = agents.filter((agent) => agent.isCallable);

  const [agentId, setAgentId] = useState(callable.length === 1 ? (callable[0]?.id ?? "") : "");
  const [toNumber, setToNumber] = useState("");
  const [fromNumberId, setFromNumberId] = useState("");
  const [details, setDetails] = useState<readonly Detail[]>([{ name: "name", value: "" }]);
  const [when, setWhen] = useState<When>("now");
  const [date, setDate] = useState(suggestedDate);
  const [time, setTime] = useState(suggestedTime);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);

  const agent = agents.find((candidate) => candidate.id === agentId);
  const fromNumber = numbers.find((candidate) => candidate.id === fromNumberId);
  const passedOn = details.filter(
    (detail) => detail.name.trim() !== "" && detail.value.trim() !== "",
  );

  function handleSubmit(): void {
    setError(null);
    if (agentId === "") {
      setError({ message: "Choose an agent.", field: "agentId" });
      return;
    }
    if (toNumber.trim() === "") {
      setError({ message: "Enter the number to call.", field: "toNumber" });
      return;
    }

    startTransition(async () => {
      const result = await scheduleCall({
        agentId,
        toNumber,
        fromNumberId: fromNumberId === "" ? null : fromNumberId,
        variables: Object.fromEntries(passedOn.map((detail) => [detail.name, detail.value])),
        when: when === "now" ? "now" : { local: `${date}T${time}` },
      });

      if (result.status === "error") {
        setError(result.field === undefined ? { message: result.message } : result);
        return;
      }
      toast.success(when === "now" ? "Calling now" : "Call scheduled", {
        description:
          when === "now"
            ? "The phone rings within a few seconds. It appears in the call list when it connects."
            : "It is listed under Scheduled until it is placed.",
      });
      router.refresh();
      router.push("/calls");
    });
  }

  const errorFor = (field: string) => (error?.field === field ? error.message : undefined);

  const summary: DescriptionItem[] = [
    {
      term: "Calls",
      value:
        toNumber.trim() === "" ? (
          <Text as="span" size="sm" tone="subtle">
            Not entered yet
          </Text>
        ) : (
          <Text as="span" mono>
            {formatPhoneNumber(toNumber.trim()) ?? toNumber.trim()}
          </Text>
        ),
    },
    {
      term: "Agent",
      value:
        agent === undefined ? (
          <Text as="span" size="sm" tone="subtle">
            Not chosen yet
          </Text>
        ) : (
          <Text as="span" size="sm">
            {agent.name}
            {agent.version === null ? null : (
              <Text as="span" size="xs" tone="subtle" mono>
                {` · v${agent.version}`}
              </Text>
            )}
          </Text>
        ),
    },
    {
      term: "From",
      value:
        fromNumber === undefined ? (
          <Stack gap="xs">
            <Text as="span" size="sm">
              The agent's own number
            </Text>
            {agent?.carrier === undefined || agent.carrier === null ? null : (
              <Text as="span" size="xs" tone="subtle">
                {`On ${agent.carrier}`}
              </Text>
            )}
          </Stack>
        ) : (
          <Stack gap="xs">
            <Text as="span" mono>
              {formatPhoneNumber(fromNumber.e164) ?? fromNumber.e164}
            </Text>
            {fromNumber.label === null ? null : (
              <Text as="span" size="xs" tone="subtle">
                {fromNumber.label}
              </Text>
            )}
          </Stack>
        ),
    },
    {
      term: "When",
      value:
        when === "now"
          ? "Now"
          : (formatLocalSlot(date, time) ?? (
              <Text as="span" size="sm" tone="subtle">
                Choose a date and time
              </Text>
            )),
    },
    {
      term: "Details",
      value:
        passedOn.length === 0 ? (
          <Text as="span" size="sm" tone="subtle">
            None
          </Text>
        ) : (
          `${passedOn.length} passed to the agent`
        ),
    },
  ];

  const opening =
    agent === undefined || agent.openingLine === null
      ? null
      : previewOpeningLine(agent.openingLine, details);

  return (
    <Box className="grid grid-cols-1 items-start gap-6 lg:grid-cols-5">
      <Card padding="lg" className="lg:col-span-3">
        <Form aria-label="New call" onSubmit={handleSubmit}>
          <Fieldset legend="Who calls whom">
            <Box className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Agent" required error={errorFor("agentId")}>
                {(control) => (
                  <Select
                    {...control}
                    placeholder="Choose an agent"
                    value={agentId}
                    onChange={(event) => setAgentId(event.target.value)}
                  >
                    {agents.map((option) => (
                      <option key={option.id} value={option.id} disabled={!option.isCallable}>
                        {option.isCallable ? option.name : `${option.name} (not saved yet)`}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>

              <Field
                label="Number to call"
                hint="With the country code, for example +91 87663 15644."
                required
                error={errorFor("toNumber")}
              >
                {(control) => (
                  <Input
                    {...control}
                    mono
                    type="tel"
                    autoComplete="off"
                    placeholder="+91 87663 15644"
                    value={toNumber}
                    onChange={(event) => setToNumber(event.target.value)}
                  />
                )}
              </Field>

              <Field
                label="Call from"
                hint="Left as the agent's own number, the call comes from the number that answers for this agent, or another on its carrier."
                error={errorFor("fromNumberId")}
                className="sm:col-span-2"
              >
                {(control) => (
                  <Select
                    {...control}
                    value={fromNumberId}
                    onChange={(event) => setFromNumberId(event.target.value)}
                  >
                    <option value="">The agent's own number</option>
                    {numbers.map((number) => (
                      <option key={number.id} value={number.id}>
                        {`${formatPhoneNumber(number.e164) ?? number.e164}${number.label === null ? "" : ` · ${number.label}`}`}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </Box>
          </Fieldset>

          <Divider subtle />

          <Fieldset
            legend="Details for the agent"
            hint="Anything the agent should know about this person. Its prompt can use each one as {name}. One it does not mention is still passed on."
          >
            <Stack gap="sm">
              {details.length === 0 ? null : (
                <Row gap="sm" align="center" wrap={false} aria-hidden="true">
                  <Text size="xs" weight="medium" tone="subtle" className="w-32 shrink-0 sm:w-48">
                    Detail
                  </Text>
                  <Text size="xs" weight="medium" tone="subtle" className="min-w-0 flex-1">
                    Value
                  </Text>
                  <Box className="size-control-md shrink-0" />
                </Row>
              )}
              {details.map((detail, index) => (
                <Row key={index} gap="sm" align="center" wrap={false}>
                  <Input
                    mono
                    aria-label="Detail name"
                    placeholder="name"
                    wrapperClassName="w-32 shrink-0 sm:w-48"
                    value={detail.name}
                    onChange={(event) =>
                      setDetails(
                        details.map((item, at) =>
                          at === index ? { ...item, name: event.target.value } : item,
                        ),
                      )
                    }
                  />
                  <Input
                    aria-label={`Value for ${detail.name === "" ? "this detail" : detail.name}`}
                    placeholder="Ravi Kumar"
                    wrapperClassName="flex-1"
                    value={detail.value}
                    onChange={(event) =>
                      setDetails(
                        details.map((item, at) =>
                          at === index ? { ...item, value: event.target.value } : item,
                        ),
                      )
                    }
                  />
                  <IconButton
                    label={`Remove ${detail.name === "" ? "this detail" : detail.name}`}
                    icon={<Icon icon={Delete02Icon} size="sm" />}
                    onClick={() => setDetails(details.filter((_, at) => at !== index))}
                  />
                </Row>
              ))}
            </Stack>
            <Row gap="sm">
              <Button
                variant="secondary"
                size="sm"
                startIcon={<Icon icon={PlusSignIcon} size="sm" />}
                onClick={() => setDetails([...details, { name: "", value: "" }])}
              >
                Add a detail
              </Button>
            </Row>
          </Fieldset>

          <Divider subtle />

          <Fieldset legend="When">
            <ChoiceCards
              label="When to call"
              labelHidden
              layout="list"
              options={[
                {
                  value: "now",
                  title: "Now",
                  description: "The phone rings within a few seconds.",
                },
                {
                  value: "later",
                  title: "At a time",
                  description: "Waits under Scheduled until it is placed.",
                },
              ]}
              value={when}
              onChange={(value) => setWhen(value === "later" ? "later" : "now")}
            />
            {when === "later" ? (
              <Stack gap="sm">
                <Box className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Date" required error={errorFor("scheduledAt")}>
                    {(control) => (
                      <Input
                        {...control}
                        type="date"
                        value={date}
                        onChange={(event) => setDate(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Time" required>
                    {(control) => (
                      <Input
                        {...control}
                        type="time"
                        value={time}
                        onChange={(event) => setTime(event.target.value)}
                      />
                    )}
                  </Field>
                </Box>
                <HelpText>{`In the workspace's timezone, ${timezone}.`}</HelpText>
              </Stack>
            ) : null}
          </Fieldset>

          {error === null || error.field !== undefined ? null : (
            <Callout tone="danger" title="The call was not placed" live>
              {error.message}
            </Callout>
          )}

          <Divider subtle />

          <Row gap="md" align="center" wrap>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={isPending}
              startIcon={<Icon icon={CallOutgoing01Icon} size="sm" />}
            >
              {when === "now" ? "Call now" : "Schedule call"}
            </Button>
            <Button variant="ghost" size="lg" onClick={() => router.push("/calls")}>
              Cancel
            </Button>
            <Text as="span" size="xs" tone="subtle">
              Choosing a time changes this button to Schedule call.
            </Text>
          </Row>
        </Form>
      </Card>

      <Box as="aside" aria-label="Preview" className="lg:col-span-2">
        <Stack gap="md">
          <Card padding="md">
            <Stack gap="md">
              <Stack gap="xs">
                <Text eyebrow size="xs" tone="subtle">
                  Preview
                </Text>
                <Heading level={2} size="lg">
                  What the agent says first
                </Heading>
              </Stack>

              {agent === undefined ? (
                <Text size="sm" tone="muted">
                  Choose an agent to see what it says first.
                </Text>
              ) : opening === null || opening.trim() === "" ? (
                <Text size="sm" tone="muted">
                  {`${agent.name} waits for the person to speak first, so there is no opening line.`}
                </Text>
              ) : (
                <>
                  <Row gap="sm" align="center" wrap>
                    {agent.language === null ? null : (
                      <Badge tone="voice" size="sm">{`Speaks ${agent.language}`}</Badge>
                    )}
                  </Row>
                  <TranscriptTurn role="agent" speaker={agent.name} text={opening} />
                  <Text size="xs" tone="muted">
                    From the agent's opening line, with your details filled in.
                  </Text>
                </>
              )}
            </Stack>
          </Card>

          <Card padding="md">
            <Stack gap="md">
              <Heading level={2} size="lg">
                This call
              </Heading>
              <DescriptionList layout="split" items={summary} />
            </Stack>
          </Card>

          <Callout tone="info" title="This dials a real person">
            The call goes out on the workspace's carrier account. Only an owner or admin can place
            calls.
          </Callout>
        </Stack>
      </Box>
    </Box>
  );
}
