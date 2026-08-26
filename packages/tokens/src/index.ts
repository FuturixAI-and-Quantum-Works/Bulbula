/**
 * Package entry point.
 *
 * Note what is *not* here: the StyleX variable groups. A `.stylex.ts` file may
 * only contain `defineVars`/`defineConsts` exports, and re-exporting those vars
 * through a barrel file breaks the compiler's ability to resolve which file
 * defined them. So token groups are imported directly from their own module:
 *
 * ```ts
 * import { color } from "@voxai/tokens/color.stylex";
 * import { space, radius } from "@voxai/tokens/space.stylex";
 * ```
 *
 * This entry point carries only the plain-TypeScript parts of the design
 * system: breakpoints, media queries, and shared types.
 */

export { breakpoint, media, type Breakpoint } from "./breakpoint";
