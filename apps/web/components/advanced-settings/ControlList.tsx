"use client";

import { RuleList, SettingReset, Stack } from "@voxai/ui";
import {
  baselineFor,
  changedSettings,
  findSetting,
  resetSettings,
  type AdvancedSection,
} from "../../lib/advanced-settings";
import { withPatch, type AdvancedSectionProps, type Control } from "./section-types";

/**
 * A section's settings as a list: each one that is on show, its control, and under it the
 * line that offers to put it back when it has been moved.
 *
 * The list follows the registry's order and looks each control up by path, so one setting
 * can show alone when a search names it and a section reads the way the table lists it. A setting that hangs off a switch is left out while the switch is
 * off, as it was on the old tabs, unless a search names it: then it shows, marked as
 * waiting on the switch, because hiding what someone searched for by name reads as
 * "that setting does not exist".
 */

export type ControlListProps = AdvancedSectionProps & {
  section: AdvancedSection;
  /** One control per path in `section`. The section files type theirs to cover it exactly. */
  controls: Readonly<Record<string, Control>>;
};

export function ControlList({
  section,
  controls,
  config,
  onChange,
  errorFor,
  visible,
}: ControlListProps) {
  const baseline = baselineFor(config);
  const changed = new Set(changedSettings(section, config).map((setting) => setting.path));

  const rows = section.settings.flatMap((setting) => {
    const { path } = setting;
    const control = controls[path];
    if (control === undefined) return [];
    const parentOn = control.requires === undefined || control.requires(config);
    const isShown = visible === null ? parentOn : visible.has(path);
    if (!isShown) return [];

    const resetPaths = [path, ...(control.alsoReset ?? [])];
    const rowId = `${path}-row`;
    return [
      <Stack as="li" id={rowId} key={path} gap="sm" className="py-4 first:pt-0 last:pb-0">
        {control.render({
          config,
          label: setting.label,
          error: errorFor(path),
          errorFor,
          patch: (key, patch) => onChange(withPatch(config, key, patch)),
          onChange,
          inactive: !parentOn,
        })}
        {changed.has(path) ? (
          <SettingReset
            subject={setting.label}
            defaultText={control.defaultText(baseline)}
            onReset={() => {
              onChange(
                resetSettings(
                  config,
                  resetPaths.flatMap((resetPath) => findSetting(resetPath) ?? []),
                ),
              );
              // The reset line leaves with the change it offered to undo, so focus goes to
              // the setting's own control rather than falling to the top of the sheet.
              document
                .getElementById(rowId)
                ?.querySelector<HTMLElement>("input, select, textarea")
                ?.focus();
            }}
          />
        ) : null}
      </Stack>,
    ];
  });

  return <RuleList label={`${section.title} settings`}>{rows}</RuleList>;
}
