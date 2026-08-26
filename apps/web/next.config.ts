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

  experimental: {
    // StyleX's Babel pass runs on every file, so keeping the tree-shaking
    // information around lets the PostCSS plugin drop unused atomic rules.
    optimizePackageImports: ["@voxai/ui"],
  },
};

export default nextConfig;
