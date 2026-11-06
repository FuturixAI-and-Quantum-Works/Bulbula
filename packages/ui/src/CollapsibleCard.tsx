"use client";

import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import * as RadixCollapsible from "@radix-ui/react-collapsible";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { IconTile } from "./IconTile";
import { Text } from "./Text";

/**
 * A card whose whole header opens and closes it: a glyph, a name and one line saying what
 * is inside, a state that stays visible while it is shut, and a chevron.
 *
 * For a long list of settings split into groups, where nobody wants all of them at once
 * and the header still has to say how many in each differ from the defaults. `Disclosure`
 * is the lighter cousin for a single optional part of a form; its state hides when it
 * opens and its row carries no glyph. Here the state (`aside`) stays put either way,
 * because "2 changed" matters more once the card is open, not less.
 *
 * On Radix, like `Disclosure`, so the header is a real button that owns `aria-expanded`
 * and `aria-controls`, Enter and Space toggle it, and the body is a labelled group named
 * by that button. The body unmounts while shut, so a closed card costs nothing to render.
 *
 * The caller owns `open`, because the sheet around a set of these decides which to open
 * for a search or a refused field, and a card cannot know that.
 */

export type CollapsibleCardProps = {
  /**
   * Names the card's root so something can scroll to it, and prefixes the header button's
   * id (`${id}-trigger`) so something can focus it.
   */
  id: string;
  title: string;
  /** What is inside, in a sentence. Always visible. */
  description?: string;
  /** A glyph in a tile before the title, usually an `Icon`. Decorative. */
  icon?: React.ReactNode;
  /** The state beside the chevron, such as a `Badge`. Always visible. */
  aside?: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function CollapsibleCard({
  id,
  title,
  description,
  icon,
  aside,
  open,
  onOpenChange,
  children,
  className,
}: CollapsibleCardProps) {
  const triggerId = `${id}-trigger`;
  return (
    <RadixCollapsible.Root
      id={id}
      open={open}
      onOpenChange={onOpenChange}
      className={cn(
        "min-w-0 scroll-mt-4 rounded-xl border border-border-default bg-surface",
        className,
      )}
    >
      <RadixCollapsible.Trigger
        id={triggerId}
        className={cn(
          "group flex w-full min-h-18 items-center gap-4 px-5 py-4",
          "cursor-pointer select-none rounded-xl text-start",
          "transition-colors duration-instant ease-out hover:bg-surface-hover",
          // Open, the header sits on the body's rule, so it squares its own bottom edge.
          "data-[state=open]:rounded-b-none",
          "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        )}
      >
        {icon === undefined ? null : <IconTile>{icon}</IconTile>}
        <span className="flex min-w-0 grow flex-col gap-0.5">
          <Text as="span" size="sm" weight="medium">
            {title}
          </Text>
          {description === undefined ? null : (
            <Text as="span" size="xs" tone="subtle">
              {description}
            </Text>
          )}
        </span>
        {aside === undefined ? null : <span className="shrink-0">{aside}</span>}
        <Icon
          icon={ArrowDown01Icon}
          size="sm"
          className="shrink-0 text-subtle-foreground transition-transform duration-fast ease-out group-data-[state=open]:rotate-180"
        />
      </RadixCollapsible.Trigger>
      <RadixCollapsible.Content
        role="group"
        aria-labelledby={triggerId}
        className="border-t border-border-subtle px-5 pb-5 pt-4"
      >
        {children}
      </RadixCollapsible.Content>
    </RadixCollapsible.Root>
  );
}
