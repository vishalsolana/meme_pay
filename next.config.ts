import type { NextConfig } from "next";
import { execSync } from "node:child_process";

/** Commit this build was made from, shown by /api/health so you can check what is live. */
function buildCommit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "unknown";
  }
}

const nextConfig: NextConfig = {
  // Self-contained server bundle: built on GitHub Actions, copied to the droplet.
  output: "standalone",
  serverExternalPackages: ["pg"],
  env: { BUILD_COMMIT: buildCommit(), BUILD_TIME: new Date().toISOString() },
};

export default nextConfig;
