import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    authInterrupts: true,
    agentUpgrade: "security",
  },
  outputFileTracingIncludes: {
    "/api/library-figures/[slug]/[filename]": [
      "./src/lib/problem-library/assets/**/*",
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
