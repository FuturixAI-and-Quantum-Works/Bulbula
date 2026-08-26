import { defineRule } from "@oxlint/plugins";

import { classifyValue, isStructural } from "../shared/patterns.ts";

/**
 * Rejects a design value written into a React `style` prop.
 *
 * `style` is the other way around the theme, and the more tempting one: it takes
 * plain CSS, so `style={{ padding: 13, color: "#0d9488" }}` looks like ordinary
 * code rather than a bypass.
 *
 * `style` is still allowed for the cases Tailwind genuinely cannot express: a
 * value computed at runtime from data, such as a progress bar's width or a
 * waveform bar's height. Those are almost always percentages, unitless numbers,
 * or `var(--token)` references, all of which pass. What fails is a literal color,
 * length, or duration, which is a design decision that belongs in `@theme`.
 */
export const noInlineStyleValuesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow hardcoded colors, lengths, and durations in a `style` prop; use a theme token or a CSS variable.",
    },
    messages: {
      styleColor:
        "`{{value}}` hardcodes a color in a `style` prop. Use a Tailwind class, or `var(--color-…)` when the value is computed.",
      styleLength:
        "`{{value}}` hardcodes a length in a `style` prop. Use a Tailwind class, or `var(--spacing-…)` when the value is computed.",
      styleTime:
        "`{{value}}` hardcodes a duration in a `style` prop. Use a Tailwind class, or `var(--duration-…)` when the value is computed.",
      styleNumericLength:
        "A bare number in a `style` prop becomes pixels, which bypasses the spacing scale. Use a Tailwind class instead.",
    },
  },
  createOnce(context) {
    /**
     * Properties whose numeric value React turns into pixels. A bare `13` here
     * is `13px`, which is exactly the off-scale value the rule exists to catch.
     *
     * Deliberately not every property: `opacity`, `zIndex`, `flexGrow`, and
     * `lineHeight` take unitless numbers legitimately.
     */
    const PIXEL_PROPERTIES = new Set([
      "width",
      "height",
      "minWidth",
      "minHeight",
      "maxWidth",
      "maxHeight",
      "padding",
      "paddingTop",
      "paddingRight",
      "paddingBottom",
      "paddingLeft",
      "paddingBlock",
      "paddingInline",
      "margin",
      "marginTop",
      "marginRight",
      "marginBottom",
      "marginLeft",
      "marginBlock",
      "marginInline",
      "top",
      "right",
      "bottom",
      "left",
      "inset",
      "gap",
      "rowGap",
      "columnGap",
      "borderRadius",
      "borderWidth",
      "fontSize",
      "letterSpacing",
      "translate",
    ]);

    return {
      /**
       * Only `style` props are inspected, rather than every object literal. A
       * plain object with a `color` key is usually data, and flagging it would
       * make the rule noisy enough to get switched off.
       */
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "style") return;

        const value = node.value;
        if (value === null || value.type !== "JSXExpressionContainer") return;

        const expression = value.expression;
        if (expression.type !== "ObjectExpression") return;

        for (const property of expression.properties) {
          if (property.type !== "Property") continue;

          const keyName =
            property.key.type === "Identifier"
              ? property.key.name
              : property.key.type === "Literal" && typeof property.key.value === "string"
                ? property.key.value
                : null;

          if (keyName === null) continue;

          const propertyValue = property.value;
          if (propertyValue.type !== "Literal") continue;

          if (typeof propertyValue.value === "number") {
            if (PIXEL_PROPERTIES.has(keyName)) {
              context.report({ node: property, messageId: "styleNumericLength" });
            }
            continue;
          }

          if (typeof propertyValue.value !== "string") continue;

          const text = propertyValue.value;
          if (isStructural(text)) continue;

          const kind = classifyValue(text);
          if (kind === null) continue;

          const messageId =
            kind === "color" ? "styleColor" : kind === "length" ? "styleLength" : "styleTime";

          context.report({ node: property, messageId, data: { value: text } });
        }
      },
    };
  },
});
