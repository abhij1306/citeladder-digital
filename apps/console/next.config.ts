import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@citeladder/ui"],
  poweredByHeader: false,
  reactStrictMode: true,
};

export default config;
