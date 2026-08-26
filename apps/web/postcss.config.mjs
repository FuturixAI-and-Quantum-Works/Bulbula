import babelConfig from "./babel.config.js";

/**
 * StyleX extracts every style it finds into one stylesheet at the `@stylex;`
 * at-rule in `globals.css`.
 *
 * `include` must cover the workspace token and UI packages as well as the app's
 * own files. StyleX only emits CSS for definitions it actually sees, so a
 * missing glob here shows up as components rendering with no styles at all
 * rather than as a build error.
 */
const config = {
  plugins: {
    "@stylexjs/postcss-plugin": {
      include: [
        "app/**/*.{ts,tsx}",
        "components/**/*.{ts,tsx}",
        "lib/**/*.{ts,tsx}",
        "../../packages/tokens/src/**/*.ts",
        "../../packages/ui/src/**/*.{ts,tsx}",
      ],
      useCSSLayers: true,
      babelConfig,
    },
  },
};

export default config;
