import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page is static, so the opt-in caching and partial prerendering modes are left off.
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
