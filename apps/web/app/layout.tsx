import type { Metadata, Viewport } from "next";
import { Figtree, Fraunces, Geist_Mono, Noto_Sans_Devanagari } from "next/font/google";
import { THEME_CANVAS, THEME_INIT_SCRIPT } from "../lib/theme";
import "./globals.css";

// The variable names are the ones `theme.css` reads (`--font-figtree`), which is what
// lets its `--font-sans`, `--font-display` and `--font-mono` tokens resolve. Naming
// them `--font-sans` here instead made the `font-mono` utility fall back to the sans
// face without any error.
const sans = Figtree({
  subsets: ["latin"],
  variable: "--font-figtree",
  display: "swap",
});

// The display serif carries two axes the theme sets by name: optical size 9 and SOFT
// 100 (`--font-display--font-variation-settings`). A variation setting for an axis the
// loaded file lacks is ignored without a warning, so the axes are loaded here.
const display = Fraunces({
  subsets: ["latin"],
  axes: ["opsz", "SOFT"],
  variable: "--font-fraunces",
  display: "swap",
});

// Neither Figtree nor Fraunces has Devanagari, so Hindi and Marathi text fell back to
// whatever the device had, and rendered as empty boxes where it had none. Listed after
// each in the theme's font stacks, so Latin text keeps its own face and only Devanagari
// uses this one. No `weight`: the variable file covers 400 to 700, which is what lets
// it match Figtree's 425 and 525.
const devanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  variable: "--font-devanagari",
  display: "swap",
});

const mono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Bulbula",
    template: "%s · Bulbula",
  },
  description: "Build, deploy, and monitor voice AI agents that make real phone calls.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The theme color follows the system scheme so the mobile browser chrome
  // matches the app canvas instead of flashing white above a dark page. When the
  // user picks a theme explicitly, the init script overrides both values.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_CANVAS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_CANVAS.dark },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The font classes are the entire job here. They declare the four font variables
    // the theme's `--font-sans`, `--font-display` and `--font-mono` read; losing them
    // makes `font-family: var(--font-sans)` invalid and drops the whole page to the
    // browser's default serif. That was a real bug once, and it was invisible
    // until someone looked at a screenshot.
    //
    // Everything else that used to be declared inline here — background,
    // foreground, font size, line height — is in `theme.css`'s base layer, so
    // the layout carries no design values at all.
    //
    // `suppressHydrationWarning` because the init script adds the `dark` class to
    // this element before React hydrates, so the server's `className` never matches.
    <html
      lang="en"
      className={`${sans.variable} ${display.variable} ${devanagari.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* A plain synchronous script in `<head>`: it has to run before first
            paint, which is the only time a dark user does not see a flash of the
            light theme. `next/script` with `beforeInteractive` was tried and made
            React log "Cannot render a sync or defer script outside the main
            document". The content is a constant from `lib/theme.ts`, never user
            input. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      {/* `min-h-dvh` rather than `min-h-screen`: on mobile Safari `100vh`
          includes the browser chrome, so a full-height page is always slightly
          taller than the viewport and scrolls a few pixels for no reason. */}
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
