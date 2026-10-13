"use client";

import { Field, Select } from "@voxai/ui";

/** The optional "which agent answers" choice shared by the two ways of adding a number. */

const NO_AGENT = "";

export type AnsweredByFieldProps = {
  agents: readonly { readonly id: string; readonly name: string }[];
  /** The chosen agent id, or null for none. */
  value: string | null;
  onChange: (agentId: string | null) => void;
  /** What the choice applies to, for the hint: "every number you pick" or "this number". */
  hint: string;
};

export function AnsweredByField({ agents, value, onChange, hint }: AnsweredByFieldProps) {
  return (
    <Field label="Answered by" hint={hint}>
      {(field) => (
        <Select
          {...field}
          size="md"
          value={value ?? NO_AGENT}
          onChange={(event) =>
            onChange(event.target.value === NO_AGENT ? null : event.target.value)
          }
        >
          <option value={NO_AGENT}>No agent yet</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}
