"use client";

import { ArrowRight01Icon, Delete02Icon, PlayIcon, Search01Icon } from "@hugeicons/core-free-icons";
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
  Icon,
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

/**
 * Development-only gallery of every primitive in every state.
 *
 * This is where UI review happens: every state side by side, including the ones
 * that are hard to reach in the real product (loading, invalid, disabled). It has
 * already earned its keep — a `Button` in its loading state rendered completely
 * blank, and nothing but seeing it here would have caught that.
 *
 * It is also the page to open after touching `theme.css`. A token in the wrong
 * namespace compiles clean and emits no utility, so the failure arrives as a
 * control that looks slightly wrong rather than as an error.
 */

/** The form measure, for the controls that should not stretch across the page. */
const FORM_WIDTH = "max-w-(--container-form)";
/** A wrapping row of small examples. Tighter than `Row`'s default for swatches. */
const SWATCH_ROW = "flex flex-wrap items-center gap-3";

export default function PrimitivesPage() {
  return (
    <Box as="main" className="mx-auto max-w-(--container-page) px-4 py-12">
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
          <Box className={SWATCH_ROW}>
            <Button variant="primary">Primary</Button>
            <Button variant="voice">Talk to agent</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
          </Box>
          <Box className={SWATCH_ROW}>
            <Button size="sm">Small</Button>
            <Button size="md">Medium</Button>
            <Button size="lg">Large</Button>
          </Box>
          <Box className={SWATCH_ROW}>
            <Button loading>Loading</Button>
            <Button disabled>Disabled</Button>
            <Button variant="primary" startIcon={<Icon icon={Search01Icon} />}>
              With icon
            </Button>
          </Box>
          <Box className={SWATCH_ROW}>
            {/*
              `size="md"` on the icon rather than the inline default: an icon
              button has no text for `1em` to inherit from, so an inline-sized
              icon would collapse to the button's inherited font size.
            */}
            <IconButton label="Play" icon={<Icon icon={PlayIcon} size="md" />} />
            <IconButton label="Play" icon={<Icon icon={PlayIcon} size="md" />} variant="primary" />
            <IconButton
              label="Delete"
              icon={<Icon icon={Delete02Icon} size="md" />}
              variant="danger"
            />
            <IconButton label="Play" icon={<Icon icon={PlayIcon} size="sm" />} size="sm" />
            <IconButton label="Play" icon={<Icon icon={PlayIcon} size="md" />} round />
            <IconButton label="Play" icon={<Icon icon={PlayIcon} size="md" />} disabled />
          </Box>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Icons</Heading>
          <Text size="sm" tone="muted">
            Hugeicons throughout, always through the `Icon` primitive: it strips the raw
            width/height attributes the library emits, which would otherwise hardcode a pixel size
            at every call site and silently beat the class.
          </Text>
          <Box className={SWATCH_ROW}>
            <Icon icon={Search01Icon} size="xs" />
            <Icon icon={Search01Icon} size="sm" />
            <Icon icon={Search01Icon} size="md" />
            <Icon icon={Search01Icon} size="lg" />
            <Icon icon={Search01Icon} size="xl" />
            <Icon icon={Search01Icon} size="display" />
          </Box>
          {/*
            The default. Both icons should match their surrounding text exactly and
            sit on its baseline, at two different text sizes — that is the whole
            point of the `1em` default.
          */}
          <Stack gap="xs">
            <Text size="sm">
              Inline at small <Icon icon={ArrowRight01Icon} /> matches the text.
            </Text>
            <Text size="lg">
              Inline at large <Icon icon={ArrowRight01Icon} /> matches too.
            </Text>
          </Stack>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Status</Heading>
          <Box className={SWATCH_ROW}>
            <Badge tone="neutral">Draft</Badge>
            <Badge tone="accent">In progress</Badge>
            <Badge tone="success">Completed</Badge>
            <Badge tone="warning">No answer</Badge>
            <Badge tone="danger">Failed</Badge>
            <Badge tone="info">Queued</Badge>
          </Box>
          <Box className={SWATCH_ROW}>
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
          <Box className={SWATCH_ROW}>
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

        <Box className={FORM_WIDTH}>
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
