"use client";

import { useState } from "react";
import Link from "next/link";
import { BookOpen01Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Checkbox,
  HelpText,
  Icon,
  Row,
  SettingRow,
  Stack,
  Switch,
  Text,
  TextLink,
} from "@voxai/ui";
import type { KnowledgeBaseOption } from "../../../lib/agent-queries";
import { toggled, type AbilityProps } from "./ability-props";

/**
 * The knowledge bases the agent looks things up in. Every base in the workspace is offered,
 * including one still ingesting, with its status shown: hiding it would leave someone
 * hunting for a thing they know they added.
 */

export type AbilityKnowledgeProps = AbilityProps & {
  knowledgeBases: readonly KnowledgeBaseOption[];
};

function statusTone(status: string): "neutral" | "success" | "danger" {
  if (status === "ready") return "success";
  return status === "failed" ? "danger" : "neutral";
}

export function AbilityKnowledge({
  config,
  updateConfig,
  errorFor,
  state,
  knowledgeBases,
}: AbilityKnowledgeProps) {
  // On with nothing chosen yet is not something the config can say.
  const [isOpened, setIsOpened] = useState(false);
  const isOn = state.isOn || isOpened;
  const setIds = (knowledgeBaseIds: string[]) =>
    updateConfig((current) => ({ ...current, knowledgeBaseIds }));
  const error = errorFor("config.knowledgeBaseIds");

  return (
    <SettingRow
      icon={<Icon icon={BookOpen01Icon} size="sm" />}
      title="Knowledge"
      description={!state.isOn && isOpened ? "Choose which documents it may use." : state.line}
      control={
        <Switch
          label="Knowledge"
          labelHidden
          checked={isOn}
          onChange={(event) => {
            setIsOpened(event.target.checked);
            if (!event.target.checked) setIds([]);
          }}
        />
      }
    >
      {!isOn ? null : knowledgeBases.length === 0 ? (
        <Text size="sm" tone="muted">
          No knowledge bases yet.{" "}
          <TextLink as={Link} href="/knowledge" tone="accent">
            Add a knowledge base
          </TextLink>
        </Text>
      ) : (
        <Stack gap="sm">
          {knowledgeBases.map((base) => (
            <Checkbox
              key={base.id}
              checked={config.knowledgeBaseIds.includes(base.id)}
              onChange={(event) =>
                setIds(toggled(config.knowledgeBaseIds, base.id, event.target.checked))
              }
              label={
                <Stack gap="xs">
                  <Row gap="sm" align="center">
                    <Text as="span" size="sm" weight="medium">
                      {base.name}
                    </Text>
                    <Badge size="sm" tone={statusTone(base.status)}>
                      {base.status}
                    </Badge>
                  </Row>
                  {base.description === null ? null : (
                    <Text size="xs" tone="muted">
                      {base.description}
                    </Text>
                  )}
                  {/*
                    Attaching a base that is not ready is allowed, because it will work
                    once ingest finishes, but until then retrieval finds nothing, which
                    looks like the agent ignoring the document.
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
        </Stack>
      )}
      {error === undefined ? null : (
        <HelpText tone="error" role="alert">
          {error}
        </HelpText>
      )}
    </SettingRow>
  );
}
