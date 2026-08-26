import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const sans = Geist({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const mono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "VoxAI",
    template: "%s · VoxAI",
  },
  description: "Build, deploy, and monitor voice AI agents that make real phone calls.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The theme color follows the system scheme so the mobile browser chrome
  // matches the app canvas instead of flashing white above a dark page.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f8f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0d0f" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The two font classes are the entire job here. They declare `--font-sans`
    // and `--font-mono`, which the theme's base layer reads; losing them makes
    // `font-family: var(--font-sans)` invalid and drops the whole page to the
    // browser's default serif. That was a real bug once, and it was invisible
    // until someone looked at a screenshot.
    //
    // Everything else that used to be declared inline here — background,
    // foreground, font size, line height — is in `theme.css`'s base layer, so
    // the layout carries no design values at all.
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      {/* `min-h-dvh` rather than `min-h-screen`: on mobile Safari `100vh`
          includes the browser chrome, so a full-height page is always slightly
          taller than the viewport and scrolls a few pixels for no reason. */}
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
