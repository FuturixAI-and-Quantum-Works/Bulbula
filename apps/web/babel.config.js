const path = require("node:path");

const monorepoRoot = path.join(__dirname, "..", "..");

/**
 * StyleX compiles at build time, which needs a Babel pass. The PostCSS plugin
 * reads this same config to know which files to scan for style definitions, so
 * the two stay in sync by importing rather than by duplicated globs.
 *
 * `rootDir` points at the monorepo root, not the app: token definitions live in
 * `packages/tokens`, and the compiler needs a base path containing both the app
 * and its workspace dependencies to generate stable variable names across them.
 */
module.exports = {
  presets: ["next/babel"],
  plugins: [
    [
      "@stylexjs/babel-plugin",
      {
        dev: process.env.NODE_ENV === "development",
        // Styles are extracted into a real stylesheet by the PostCSS plugin.
        // Injecting them at runtime would mean a flash of unstyled content on
        // first paint.
        runtimeInjection: false,
        treeshakeCompensation: true,
        enableInlinedConditionalMerge: true,
        unstable_moduleResolution: {
          type: "commonJS",
          rootDir: monorepoRoot,
        },
      },
    ],
  ],
};
