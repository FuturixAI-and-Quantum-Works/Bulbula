"use client";

import * as stylex from "@stylexjs/stylex";
import {
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Divider,
  Field,
  Fieldset,
  Form,
  Heading,
  HelpText,
  IconButton,
  Input,
  Label,
  RadioGroup,
  Row,
  Select,
  Slider,
  Spinner,
  Stack,
  Switch,
  Text,
  Textarea,
} from "@voxai/ui";
import { space, size } from "@voxai/tokens/space.stylex";

/**
 * Development-only gallery of every primitive in every state.
 *
 * Its real job is to be a compile target: `tsc` does not run the StyleX Babel
 * plugin, so a style that type-checks can still fail to compile or silently
 * emit nothing. Rendering every primitive here means `next build` exercises all
 * of them, and any invalid style becomes a build failure rather than a blank
 * control someone finds in production.
 *
 * It is also where UI review happens: every state side by side, including the
 * ones that are hard to reach in the real product (loading, invalid, disabled).
 */

const styles = stylex.create({
  page: {
    maxWidth: size.measurePage,
    marginInline: "auto",
    paddingBlock: space.xxxl,
    paddingInline: space.lg,
  },
  swatchRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.md,
    alignItems: "center",
  },
  formWidth: {
    maxWidth: size.measureForm,
  },
});

/** Placeholder glyph, so IconButton has something to render without an icon set. */
function DotIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="4" fill="currentColor" />
    </svg>
  );
}

export default function PrimitivesPage() {
  return (
    <Box as="main" style={styles.page}>
      <Stack gap="xxxl">
        <Stack gap="sm">
          <Text eyebrow size="xs" tone="muted">
            Development only
          </Text>
          <Heading level={1}>Primitives</Heading>
          <Text tone="muted" prose>
            Every primitive in every state. This page exists so the build compiles all of them, and
            so you can review the states that are hard to reach in the product side by side.
          </Text>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Buttons</Heading>
          <Box style={styles.swatchRow}>
            <Button variant="primary">Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
          </Box>
          <Box style={styles.swatchRow}>
            <Button size="sm">Small</Button>
            <Button size="md">Medium</Button>
            <Button size="lg">Large</Button>
          </Box>
          <Box style={styles.swatchRow}>
            <Button loading>Loading</Button>
            <Button disabled>Disabled</Button>
            <Button variant="primary" startIcon={<DotIcon />}>
              With icon
            </Button>
          </Box>
          <Box style={styles.swatchRow}>
            <IconButton label="Play" icon={<DotIcon />} />
            <IconButton label="Play" icon={<DotIcon />} variant="primary" />
            <IconButton label="Delete" icon={<DotIcon />} variant="danger" />
            <IconButton label="Play" icon={<DotIcon />} size="sm" />
            <IconButton label="Play" icon={<DotIcon />} round />
            <IconButton label="Play" icon={<DotIcon />} disabled />
          </Box>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Status</Heading>
          <Box style={styles.swatchRow}>
            <Badge tone="neutral">Draft</Badge>
            <Badge tone="accent">In progress</Badge>
            <Badge tone="success">Completed</Badge>
            <Badge tone="warning">No answer</Badge>
            <Badge tone="danger">Failed</Badge>
            <Badge tone="info">Queued</Badge>
          </Box>
          <Box style={styles.swatchRow}>
            <Badge tone="success" solid>
              Live
            </Badge>
            <Badge tone="neutral" pill>
              12
            </Badge>
            <Badge tone="accent" size="sm">
              Beta
            </Badge>
          </Box>
          <Box style={styles.swatchRow}>
            <Spinner size="sm" label="Loading agents" />
            <Spinner size="md" tone="accent" label="Loading agents" />
            <Spinner size="lg" tone="muted" label="Loading agents" />
          </Box>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Typography</Heading>
          <Stack gap="sm">
            <Heading level={3} size="display">
              Display
            </Heading>
            <Heading level={3} size="xl">
              Extra large
            </Heading>
            <Heading level={3} size="lg">
              Large
            </Heading>
            <Heading level={3} size="md">
              Medium
            </Heading>
            <Heading level={3} size="sm">
              Small
            </Heading>
          </Stack>
          <Stack gap="xs">
            <Text size="lg">Large body text</Text>
            <Text size="md">Default body text</Text>
            <Text size="sm" tone="muted">
              Small muted text
            </Text>
            <Text size="xs" tone="subtle">
              Extra small subtle text
            </Text>
            <Text mono size="sm">
              9f3dc173-ac02-41a3-ad79-0de9d51625e3
            </Text>
            <Text tabular size="sm">
              00:04:17 · $0.062
            </Text>
          </Stack>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Surfaces</Heading>
          <Row gap="md" align="stretch" wrap>
            <Card elevation="flat">
              <Text size="sm">Flat</Text>
            </Card>
            <Card elevation="low">
              <Text size="sm">Low</Text>
            </Card>
            <Card elevation="medium">
              <Text size="sm">Medium</Text>
            </Card>
            <Card elevation="sunken">
              <Text size="sm">Sunken</Text>
            </Card>
            <Card tone="accent">
              <Text size="sm">Accent</Text>
            </Card>
            <Card tone="danger">
              <Text size="sm">Danger</Text>
            </Card>
            <Card interactive>
              <Text size="sm">Interactive</Text>
            </Card>
            <Card selected>
              <Text size="sm">Selected</Text>
            </Card>
          </Row>
        </Stack>

        <Divider label="Form controls" />

        <Box style={styles.formWidth}>
          <Form>
            <Stack gap="xl">
              <Fieldset legend="Agent basics" hint="How the agent introduces itself on a call.">
                <Field label="Agent name" hint="Only you see this. Callers never hear it.">
                  {(control) => <Input {...control} placeholder="Support triage" />}
                </Field>

                <Field
                  label="Welcome message"
                  hint="Spoken as soon as the call connects. Use {name} for variables."
                >
                  {(control) => (
                    <Textarea
                      {...control}
                      rows={3}
                      maxLength={300}
                      placeholder="Hi, thanks for calling."
                    />
                  )}
                </Field>

                <Field label="Webhook URL" error="Enter a URL starting with https://" required>
                  {(control) => <Input {...control} type="url" defaultValue="notaurl" />}
                </Field>
              </Fieldset>

              <Fieldset legend="Voice">
                <Field label="Text to speech provider">
                  {(control) => (
                    <Select {...control} placeholder="Choose a provider">
                      <option value="elevenlabs">ElevenLabs</option>
                      <option value="cartesia">Cartesia</option>
                      <option value="deepgram">Deepgram</option>
                    </Select>
                  )}
                </Field>

                <Field
                  label="Temperature"
                  hint="Higher values make the agent more varied and less predictable."
                >
                  {(control) => (
                    <Slider {...control} min={0} max={1} step={0.05} defaultValue={0.2} />
                  )}
                </Field>

                <Field
                  label="Endpointing"
                  hint="Silence the agent waits for before deciding the caller has finished."
                >
                  {(control) => (
                    <Slider
                      {...control}
                      min={50}
                      max={1000}
                      step={10}
                      defaultValue={200}
                      unit="ms"
                    />
                  )}
                </Field>
              </Fieldset>

              <Fieldset legend="Call behaviour">
                <Switch label="Record calls" defaultChecked />
                <Switch label="Detect voicemail" />
                <Switch label="Allow keypad input" disabled />
                <Checkbox label="Hang up after silence" defaultChecked />
                <Checkbox label="Partially selected" indeterminate />
                <Checkbox label="Unavailable option" disabled />
              </Fieldset>

              <Fieldset legend="Interruptions">
                <RadioGroup
                  name="response-rate"
                  label="Response rate"
                  hint="How eagerly the agent jumps in once the caller pauses."
                  defaultValue="balanced"
                  options={[
                    { value: "rapid", label: "Rapid", hint: "Answers fast, interrupts more." },
                    { value: "balanced", label: "Balanced" },
                    { value: "patient", label: "Patient", hint: "Waits for a clear pause." },
                  ]}
                />
              </Fieldset>

              <Stack gap="sm">
                <Label htmlFor="standalone" required>
                  Standalone label
                </Label>
                <Input id="standalone" placeholder="With its own label" />
                <HelpText>Neutral help text.</HelpText>
                <HelpText tone="error">Error help text.</HelpText>
              </Stack>

              <Row gap="sm" justify="end">
                <Button variant="ghost" type="reset">
                  Cancel
                </Button>
                <Button variant="primary" type="submit">
                  Save agent
                </Button>
              </Row>
            </Stack>
          </Form>
        </Box>
      </Stack>
    </Box>
  );
}
