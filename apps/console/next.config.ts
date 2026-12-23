import { existsSync } from "node:fs";
import type { NextConfig } from "next";

const ROOT_ENV = "../../.env";
if (process.env.NODE_ENV === "development" && existsSync(ROOT_ENV)) process.loadEnvFile(ROOT_ENV);

const config: NextConfig = {
  transpilePackages: ["@citeladder/ui", "@citeladder/core", "@citeladder/db"],
  serverExternalPackages: ["bullmq", "@react-pdf/renderer"],
  poweredByHeader: false,
  reactStrictMode: true,
};

export default config;
