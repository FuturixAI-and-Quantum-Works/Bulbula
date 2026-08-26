import { eslintCompatPlugin } from "@oxlint/plugins";

import { noArbitraryClassValuesRule } from "./rules/no-arbitrary-class-values.ts";
import { noInlineStyleValuesRule } from "./rules/no-inline-style-values.ts";

/**
 * Enforces that every color, spacing, radius, and duration comes from a theme
 * token.
 *
 * Tailwind is convenient precisely because it makes any value easy to write,
 * which is the same reason a Tailwind codebase drifts: `p-[13px]` and
 * `bg-[#0d9488]` are one keystroke away, and nothing objects. These two rules are
 * what replaces the guarantee StyleX gave structurally, so the token layer holds
 * without a human policing it in review.
 *
 * Both run at "error", so an off-scale value fails the build rather than landing
 * as a comment somebody scrolls past.
 */
const designTokensPlugin = eslintCompatPlugin({
  meta: { name: "design-tokens" },
  rules: {
    "no-arbitrary-class-values": noArbitraryClassValuesRule,
    "no-inline-style-values": noInlineStyleValuesRule,
  },
});

export default designTokensPlugin;
