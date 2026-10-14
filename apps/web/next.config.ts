import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The UI package ships TypeScript source, not build output, so Next has to
  // compile it. Tailwind's scanner finds its classes separately, through the
  // `@source` directives in `globals.css`.
  transpilePackages: ["@voxai/ui"],

  // Render terminates TLS and forwards the real client address; without this
  // the app sees the proxy's address on every request.
  poweredByHeader: false,

  typedRoutes: true,

  // Reached through `@voxai/providers` in server actions, and Next bundles them
  // otherwise. They are Node SDKs built on gRPC and dynamic requires, which run as
  // published only when Node loads them itself.
  serverExternalPackages: [
    "@google-cloud/speech",
    "@google-cloud/text-to-speech",
    "microsoft-cognitiveservices-speech-sdk",
  ],

  // Providers became Connections and left Settings for the top level of the nav.
  // Permanent, so bookmarks, the docs written against the old path, and the
  // `next` parameter of a sign-in redirect all keep working.
  async redirects() {
    return [{ source: "/settings/providers", destination: "/connections", permanent: true }];
  },

  // Next writes its own AGENTS.md and CLAUDE.md into this directory on dev
  // start. The repo already has both at the root, and a second pair scoped to
  // the app would compete with them for authority over the same conventions.
  agentRules: false,

  experimental: {
    // Both packages are barrel exports over hundreds of modules. Without this,
    // importing one primitive or one icon pulls the whole barrel into the
    // bundle.
    optimizePackageImports: ["@voxai/ui", "@hugeicons/core-free-icons"],
  },
};

export default nextConfig;
