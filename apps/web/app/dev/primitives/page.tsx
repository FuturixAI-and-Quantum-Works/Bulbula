"use client";

import { ArrowRight01Icon, Delete02Icon, PlayIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { useEffect, useRef, useState } from "react";
import {
  Aura,
  Badge,
  BarChart,
  Box,
  Button,
  Card,
  Checkbox,
  DeltaChip,
  Dialog,
  Divider,
  EmptyState,
  Field,
  Fieldset,
  Form,
  CopyField,
  Heading,
  HelpText,
  Icon,
  IconButton,
  Input,
  Label,
  Logo,
  PasswordInput,
  RadioGroup,
  Row,
  Select,
  Slider,
  Spinner,
  Stack,
  StatTile,
  Status,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  Textarea,
  Toaster,
  toast,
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

/**
 * Keeps a toast on screen until it is dismissed, so a screenshot or a slow look at the
 * design is not racing the dismiss timer.
 */
const STAY = { duration: Infinity };

/** The wait before the demo loading toast gives way. */
const DEMO_LOADING_MS = 3000;

/**
 * One of each tone, for the stack and for the static view. The loading toast has no timer
 * of its own, so the button's copy of it is dismissed after a moment, and the static view's
 * stays for a screenshot.
 */
function fireEveryTone(isHeld: boolean): void {
  toast.message("Copied to your clipboard", STAY);
  const loadingId = toast.loading("Placing the test call");
  if (!isHeld) window.setTimeout(() => toast.dismiss(loadingId), DEMO_LOADING_MS);
  toast.info("Calls are recorded in this workspace", {
    description: "Turn recording off under Settings if you do not want it.",
    ...STAY,
  });
  toast.warning("This number is not verified yet", {
    description: "Calls from it may be labelled as spam until the carrier verifies it.",
    ...STAY,
  });
  toast.error("Could not save the agent", {
    description: "The voice provider rejected the key. Check it under Connections.",
    action: { label: "Open connections", onClick: () => undefined },
    ...STAY,
  });
  toast.success("Google Calendar connected", {
    description: "Agents can now book into it.",
    action: { label: "Choose a calendar", onClick: () => undefined },
    ...STAY,
  });
}

const CHART_DATA = Array.from({ length: 30 }, (_, index) => {
  // A deterministic wave, so the page renders the same on every load.
  const total = 8 + Math.round(10 * Math.abs(Math.sin(index / 3))) + (index % 5);
  return {
    label: `${index + 1} Sep`,
    value: total,
    subValue: Math.round(total * (0.5 + 0.4 * Math.abs(Math.cos(index / 4)))),
  };
});

const TABLE_ROWS: readonly (readonly [string, number])[] = [
  ["Order Support", 12],
  ["Lead Qualifier", 11],
  ["Appointment Reminder", 11],
  ["Payment Collection", 10],
  ["Renewals", 8],
  ["Triage", 7],
  ["Surveys", 5],
  ["Onboarding", 4],
  ["Escalations", 3],
  ["Reactivation", 2],
  ["Billing Help", 2],
  ["Overflow", 1],
];

export default function PrimitivesPage() {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  // `?toasts=static` opens the gallery with one of each tone already showing and the stack
  // held open, which is how the toast design gets screenshotted. It reads the address in an
  // effect, not during render, so the server and the first client render agree.
  const [isToastStatic, setIsToastStatic] = useState(false);
  const hasFiredStaticToasts = useRef(false);
  useEffect(() => {
    setIsToastStatic(new URLSearchParams(window.location.search).get("toasts") === "static");
  }, []);
  useEffect(() => {
    // The ref keeps React's strict-mode double effect from stacking the set twice.
    if (!isToastStatic || hasFiredStaticToasts.current) return;
    hasFiredStaticToasts.current = true;
    fireEveryTone(true);
  }, [isToastStatic]);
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
            <Button loading>Saving agent</Button>
            <Button loading variant="primary">
              Saving agent
            </Button>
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
          <Heading level={2}>Badges and spinners</Heading>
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
            <Badge tone="neutral">12</Badge>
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

        <Stack gap="lg">
          <Heading level={2}>Status</Heading>
          <Box className={SWATCH_ROW}>
            <Status tone="neutral">Draft</Status>
            <Status tone="success">Completed</Status>
            <Status tone="warning">No answer</Status>
            <Status tone="danger">Failed</Status>
            <Status tone="info">Queued</Status>
            <Status tone="live">Live</Status>
            <Status tone="success" size="sm">
              Small
            </Status>
          </Box>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Stat tiles and charts</Heading>
          <Row gap="md" align="stretch" wrap>
            <Card className="min-w-64 flex-1">
              <StatTile
                label="Calls"
                value="1,284"
                delta={
                  <DeltaChip direction="up" sentiment="good">
                    +12%
                  </DeltaChip>
                }
                trend={[4, 6, 5, 9, 8, 12, 11, 15, 14, 18]}
                detail="Last 30 days"
              />
            </Card>
            <Card className="min-w-64 flex-1">
              <StatTile
                label="Failed calls"
                value="37"
                delta={
                  <DeltaChip direction="up" sentiment="bad">
                    +8%
                  </DeltaChip>
                }
                trend={[2, 2, 3, 2, 4, 3, 5, 4, 6, 5]}
                detail="Last 30 days"
              />
            </Card>
            <Card className="min-w-64 flex-1">
              <StatTile
                label="Answer rate"
                value="66%"
                delta={<DeltaChip direction="flat">0 pts</DeltaChip>}
                detail="29 of 44 connected"
              />
            </Card>
          </Row>
          <Card>
            <BarChart
              label="Calls per day"
              valueLabel="Total"
              subValueLabel="Answered"
              data={CHART_DATA}
              labelEvery={3}
            />
          </Card>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Tables</Heading>
          <Row gap="md" align="start" wrap>
            <Card padding="none" className="min-w-80 flex-1">
              <Table caption="Comfortable table">
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Agent</TableHeaderCell>
                    <TableHeaderCell align="end">Calls</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {TABLE_ROWS.slice(0, 5).map(([name, calls]) => (
                    <TableRow key={name} interactive>
                      <TableCell>{name}</TableCell>
                      <TableCell align="end" tabular>
                        {calls}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
            <Card padding="none" className="min-w-80 flex-1">
              <Table caption="Compact table with a sticky header" density="compact" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Agent</TableHeaderCell>
                    <TableHeaderCell align="end">Calls</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {TABLE_ROWS.map(([name, calls]) => (
                    <TableRow key={name} interactive>
                      <TableCell>{name}</TableCell>
                      <TableCell align="end" tabular>
                        {calls}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Row>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Empty states</Heading>
          <Row gap="md" align="stretch" wrap>
            <Card className="min-w-64 flex-1">
              <EmptyState
                compact
                title="No calls yet"
                description="Calls appear here once an agent answers one."
                icon={<Icon icon={Search01Icon} size="md" />}
              />
            </Card>
            <Card className="min-w-64 flex-1">
              <EmptyState
                compact
                variant="processing"
                title="Transcribing the recording"
                description="This usually takes under a minute."
              />
            </Card>
            <Card className="min-w-64 flex-1">
              <EmptyState
                compact
                variant="error"
                title="Could not load calls"
                description="The request timed out. Try again."
                icon={<Icon icon={Delete02Icon} size="md" />}
                action={<Button size="sm">Retry</Button>}
              />
            </Card>
          </Row>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Logo and aura</Heading>
          <Row gap="lg" align="center" wrap>
            <Logo variant="lockup" size="xl" />
            <Logo variant="lockup" size="md" />
            <Logo variant="mark" size="xl" />
            <Logo variant="mark" size="sm" />
          </Row>
          <Aura className="rounded-2xl border border-border-default">
            <Stack gap="sm" align="center" className="px-6 pt-32 pb-10 text-center">
              <Heading level={3} size="lg">
                Your first call is one test away
              </Heading>
              <Text tone="muted" size="sm">
                The aura sits behind a voice moment and fades into the canvas before the text.
              </Text>
            </Stack>
          </Aura>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Dialog</Heading>
          <Row gap="sm">
            <Button onClick={() => setIsDialogOpen(true)}>Open dialog</Button>
            <Button onClick={() => setIsLoading((current) => !current)} loading={isLoading}>
              Toggle loading
            </Button>
          </Row>
          <Dialog
            open={isDialogOpen}
            onOpenChange={setIsDialogOpen}
            title="Delete this agent?"
            description="Its calls and transcripts stay. Campaigns using it will stop."
            footer={
              <>
                <Button variant="ghost" onClick={() => setIsDialogOpen(false)}>
                  Cancel
                </Button>
                <Button variant="danger" onClick={() => setIsDialogOpen(false)}>
                  Delete agent
                </Button>
              </>
            }
          >
            <Text size="sm">Sizes to its content, with the form measure as the floor.</Text>
          </Dialog>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Toast</Heading>
          <Text size="sm" tone="muted" prose>
            Bottom right on a laptop, full width above the bottom edge on a phone. Fire several to
            see them stack, then hover the stack to fan it open. Errors and warnings stay twice as
            long as confirmations. Add{" "}
            <Text as="span" size="sm" mono>
              ?toasts=static
            </Text>{" "}
            to the address to open this page with one of each tone held on screen.
          </Text>
          <Box className={SWATCH_ROW}>
            <Button onClick={() => toast.success("Agent saved")}>Success</Button>
            <Button onClick={() => toast.error("Could not save the agent")}>Error</Button>
            <Button onClick={() => toast.warning("This number is not verified yet")}>
              Warning
            </Button>
            <Button onClick={() => toast.info("Calls are recorded in this workspace")}>Info</Button>
            <Button onClick={() => toast.message("Copied to your clipboard")}>Plain message</Button>
            <Button
              onClick={() => {
                const id = toast.loading("Placing the test call");
                window.setTimeout(() => toast.dismiss(id), DEMO_LOADING_MS);
              }}
            >
              Loading
            </Button>
          </Box>
          <Box className={SWATCH_ROW}>
            <Button
              variant="secondary"
              onClick={() =>
                toast.success("Google Calendar connected", {
                  description: "Agents can now book into it.",
                })
              }
            >
              With a description
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                toast.success("Link ready for maya@example.com", {
                  description: "Works only for that address. Expires 7 November 2026.",
                  action: { label: "Copy link", onClick: () => toast.message("Link copied") },
                })
              }
            >
              With an action
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                toast.error("The sign-in was not completed", {
                  description:
                    "The server did not sign you in: the redirect address is not registered for this client. Register it with the app, then connect again.",
                  action: { label: "Try again", onClick: () => undefined },
                })
              }
            >
              Long text
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                toast.promise(
                  new Promise((resolve) => window.setTimeout(resolve, DEMO_LOADING_MS)),
                  {
                    loading: "Saving the agent",
                    success: "Agent saved",
                    error: "Could not save the agent",
                  },
                )
              }
            >
              Promise, resolves
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                toast.promise(
                  new Promise((_resolve, reject) =>
                    window.setTimeout(() => reject(new Error("rejected")), DEMO_LOADING_MS),
                  ),
                  {
                    loading: "Saving the agent",
                    success: "Agent saved",
                    error: "Could not save the agent",
                  },
                )
              }
            >
              Promise, fails
            </Button>
            <Button variant="ghost" onClick={() => fireEveryTone(false)}>
              One of each
            </Button>
            <Button variant="ghost" onClick={() => toast.dismiss()}>
              Dismiss all
            </Button>
          </Box>
          {/*
            The gallery is outside the dashboard shell, which is where the app mounts the
            toaster, so it carries its own.
          */}
          <Toaster isExpanded={isToastStatic} maxVisible={isToastStatic ? 6 : 3} />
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
              00:04:17 · 12 turns
            </Text>
          </Stack>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Surfaces</Heading>
          <Row gap="md" align="stretch" wrap>
            <Card>
              <Text size="sm">Hairline</Text>
            </Card>
            <Card variant="sunken">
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

              <Field label="Password" hint="Shown or hidden with the toggle.">
                {(control) => <PasswordInput {...control} defaultValue="correct horse" />}
              </Field>

              <CopyField
                label="Invite link"
                value="https://voxai.example/accept-invitation/abc123"
              />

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
