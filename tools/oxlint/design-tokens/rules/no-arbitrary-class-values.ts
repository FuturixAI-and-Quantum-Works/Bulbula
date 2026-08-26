import { defineRule } from "@oxlint/plugins";

import { findTokenViolations } from "../shared/patterns.ts";

/*
 * `anti-slop/no-runtime-typeof` is switched off for this directory in
 * `.oxlintrc.json`. A lint rule walks an AST, where a `Literal` node's `value` is
 * genuinely `string | number | boolean | null | RegExp` and `typeof` is the
 * correct discriminator. There is no earlier I/O boundary to parse at: the parser
 * *is* the boundary, and it hands back that union by design.
 */

/**
 * Rejects Tailwind arbitrary values that carry a design decision.
 *
 * `p-[13px]`, `bg-[#0d9488]`, and `duration-[420ms]` each bypass the theme
 * scale, and a codebase that allows them accumulates fourteen slightly different
 * greys and a spacing rhythm nobody can name. Tailwind's own scale steps are
 * fine, because every one maps to a `@theme` token.
 *
 * Structural arbitrary values stay allowed: `w-[var(--sidebar)]` reads a token,
 * `grid-cols-[repeat(auto-fit,minmax(0,1fr))]` is layout mechanics, and
 * `[&_svg]:size-4` is a selector rather than a value. See `shared/patterns.ts`.
 */
export const noArbitraryClassValuesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow Tailwind arbitrary values for colors, lengths, and durations; use a theme token.",
    },
    messages: {
      arbitraryColor:
        "`{{value}}` hardcodes a color. Use a semantic theme color such as `bg-accent` or `text-muted-foreground`, or add the token to `@theme` if none fits.",
      arbitraryLength:
        "`{{value}}` hardcodes a length. Use a scale step such as `p-4` or `rounded-lg`, or add the token to `@theme` if none fits.",
      arbitraryTime:
        "`{{value}}` hardcodes a duration. Use a scale step such as `duration-fast`, or add the token to `@theme` if none fits.",
      arbitraryUnknown: "`{{value}}` hardcodes a design value. Reference a `@theme` token instead.",
    },
  },
  createOnce(context) {
    /** Reports every violation found in one class string. */
    function check(node: Parameters<typeof context.report>[0]["node"], text: string): void {
      for (const violation of findTokenViolations(text)) {
        const messageId =
          violation.kind === "color"
            ? "arbitraryColor"
            : violation.kind === "length"
              ? "arbitraryLength"
              : violation.kind === "time"
                ? "arbitraryTime"
                : "arbitraryUnknown";

        context.report({ node, messageId, data: { value: violation.value } });
      }
    }

    return {
      /**
       * Every string literal is checked rather than only the ones inside a
       * `className`. Class strings reach the DOM through `cn()`, a `cva()`
       * variant map, a constant, or a prop, and tracking which of those a given
       * literal will end up in is not something a lint rule can do reliably.
       *
       * The arbitrary-value syntax is distinctive enough that scanning every
       * string produces no realistic false positives.
       */
      Literal(node) {
        if (typeof node.value === "string") {
          check(node, node.value);
        }
      },

      TemplateLiteral(node) {
        for (const quasi of node.quasis) {
          check(node, quasi.value.raw);
        }
      },
    };
  },
});
