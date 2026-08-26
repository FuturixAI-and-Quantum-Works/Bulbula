import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source, not build output, so Next has
  // to compile them. This is also what makes StyleX see the token and
  // component definitions inside them.
  transpilePackages: ["@voxai/tokens", "@voxai/ui"],

  // Render terminates TLS and forwards the real client address; without this
  // the app sees the proxy's address on every request.
  poweredByHeader: false,

  typedRoutes: true,

  // Next writes its own AGENTS.md and CLAUDE.md into this directory on dev
  // start. The repo already has both at the root, and a second pair scoped to
  // the app would compete with them for authority over the same conventions.
  agentRules: false,

  experimental: {
    // StyleX's Babel pass runs on every file, so keeping the tree-shaking
    // information around lets the PostCSS plugin drop unused atomic rules.
    optimizePackageImports: ["@voxai/ui"],
  },
};

export default nextConfig;
