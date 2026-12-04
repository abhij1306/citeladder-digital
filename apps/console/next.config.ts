import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@citeladder/ui", "@citeladder/core", "@citeladder/db"],
  serverExternalPackages: ["bullmq"],
  poweredByHeader: false,
  reactStrictMode: true,
};

export default config;
