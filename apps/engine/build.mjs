/**
 * Builds the engine into a single runnable file.
 *
 * ## Why this is esbuild rather than `tsc`
 *
 * `start` runs `dist/index.js` under plain Node, with no loader. But the workspace
 * packages this service depends on — `@voxai/core`, `@voxai/db`, `@voxai/providers` —
 * publish raw TypeScript (`"exports": "./src/index.ts"`) whose relative imports carry
 * no file extension. Node's ESM resolver requires extensions, so `tsc` alone produces
 * a `dist` that typechecks perfectly and dies on its first import with
 * `ERR_MODULE_NOT_FOUND` pointing at `packages/core/src/result`.
 *
 * Three ways out, and this is the least bad:
 *
 * 1. Make every package emit its own `dist` and re-point its `exports`. Correct, and
 *    a change to four packages that the web app also consumes — out of scope for a
 *    service that has to ship.
 * 2. Ship a loader in production (`node --import tsx dist/index.js`). Puts a
 *    dev-time transpiler on the critical path of every live call, and compiles on
 *    startup while Render's health check is already waiting.
 * 3. Bundle the workspace sources in, leave the npm dependencies external. What this
 *    does. The workspace packages are ours and versioned with this service, so
 *    inlining them changes nothing at runtime.
 *
 * `tsc --noEmit` still runs as `typecheck`, so types are enforced by the compiler and
 * this file only does the module plumbing. esbuild erases types without checking them,
 * which is exactly the division wanted: neither step is trusted to do the other's job.
 */
import { build } from "esbuild";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const manifest = require("./package.json");

/**
 * Real npm packages stay external; workspace packages get bundled.
 *
 * Derived from the manifest rather than hand-listed, so adding a dependency does not
 * silently start inlining it. `pg` is the one that matters: it loads native bindings
 * and optional drivers by runtime string, which a bundler cannot follow, and bundling
 * it yields a build that only fails when the first query runs.
 */
const external = Object.keys(manifest.dependencies).filter(
  (name) => !name.startsWith("@voxai/"),
);

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  format: "esm",
  // Matches the `engines.node` floor in the root manifest and Render's runtime.
  target: "node22",
  external,
  sourcemap: true,
  // Not minified deliberately. This runs on a server where nothing downloads it, and
  // a readable stack trace from a live call is worth more than a smaller file.
  minify: false,
  logLevel: "warning",
});
