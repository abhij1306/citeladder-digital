import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@citeladder/ui", "@citeladder/core", "@citeladder/db"],
  poweredByHeader: false,
  reactStrictMode: true,
};

export default config;
