"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { InformationCircleIcon, CancelCircleIcon } from "@hugeicons/core-free-icons";
import {
  Button,
  ButtonLink,
  Callout,
  Card,
  Field,
  Fieldset,
  Form,
  HelpText,
  Icon,
  Input,
  Row,
  Select,
  toast,
} from "@voxai/ui";
import { createAnotherWorkspace } from "../app/(dashboard)/workspaces/new/actions";
import type { WorkspaceCopySummary } from "../lib/workspace-copy";
import { CopyChoice, type CopyGroup } from "./CopyChoice";
import { NewWorkspaceSummary } from "./NewWorkspaceSummary";

/**
 * Creating another workspace, optionally set up from the current one, with a summary of
 * what it will start with beside the form.
 *
 * Provider connections and the timezone come across without asking, because a new
 * workspace that cannot place a call is rarely what anyone wants. Agents and knowledge
 * bases are opt-in: a workspace for a different client usually wants neither, and
 * copying them unasked would mean deleting them one by one.
 */

export type NewWorkspaceFormProps = {
  /** The workspace the copy comes from, named so the choices say where things come from. */
  currentWorkspaceName: string;
  /** The current workspace's zone, preselected. */
  timezone: string;
  /** Canonical IANA zones, resolved on the server so the list matches what it validates against. */
  timezones: readonly string[];
  /** Whether the user is an admin of the current workspace, which copying requires. */
  canCopy: boolean;
  /** What there is to copy, so an empty choice can say so instead of offering nothing. */
  available: { connections: CopyGroup; agents: CopyGroup; knowledgeBases: CopyGroup };
};

export function NewWorkspaceForm({
  currentWorkspaceName,
  timezone: initialTimezone,
  timezones,
  canCopy,
  available,
}: NewWorkspaceFormProps) {
  const router = useRouter();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [timezone, setTimezone] = useState(initialTimezone);
  const [includeAgents, setIncludeAgents] = useState(false);
  const [includeKnowledgeBases, setIncludeKnowledgeBases] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  async function handleSubmit(): Promise<void> {
    setServerError(null);
    if (name.trim() === "") {
      setNameError("Give the workspace a name.");
      nameRef.current?.focus();
      return;
    }
    setNameError(undefined);

    setIsSubmitting(true);
    const result = await createAnotherWorkspace({
      name,
      timezone,
      includeAgents: canCopy && includeAgents,
      includeKnowledgeBases: canCopy && includeKnowledgeBases,
    });

    if (result.status === "error") {
      setIsSubmitting(false);
      if (result.field === "name") {
        setNameError(result.message);
        nameRef.current?.focus();
      } else {
        setServerError(result.message);
      }
      return;
    }

    announceCopy(name.trim(), result.copied);

    // `refresh` before `push`, as on onboarding: the session now points at the new
    // workspace, and a cached tree would still render the old one. The pending state
    // stays set, because the navigation unmounts this component.
    router.refresh();
    router.push("/overview");
  }

  const copiesAgentsWithoutKnowledge =
    includeAgents && !includeKnowledgeBases && available.knowledgeBases.count > 0;

  return (
    <Row align="start" gap="xl">
      <Card className="grow basis-120">
        <Form noValidate aria-label="New workspace" onSubmit={() => void handleSubmit()}>
          <Field label="Workspace name" error={nameError} required>
            {(control) => (
              <Input
                {...control}
                ref={nameRef}
                autoFocus
                placeholder="Acme Sales"
                maxLength={100}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (nameError !== undefined && event.target.value.trim() !== "") {
                    setNameError(undefined);
                  }
                }}
              />
            )}
          </Field>

          <Field
            label="Timezone"
            hint={`Starts as ${currentWorkspaceName}'s. Campaign calling windows are measured in this zone.`}
            required
          >
            {(control) => (
              <Select
                {...control}
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
              >
                {timezones.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          {canCopy ? (
            <Fieldset
              legend={`Bring over from ${currentWorkspaceName}`}
              hint="Everything brought over is a separate copy. Changing it in one workspace leaves the other as it is."
            >
              <CopyChoice
                label="Provider connections"
                group={available.connections}
                checked={available.connections.count > 0}
                disabled
                description={
                  available.connections.count === 0
                    ? "There are no provider connections to bring over."
                    : `Come over automatically: ${nameList(available.connections)}. Test each one again in the new workspace before relying on it.`
                }
              />
              <CopyChoice
                label="Agents"
                group={available.agents}
                checked={includeAgents}
                disabled={available.agents.count === 0}
                onChange={setIncludeAgents}
                description={
                  available.agents.count === 0
                    ? "There are no agents to bring over."
                    : `${nameList(available.agents)}.`
                }
              />
              <CopyChoice
                label="Knowledge bases"
                group={available.knowledgeBases}
                checked={includeKnowledgeBases}
                disabled={available.knowledgeBases.count === 0}
                onChange={setIncludeKnowledgeBases}
                description={
                  available.knowledgeBases.count === 0
                    ? "There are no knowledge bases to bring over."
                    : `${nameList(available.knowledgeBases)}. Sources are indexed again in the new workspace.`
                }
              />
              {copiesAgentsWithoutKnowledge ? (
                <Callout
                  tone="info"
                  icon={<Icon icon={InformationCircleIcon} size="sm" />}
                  title="Copied agents will not search any knowledge base until you add one to them."
                />
              ) : null}
            </Fieldset>
          ) : (
            <HelpText>
              The new workspace starts empty. Only an owner or admin of {currentWorkspaceName} can
              bring its connections, agents and knowledge bases over.
            </HelpText>
          )}

          {serverError === null ? null : (
            <Callout
              tone="danger"
              live
              icon={<Icon icon={CancelCircleIcon} size="sm" />}
              title={serverError}
            />
          )}

          <Row gap="md">
            <Button type="submit" variant="primary" size="lg" loading={isSubmitting}>
              Create workspace
            </Button>
            <ButtonLink as={Link} href="/overview" variant="ghost" size="lg">
              Cancel
            </ButtonLink>
          </Row>
        </Form>
      </Card>

      <NewWorkspaceSummary
        name={name}
        timezone={timezone}
        currentWorkspaceName={currentWorkspaceName}
        canCopy={canCopy}
        connections={available.connections.count}
        agents={{ available: available.agents.count, copied: includeAgents }}
        knowledgeBases={{ available: available.knowledgeBases.count, copied: includeKnowledgeBases }}
      />
    </Row>
  );
}

/** "A, B and C" from the names, with the rest summed up: "A, B, and 5 more". */
function nameList(group: CopyGroup): string {
  const rest = group.count - group.names.length;
  if (rest > 0) {
    return `${group.names.join(", ")}, and ${rest} more`;
  }
  if (group.names.length <= 1) {
    return group.names.join("");
  }
  return `${group.names.slice(0, -1).join(", ")} and ${group.names[group.names.length - 1]}`;
}

function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * Tells the user what came across, and above all what did not.
 *
 * A connection that could not be copied is a warning rather than a footnote: an agent
 * using it fails its first call in the new workspace, and the user should hear that here
 * rather than from a caller.
 */
function announceCopy(name: string, copied: WorkspaceCopySummary | null): void {
  if (copied === null) {
    toast.success(`Created ${name}`);
    return;
  }

  const parts = [
    countLabel(copied.credentials, "connection"),
    copied.agents > 0 ? countLabel(copied.agents, "agent") : null,
    copied.knowledgeBases > 0 ? countLabel(copied.knowledgeBases, "knowledge base") : null,
  ].filter((part) => part !== null);
  const reindexing =
    copied.reindexingSources > 0
      ? ` ${countLabel(copied.reindexingSources, "source")} will be indexed again.`
      : "";
  toast.success(`Created ${name}`, { description: `Copied ${parts.join(", ")}.${reindexing}` });

  if (copied.unreadableProviders.length > 0) {
    toast.error("Some connections were not copied", {
      description: `${copied.unreadableProviders.join(", ")} could not be read. Connect them again on the Connections page.`,
    });
  }
}
