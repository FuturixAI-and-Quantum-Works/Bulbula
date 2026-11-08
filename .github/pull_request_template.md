## What this changes

<!-- One or two sentences: what changed and why. Link the issue it fixes, if any. -->

## How you tested it

<!-- Tests you added or ran, and any call you placed to check it by hand. -->

## Checklist

- [ ] `pnpm check` passes.
- [ ] `pnpm test` passes.
- [ ] Interface code uses only `packages/ui` primitives and design tokens ([AGENTS.md](../AGENTS.md)).
- [ ] A schema change comes with a generated migration in `packages/db/migrations`.
- [ ] A new provider has both its catalogue entry and its adapter, and the README's provider
      table is regenerated with `pnpm docs:providers`.
- [ ] No secret, API key or real phone number appears in code, tests or logs.
