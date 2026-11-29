const trustedWorkflowPath = ".github/workflows/ci.yml";
// Both events make `scripts/ci-affected.mjs` select the complete `pnpm verify` gate. A pull request
// run may validate only the affected applications, so it never proves the release gate.
const fullGateEvents = new Set(["push", "workflow_dispatch"]);

function field(value, key) {
  if (typeof value !== "object" || value === null) return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

function createdAt(run) {
  const timestamp = Date.parse(String(field(run, "created_at")));
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

// Decides whether CI already proved the complete gate for exactly this commit. Anything short of a
// positive, completed success on the newest matching run means the release must validate itself.
export function evaluateCiRuns({ runs, sha }) {
  if (!/^[0-9a-f]{40}$/u.test(sha))
    return { reason: "The release commit SHA is not a full commit SHA.", trusted: false };
  if (!Array.isArray(runs)) return { reason: "GitHub returned no workflow run list.", trusted: false };

  const candidates = runs
    .filter(
      (run) =>
        field(run, "head_sha") === sha &&
        field(run, "path") === trustedWorkflowPath &&
        fullGateEvents.has(field(run, "event")),
    )
    .sort((left, right) => createdAt(right) - createdAt(left));
  const latest = candidates[0];
  if (latest === undefined) return { reason: `No full CI run exists for ${sha}.`, trusted: false };

  const status = String(field(latest, "status"));
  const conclusion = String(field(latest, "conclusion"));
  if (status !== "completed" || conclusion !== "success") {
    return { reason: `The newest full CI run for ${sha} is ${status}/${conclusion}.`, trusted: false };
  }
  return { reason: `CI run ${String(field(latest, "id"))} succeeded for ${sha}.`, trusted: true };
}

export async function readCiRuns({ fetch: fetchRuns = globalThis.fetch, repository, sha, token }) {
  if (!/^[\w.-]+\/[\w.-]+$/u.test(repository)) throw new Error("The GitHub repository is not configured.");
  if (!token) throw new Error("A GitHub token is required to read CI results.");

  const url = new URL(`https://api.github.com/repos/${repository}/actions/workflows/ci.yml/runs`);
  url.searchParams.set("head_sha", sha);
  url.searchParams.set("per_page", "100");
  const response = await fetchRuns(url, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GitHub responded with HTTP ${response.status} while reading CI results.`);
  return field(await response.json(), "workflow_runs");
}

// Never throws: an unreadable CI result is treated exactly like a missing one, so the caller falls
// back to running the complete gate instead of skipping it or failing the release early.
export async function resolveCiTrust({ fetch: fetchRuns, repository, sha, token }) {
  try {
    return evaluateCiRuns({ runs: await readCiRuns({ fetch: fetchRuns, repository, sha, token }), sha });
  } catch (error) {
    return { reason: error instanceof Error ? error.message : String(error), trusted: false };
  }
}
