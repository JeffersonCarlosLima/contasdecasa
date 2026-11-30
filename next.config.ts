import type { NextConfig } from "next";
import path from "node:path";

const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname),
  reactStrictMode: true,
  // Envio de nota fiscal (até 10 MB) por Server Action.
  experimental: { serverActions: { bodySizeLimit: "12mb" } },
};

export default config;

