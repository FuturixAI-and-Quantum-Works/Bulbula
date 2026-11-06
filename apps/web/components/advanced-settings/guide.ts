import { guided, type FieldGuidance, type GuidedFieldProps } from "../../lib/agent-guidance";

/**
 * A setting's guidance under the registry's name for it.
 *
 * The hint and the "Why?" are the tuning notes lifted from the schema, kept as they were.
 * The label is replaced with the one the registry lists and the search matches, so a
 * setting is called the same thing in the list, in its section and under its control.
 */
export function guide(label: string, entry: FieldGuidance, note?: string): GuidedFieldProps {
  return { ...guided(entry, note), label };
}
