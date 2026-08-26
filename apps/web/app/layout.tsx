import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { font, fontSize, lineHeight } from "@voxai/tokens/type.stylex";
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

const styles = stylex.create({
  html: {
    colorScheme: "light dark",
    backgroundColor: color.bg,
  },
  body: {
    backgroundColor: color.bg,
    color: color.text,
    fontFamily: font.sans,
    fontSize: fontSize.md,
    lineHeight: lineHeight.normal,
    minHeight: "100dvh",
  },
});

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" {...stylex.props(styles.html)}>
      <body className={`${sans.variable} ${mono.variable}`} {...stylex.props(styles.body)}>
        {children}
      </body>
    </html>
  );
}
