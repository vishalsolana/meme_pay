import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle: built on GitHub Actions, copied to the droplet.
  output: "standalone",
  serverExternalPackages: ["pg"],
};

export default nextConfig;
