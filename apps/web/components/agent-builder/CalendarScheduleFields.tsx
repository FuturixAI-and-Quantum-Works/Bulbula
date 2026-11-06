"use client";

import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons";
import type { CalendarSchedule } from "@voxai/core";
import {
  Button,
  Field,
  Fieldset,
  HelpText,
  Icon,
  IconButton,
  Input,
  Row,
  Select,
  Stack,
  Text,
  ToggleChip,
} from "@voxai/ui";

/**
 * How long a visit is and when the business is open, for a calendar with no booking pages
 * of its own (Google). Free times are these hours less whatever the calendar already holds.
 *
 * One set of sessions for every open day, because that is how most clinics and salons
 * work: "10 to 1 and 5 to 8, Monday to Saturday". A second session is a row, not a toggle.
 */

const VISIT_LENGTHS = [10, 15, 20, 30, 45, 60, 90, 120] as const;

/** Monday first, as a week is read in India and most of the world. */
const WEEKDAYS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
] as const;

const MAX_SESSIONS = 4;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** A new session starts an hour after the last one ends, and is an hour long. */
function nextSession(schedule: CalendarSchedule) {
  const last = schedule.windows.at(-1)?.end ?? "09:00";
  const [hours = 9, minutes = 0] = last.split(":").map(Number);
  const startHour = Math.min(hours + 1, 22);
  return {
    start: `${pad(startHour)}:${pad(minutes)}`,
    end: `${pad(startHour + 1)}:${pad(minutes)}`,
  };
}

export type CalendarScheduleFieldsProps = {
  value: CalendarSchedule;
  onChange: (next: CalendarSchedule) => void;
  /** The zone the hours are in, named so nobody enters them in their own. */
  timeZone: string;
  errorFor: (field: string) => string | undefined;
};

export function CalendarScheduleFields({
  value,
  onChange,
  timeZone,
  errorFor,
}: CalendarScheduleFieldsProps) {
  const windowsError =
    errorFor("schedule.windows") ??
    value.windows.map((_, index) => errorFor(`schedule.windows.${index}`)).find(Boolean);

  return (
    <Stack gap="md">
      <Field
        label="Appointment length"
        hint="How long one visit takes. Free times are offered this far apart."
        required
      >
        {(control) => (
          <Select
            {...control}
            value={String(value.slotMinutes)}
            onChange={(event) => onChange({ ...value, slotMinutes: Number(event.target.value) })}
          >
            {VISIT_LENGTHS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes < 60
                  ? `${minutes} minutes`
                  : minutes === 60
                    ? "1 hour"
                    : `${minutes / 60} hours`}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Fieldset variant="field" legend="Open on" hint="The days the agent can book visits.">
        <Row gap="sm" wrap>
          {WEEKDAYS.map(({ day, label }) => (
            <ToggleChip
              key={day}
              pressed={value.days.includes(day)}
              onPressedChange={(isOpen) =>
                onChange({
                  ...value,
                  days: isOpen
                    ? [...value.days, day].toSorted((a, b) => a - b)
                    : value.days.filter((chosen) => chosen !== day),
                })
              }
            >
              {label}
            </ToggleChip>
          ))}
        </Row>
        {errorFor("schedule.days") === undefined ? null : (
          <HelpText tone="error">{errorFor("schedule.days")}</HelpText>
        )}
      </Fieldset>

      <Fieldset
        variant="field"
        legend="Opening hours"
        hint={`Each open day, in ${timeZone}. Add a second session for a break, such as lunch.`}
      >
        <Stack gap="sm">
          {value.windows.map((window, index) => (
            <Row
              // Index keys: sessions have no id, and reordering is not offered.
              key={index}
              gap="sm"
              align="center"
              wrap={false}
            >
              <Input
                type="time"
                aria-label={`Session ${index + 1} opens`}
                value={window.start}
                onChange={(event) =>
                  onChange({
                    ...value,
                    windows: value.windows.map((entry, at) =>
                      at === index ? { ...entry, start: event.target.value } : entry,
                    ),
                  })
                }
              />
              <Text as="span" size="sm" tone="muted">
                to
              </Text>
              <Input
                type="time"
                aria-label={`Session ${index + 1} closes`}
                value={window.end}
                onChange={(event) =>
                  onChange({
                    ...value,
                    windows: value.windows.map((entry, at) =>
                      at === index ? { ...entry, end: event.target.value } : entry,
                    ),
                  })
                }
              />
              {value.windows.length > 1 ? (
                <IconButton
                  label={`Remove session ${index + 1}`}
                  icon={<Icon icon={Delete02Icon} size="sm" />}
                  variant="ghost"
                  onClick={() =>
                    onChange({ ...value, windows: value.windows.filter((_, at) => at !== index) })
                  }
                />
              ) : null}
            </Row>
          ))}
          {value.windows.length < MAX_SESSIONS ? (
            <Row>
              <Button
                size="sm"
                variant="ghost"
                startIcon={<Icon icon={Add01Icon} size="sm" />}
                onClick={() =>
                  onChange({ ...value, windows: [...value.windows, nextSession(value)] })
                }
              >
                Add a session
              </Button>
            </Row>
          ) : null}
          {windowsError === undefined ? null : <HelpText tone="error">{windowsError}</HelpText>}
        </Stack>
      </Fieldset>
    </Stack>
  );
}
