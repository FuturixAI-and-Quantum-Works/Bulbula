"use client";

import { Alert01Icon } from "@hugeicons/core-free-icons";
import { Box, Callout, Icon, Stack, Text, TextLink } from "@voxai/ui";
import { fieldLabel } from "./draft";
import { placeForPath, type Place } from "./editor-places";

/**
 * The list of what a refused save objected to, each with a link to where it is fixed.
 *
 * A save that fails somewhere out of sight is indistinguishable from one that did nothing,
 * so the refusal is stated at the top of the page. A field on a card is a scroll away; one in
 * the Advanced settings sheet opens the sheet at its section, which is why the link carries
 * a place and not just an anchor.
 */

export type SaveErrorsProps = {
  /** The fields the last save refused and nobody has edited since, as path and message. */
  refused: readonly (readonly [string, string])[];
  /** Why the save failed when no field is to blame, such as a lost connection. */
  message: string | null;
  /** Null while the agent has never been saved. */
  liveVersion: number | null;
  onGo: (place: Place) => void;
};

function anchorFor(place: Place): string {
  return place.kind === "card" ? `#${place.card}` : "#advanced";
}

export function SaveErrors({ refused, message, liveVersion, onGo }: SaveErrorsProps) {
  if (refused.length === 0 && message === null) return null;

  const title =
    refused.length === 0
      ? "Not saved."
      : `Not saved. ${refused.length === 1 ? "1 field needs" : `${refused.length} fields need`} attention.`;

  return (
    <Box id="save-errors" className="scroll-mt-6">
      <Callout live tone="danger" icon={<Icon icon={Alert01Icon} size="sm" />} title={title}>
        <Stack gap="sm">
          <Text size="sm">
            {liveVersion === null
              ? "Nothing was saved. "
              : `Nothing was changed and version ${liveVersion} is still live. `}
            {refused.length === 0 ? (message ?? "") : "Fix these, then save again."}
          </Text>
          {refused.length === 0 ? null : (
            <Stack as="ul" gap="xs" className="m-0 list-disc ps-5">
              {refused.map(([path, text]) => {
                const place = placeForPath(path);
                return (
                  <Text as="li" size="sm" key={path}>
                    {place === undefined ? (
                      fieldLabel(path)
                    ) : (
                      <TextLink
                        href={anchorFor(place)}
                        tone="accent"
                        variant="inline"
                        onClick={(event) => {
                          event.preventDefault();
                          onGo(place);
                        }}
                      >
                        {fieldLabel(path)}
                      </TextLink>
                    )}
                    : {text}
                  </Text>
                );
              })}
            </Stack>
          )}
        </Stack>
      </Callout>
    </Box>
  );
}
