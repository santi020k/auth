import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

import { resolveCiTrust } from "./lib/ci-status.mjs";

// Reports whether the CI workflow already ran the complete gate successfully for the checked-out
// commit. The release workflow skips its own `pnpm verify` only when this prints `trusted=true`.
const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const { reason, trusted } = await resolveCiTrust({
  repository: process.env.GITHUB_REPOSITORY ?? "",
  sha,
  token: process.env.GITHUB_TOKEN ?? "",
});

process.stdout.write(`${trusted ? "Reusing CI validation" : "Running the complete gate"}: ${reason}\n`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `trusted=${trusted}\n`);
