import { SERVICE_VERSION } from "./web/assets.js";

// Which build is running (007 R1.7). CI bakes the commit into the image (Dockerfile
// build args); a local build shows "dev".
export const BUILD = {
  version: SERVICE_VERSION,
  commit: process.env.RADAR_COMMIT || "dev",
  builtAt: process.env.RADAR_BUILT_AT || undefined,
};

/** First 7 characters of a commit SHA, as git shows it; "dev" stays as it is. */
export const shortCommit = (commit: string) => (/^[0-9a-f]{40}$/.test(commit) ? commit.slice(0, 7) : commit);
