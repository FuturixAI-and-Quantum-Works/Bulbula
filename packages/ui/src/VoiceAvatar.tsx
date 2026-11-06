import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A small saffron sphere that stands for one voice in a list, so a column of voices has a
 * face for each name.
 *
 * It is `VoiceOrb` reduced to the part that survives at forty pixels: the lit body, one
 * periwinkle glow and the highlight, with no rings and no motion. What `seed` changes is
 * where the light falls. The body and the glow are each turned by a step picked from the
 * seed, so the same voice always draws the same sphere and two neighbours rarely match.
 * A rotated square still covers its own inscribed circle, so the clip never shows an edge.
 *
 * Decorative: the name beside it is the accessible name.
 */

const avatar = cva(
  "relative inline-flex shrink-0 isolate overflow-hidden rounded-pill shadow-orb-volume",
  {
    variants: {
      size: {
        sm: "size-8",
        md: "size-10",
        lg: "size-12",
      },
    },
    defaultVariants: { size: "md" },
  },
);

export type VoiceAvatarSize = NonNullable<VariantProps<typeof avatar>["size"]>;

/** Written out in full: the scanner reads source text, so a computed class emits nothing. */
const BODY_TURNS = [
  "rotate-0",
  "rotate-45",
  "rotate-90",
  "rotate-135",
  "rotate-180",
  "-rotate-135",
  "-rotate-90",
  "-rotate-45",
] as const;

const GLOW_TURNS = ["rotate-0", "rotate-90", "rotate-180", "-rotate-90"] as const;

/** A stable, well-spread number for a string. The same name always lands on the same sphere. */
function hashOf(seed: string): number {
  let hash = 5381;
  for (const character of seed) {
    hash = (hash * 33 + (character.codePointAt(0) ?? 0)) % 2147483647;
  }
  return hash;
}

export type VoiceAvatarProps = VariantProps<typeof avatar> & {
  /** What the sphere is drawn from, usually the voice's id. */
  seed: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function VoiceAvatar({ seed, size, className }: VoiceAvatarProps) {
  const hash = hashOf(seed);
  const bodyTurn = BODY_TURNS[hash % BODY_TURNS.length] ?? "rotate-0";
  const glowTurn =
    GLOW_TURNS[Math.floor(hash / BODY_TURNS.length) % GLOW_TURNS.length] ?? "rotate-0";

  return (
    <span aria-hidden="true" className={cn(avatar({ size }), className)}>
      <span className={cn("absolute inset-0 bg-orb-body", bodyTurn)} />
      <span
        className={cn(
          "absolute -inset-1/4 rounded-pill bg-orb-swirl-periwinkle mix-blend-screen opacity-60",
          glowTurn,
        )}
      />
      <span className="absolute inset-x-[24%] top-[8%] bottom-[58%] rounded-pill bg-orb-shine opacity-45" />
    </span>
  );
}
