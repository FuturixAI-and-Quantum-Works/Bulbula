import {
  Badge,
  Card,
  Heading,
  Icon,
  type IconSvgElement,
  MessageBubble,
  Row,
  Stack,
  Text,
} from "@voxai/ui";
import { fillBusiness, templateGreeting, type AgentTemplate } from "../../lib/agent-templates";
import { templateTags } from "./template-tags";

/**
 * The chosen template, shown before it is used, after the details panel beside the
 * ElevenLabs template browser.
 *
 * It answers what a business user wants to know before committing: how the agent
 * will open a call, what it has been told to do, and what it turns on. The greeting
 * and the instructions already carry the business's name as it is typed, so the
 * preview is the agent they are about to get rather than a generic sample.
 */

export type TemplatePreviewProps = {
  template: AgentTemplate;
  icon: IconSvgElement;
  business: string;
  language: string;
};

export function TemplatePreview({ template, icon, business, language }: TemplatePreviewProps) {
  const tags = templateTags(template);
  return (
    <Card padding="lg" aria-label={`Preview of ${template.title}`} className="h-full">
      <Stack gap="lg">
        <Stack gap="xs">
          <Row gap="sm" align="center" wrap={false}>
            <Icon icon={icon} size="md" />
            <Heading level={3} size="sm">
              {template.title}
            </Heading>
          </Row>
          <Text size="sm" tone="muted">
            {template.description}
          </Text>
        </Stack>

        {template.id === "blank" ? null : (
          <Stack gap="sm">
            <Text size="xs" weight="medium" tone="subtle">
              How it opens the call
            </Text>
            <MessageBubble role="agent">
              {fillBusiness(templateGreeting(template, language, undefined), business)}
            </MessageBubble>
          </Stack>
        )}

        <Stack gap="sm">
          <Text size="xs" weight="medium" tone="subtle">
            What it is told to do
          </Text>
          <Text size="sm" tone="muted" clamp={3}>
            {template.prompt.trim() === ""
              ? "Nothing yet. You write the instructions in the next step."
              : fillBusiness(template.prompt, business)}
          </Text>
        </Stack>

        {tags.length === 0 ? null : (
          <Stack gap="sm">
            <Text size="xs" weight="medium" tone="subtle">
              Turns on
            </Text>
            <Row gap="xs">
              {tags.map((tag) => (
                <Badge key={tag} size="sm" tone="neutral">
                  {tag}
                </Badge>
              ))}
            </Row>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
