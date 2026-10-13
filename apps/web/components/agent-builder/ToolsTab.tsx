"use client";

import Link from "next/link";
import { BookOpen01Icon, PlugSocketIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  ButtonLink,
  Card,
  Checkbox,
  EmptyState,
  Fieldset,
  Icon,
  Row,
  Stack,
  Text,
} from "@voxai/ui";
import type { KnowledgeBaseOption, ToolOption } from "../../lib/agent-queries";

/**
 * What the agent can do beyond talking: the tools it may call and the documents it
 * may quote from.
 *
 * Both are workspace-scoped resources the agent references by id, so this tab picks
 * from what exists rather than creating anything. Building a tool means writing a
 * JSON Schema and binding an HTTP endpoint and a credential, which is its own screen
 * — putting it inside a checkbox list here would make a long tab unusable and
 * duplicate a surface that belongs elsewhere.
 *
 * A disabled tool is still listed, with its state shown. Hiding it would leave
 * someone hunting for a tool they know they created, and the reason it will not fire
 * is exactly what they need to see.
 */

export type ToolsTabProps = {
  tools: readonly ToolOption[];
  knowledgeBases: readonly KnowledgeBaseOption[];
  selectedToolIds: readonly string[];
  selectedKnowledgeBaseIds: readonly string[];
  onToolsChange: (next: readonly string[]) => void;
  onKnowledgeBasesChange: (next: readonly string[]) => void;
  toolsError?: string | undefined;
  knowledgeBasesError?: string | undefined;
};

/** Adds or removes an id, preserving the rest. */
function toggle(ids: readonly string[], id: string, isOn: boolean): readonly string[] {
  return isOn ? [...ids, id] : ids.filter((entry) => entry !== id);
}

/**
 * A knowledge base's ingest state as a badge tone.
 *
 * `pending` and `processing` are neutral rather than warnings: they are the normal
 * path a freshly uploaded document takes, and colouring them amber would imply
 * something needs attention.
 */
function knowledgeBaseTone(status: string): "neutral" | "success" | "danger" {
  if (status === "ready") {
    return "success";
  }
  return status === "failed" ? "danger" : "neutral";
}

export function ToolsTab({
  tools,
  knowledgeBases,
  selectedToolIds,
  selectedKnowledgeBaseIds,
  onToolsChange,
  onKnowledgeBasesChange,
  toolsError,
  knowledgeBasesError,
}: ToolsTabProps) {
  return (
    <Stack gap="xxl">
      <Fieldset
        legend="Tools"
        hint="Functions the agent can call mid-conversation to look something up or do something. The model decides when, from each tool's description."
      >
        {tools.length === 0 ? (
          <Card padding="none" elevation="flat">
            <EmptyState
              compact
              icon={<Icon icon={PlugSocketIcon} size="lg" />}
              title="No tools in this workspace"
              description="A tool lets the agent check an order or book a slot instead of only talking about it. Tools are shared across agents, so one is enough to start."
              action={
                <ButtonLink as={Link} href="/settings/providers" variant="secondary">
                  Set up a tool
                </ButtonLink>
              }
            />
          </Card>
        ) : (
          <Stack gap="sm">
            {tools.map((tool) => (
              <Checkbox
                key={tool.id}
                checked={selectedToolIds.includes(tool.id)}
                onChange={(event) =>
                  onToolsChange(toggle(selectedToolIds, tool.id, event.target.checked))
                }
                label={
                  <Stack gap="xs">
                    <Row gap="sm" align="center">
                      <Text as="span" size="sm" weight="medium" mono>
                        {tool.name}
                      </Text>
                      <Badge size="sm" tone="neutral">
                        {tool.kind}
                      </Badge>
                      {/*
                        A tool the workspace has switched off can still be attached,
                        because the attachment outlives the switch — but it will not
                        fire, and that has to be visible here rather than discovered
                        on a call.
                      */}
                      {tool.enabled ? null : (
                        <Badge size="sm" tone="warning">
                          Disabled
                        </Badge>
                      )}
                    </Row>
                    <Text size="xs" tone="muted">
                      {tool.description}
                    </Text>
                  </Stack>
                }
              />
            ))}
            {toolsError === undefined ? null : (
              <Text size="xs" tone="danger" role="alert">
                {toolsError}
              </Text>
            )}
          </Stack>
        )}
      </Fieldset>

      <Fieldset
        legend="Knowledge bases"
        hint="Documents the agent can retrieve from while the caller waits, so it answers from your material rather than from memory."
      >
        {knowledgeBases.length === 0 ? (
          <Card padding="none" elevation="flat">
            <EmptyState
              compact
              icon={<Icon icon={BookOpen01Icon} size="lg" />}
              title="No knowledge bases yet"
              description="Upload a policy document or a product list and the agent can quote from it mid-call instead of guessing."
              action={
                <ButtonLink as={Link} href="/knowledge" variant="secondary">
                  Add a knowledge base
                </ButtonLink>
              }
            />
          </Card>
        ) : (
          <Stack gap="sm">
            {knowledgeBases.map((base) => (
              <Checkbox
                key={base.id}
                checked={selectedKnowledgeBaseIds.includes(base.id)}
                onChange={(event) =>
                  onKnowledgeBasesChange(
                    toggle(selectedKnowledgeBaseIds, base.id, event.target.checked),
                  )
                }
                label={
                  <Stack gap="xs">
                    <Row gap="sm" align="center">
                      <Text as="span" size="sm" weight="medium">
                        {base.name}
                      </Text>
                      <Badge size="sm" tone={knowledgeBaseTone(base.status)}>
                        {base.status}
                      </Badge>
                    </Row>
                    {base.description === null ? null : (
                      <Text size="xs" tone="muted">
                        {base.description}
                      </Text>
                    )}
                    {/*
                      Attaching a base that is still ingesting is allowed — it will
                      work once ingest finishes — but until then retrieval finds
                      nothing, which looks like the agent ignoring the document.
                    */}
                    {base.status === "ready" ? null : (
                      <Text size="xs" tone={base.status === "failed" ? "danger" : "muted"}>
                        {base.status === "failed"
                          ? "Ingest failed, so there is nothing to retrieve. Re-upload it from the Knowledge page."
                          : "Still processing. The agent will find nothing in it until that finishes."}
                      </Text>
                    )}
                  </Stack>
                }
              />
            ))}
            {knowledgeBasesError === undefined ? null : (
              <Text size="xs" tone="danger" role="alert">
                {knowledgeBasesError}
              </Text>
            )}
          </Stack>
        )}
      </Fieldset>
    </Stack>
  );
}
