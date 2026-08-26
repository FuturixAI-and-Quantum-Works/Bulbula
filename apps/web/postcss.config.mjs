/**
 * Tailwind 4 runs entirely as a PostCSS plugin. There is no tailwind.config.js:
 * the theme lives in CSS via `@theme`, and content paths come from `@source`
 * directives in `globals.css`.
 */
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
