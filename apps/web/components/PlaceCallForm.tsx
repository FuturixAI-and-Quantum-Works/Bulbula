"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Delete02Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import {
  Button,
  Callout,
  Field,
  Fieldset,
  Form,
  HelpText,
  Icon,
  IconButton,
  Input,
  Row,
  SegmentedControl,
  Select,
  Stack,
  toast,
} from "@voxai/ui";
import { scheduleCall } from "../app/(dashboard)/calls/actions";
import { formatPhoneNumber } from "../lib/format";

/**
 * Placing one call, now or at a time: "call Ravi at 5pm tomorrow".
 *
 * The agent, who to call, optional details the agent's prompt can use as `{name}`, and
 * when. A time is chosen in the workspace's timezone, said beside the picker, because the
 * person scheduling may be somewhere else and 5pm means the workspace's 5pm.
 */

export type PlaceCallFormProps = {
  agents: readonly { readonly id: string; readonly name: string; readonly isCallable: boolean }[];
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
        variables: Object.fromEntries(
          details
            .filter((detail) => detail.name.trim() !== "" && detail.value.trim() !== "")
            .map((detail) => [detail.name, detail.value]),
        ),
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

  return (
    <Form onSubmit={handleSubmit}>
      <Fieldset legend="Who calls whom">
        <Field label="Agent" required error={errorFor("agentId")}>
          {(control) => (
            <Select
              {...control}
              placeholder="Choose an agent"
              value={agentId}
              onChange={(event) => setAgentId(event.target.value)}
            >
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id} disabled={!agent.isCallable}>
                  {agent.isCallable ? agent.name : `${agent.name} (not saved yet)`}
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
      </Fieldset>

      <Fieldset
        legend="Details for the agent"
        hint="Anything the agent should know about this person. Its prompt can use each one as {name}; one it does not mention is still passed on."
      >
        <Stack gap="sm">
          {details.map((detail, index) => (
            <Row key={index} gap="sm" align="end" wrap={false}>
              <Field label="Detail" className="w-48 shrink-0">
                {(control) => (
                  <Input
                    {...control}
                    placeholder="name"
                    value={detail.name}
                    onChange={(event) =>
                      setDetails(
                        details.map((item, at) =>
                          at === index ? { ...item, name: event.target.value } : item,
                        ),
                      )
                    }
                  />
                )}
              </Field>
              <Field label="Value" className="min-w-0 flex-1">
                {(control) => (
                  <Input
                    {...control}
                    placeholder="Ravi Kumar"
                    value={detail.value}
                    onChange={(event) =>
                      setDetails(
                        details.map((item, at) =>
                          at === index ? { ...item, value: event.target.value } : item,
                        ),
                      )
                    }
                  />
                )}
              </Field>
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

      <Fieldset legend="When">
        <SegmentedControl<When>
          label="When to call"
          options={[
            { value: "now", label: "Now" },
            { value: "later", label: "At a time" },
          ]}
          value={when}
          onChange={setWhen}
        />
        {when === "later" ? (
          <Stack gap="sm">
            <Row gap="md" align="start">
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
            </Row>
            <HelpText>In the workspace's timezone, {timezone}.</HelpText>
          </Stack>
        ) : null}
      </Fieldset>

      {error === null || error.field !== undefined ? null : (
        <Callout tone="danger" title="The call was not placed" live>
          {error.message}
        </Callout>
      )}

      <Row gap="sm">
        <Button type="submit" variant="primary" loading={isPending}>
          {when === "now" ? "Call now" : "Schedule call"}
        </Button>
        <Button variant="ghost" onClick={() => router.push("/calls")}>
          Cancel
        </Button>
      </Row>
    </Form>
  );
}
