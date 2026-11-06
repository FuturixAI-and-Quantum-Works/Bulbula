import { cn } from "./cn";
import { Text } from "./Text";

/**
 * One thing that can be switched on, as a row: an icon tile, a name and what it does,
 * and the control on the right. Used for the tools, apps and knowledge bases an agent
 * can be given, where a plain checkbox list hid what each one was.
 *
 * A row that is on takes the selected surface and a stronger border, so a long list
 * reads at a glance as "these three of those five" without reading a single switch.
 * The row is not itself the control: the switch in `trailing` is, which keeps one
 * focus stop per option and lets `children` hold further controls, such as the tools
 * inside an app.
 */

export type OptionRowProps = {
  as?: "div" | "li";
  /** The option is on. */
  selected?: boolean;
  /** An icon, shown in a small tile at the start of the row. */
  icon?: React.ReactNode;
  title: React.ReactNode;
  /** What it does, under the title. */
  description?: React.ReactNode;
  /** The control, at the end of the row. */
  trailing?: React.ReactNode;
  /** Anything that belongs under the text, such as a set of switches. */
  children?: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function OptionRow({
  as: Element = "div",
  selected = false,
  icon,
  title,
  description,
  trailing,
  children,
  className,
}: OptionRowProps) {
  return (
    <Element
      className={cn(
        "flex min-w-0 items-center gap-4 rounded-lg border px-4 py-3",
        selected ? "border-border-strong bg-surface-selected" : "border-border-default bg-surface",
        className,
      )}
    >
      {icon === undefined ? null : (
        <span
          aria-hidden="true"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border-default bg-background-sunken text-muted-foreground"
        >
          {icon}
        </span>
      )}
      <div className="flex min-w-0 grow flex-col gap-1">
        <Text as="span" size="sm" weight="semibold">
          {title}
        </Text>
        {description === undefined ? null : (
          <Text as="span" size="xs" tone="subtle">
            {description}
          </Text>
        )}
        {children === undefined ? null : (
          <div className="mt-1 flex flex-wrap gap-2">{children}</div>
        )}
      </div>
      {trailing === undefined ? null : <div className="shrink-0">{trailing}</div>}
    </Element>
  );
}
