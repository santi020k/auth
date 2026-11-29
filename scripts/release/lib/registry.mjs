import { execFileSync, spawnSync } from "node:child_process";

export function planPublish({ localIntegrity, registryVersionExists, registryIntegrity }) {
  if (!registryVersionExists) return "publish";
  if (registryIntegrity && registryIntegrity === localIntegrity) return "skip-matches";
  return "error-mismatch";
}

export function planInitialPublication({ allowInitialPublish, packageExists }) {
  if (packageExists) return "existing";
  return allowInitialPublish ? "bootstrap" : "reject";
}

export function bootstrapContextIssue({ allowInitialPublish, dryRun, eventName, githubActions, ref }) {
  if (!allowInitialPublish || dryRun) return null;
  if (githubActions === "true" && eventName === "workflow_dispatch" && ref === "refs/heads/main") return null;
  return "Initial publication is allowed only by an explicit GitHub Actions workflow_dispatch on main.";
}

export function captureBootstrapCredential(environment) {
  const bootstrapToken = environment.NPM_BOOTSTRAP_TOKEN;
  delete environment.NPM_BOOTSTRAP_TOKEN;
  delete environment.NODE_AUTH_TOKEN;
  return bootstrapToken;
}

export function publicationEnvironment({ bootstrapToken, environment, initialPublication }) {
  const sanitized = { ...environment };
  delete sanitized.NPM_BOOTSTRAP_TOKEN;
  delete sanitized.NODE_AUTH_TOKEN;

  if (initialPublication === "bootstrap") {
    if (!bootstrapToken) throw new Error("The npm bootstrap credential is required for initial publication.");
    delete sanitized.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
    delete sanitized.ACTIONS_ID_TOKEN_REQUEST_URL;
    sanitized.NODE_AUTH_TOKEN = bootstrapToken;
  }

  return sanitized;
}

export function planTag({ tagExists, remoteCommit, releaseCommit }) {
  if (!tagExists) return "create";
  if (remoteCommit === releaseCommit) return "already-correct";
  return "conflict";
}

export function npmView(spec, field) {
  const result = spawnSync("npm", ["view", spec, field, "--prefer-online"], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const diagnostic = `${result.stdout}\n${result.stderr}`;
    if (/\bE404\b|404 Not Found/iu.test(diagnostic)) return null;
    throw new Error(`npm view failed for ${spec} (${field}); refusing to infer registry state.`);
  }
  const value = result.stdout.trim();
  return value === "" ? null : value;
}

const registryOrigin = "https://registry.npmjs.org";

// The version manifest endpoint is served uncached, while the package document that `npm view` reads is
// cached by the CDN and by the npm CLI for five minutes. Planning reads that document just before
// publishing, so asking `npm view` again reported the pre-publish state until that cache expired.
export function registryVersionUrl(name, version) {
  return `${registryOrigin}/${name.replaceAll("/", "%2F")}/${encodeURIComponent(version)}`;
}

function manifestField(manifest, key) {
  if (typeof manifest !== "object" || manifest === null) return undefined;
  return Object.getOwnPropertyDescriptor(manifest, key)?.value;
}

// Reads one published version without credentials: every package in the fixed group is public, so
// verification never needs, sends, or logs a token.
export async function readRegistryVersion({ name, version }, options = {}) {
  const { fetch: fetchManifest = globalThis.fetch, requestTimeoutMs = 10_000 } = options;
  const response = await fetchManifest(registryVersionUrl(name, version), {
    cache: "no-store",
    headers: { accept: "application/json", "cache-control": "no-cache" },
    redirect: "error",
    signal: AbortSignal.timeout(requestTimeoutMs),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`The npm registry responded with HTTP ${response.status} for ${name}@${version}.`);
  }

  const manifest = await response.json();
  const publishedVersion = manifestField(manifest, "version");
  const integrity = manifestField(manifestField(manifest, "dist"), "integrity");
  if (typeof publishedVersion !== "string" || typeof integrity !== "string") {
    throw new Error(`The npm registry returned an incomplete manifest for ${name}@${version}.`);
  }
  return { integrity, version: publishedVersion };
}

function sleepMilliseconds(delayMs) {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

function assertVerificationOptions({ initialDelayMs, maxDelayMs, timeoutMs }) {
  if (!Number.isInteger(initialDelayMs) || initialDelayMs < 1) {
    throw new Error("npm verification initial delay must be a positive integer.");
  }
  if (!Number.isInteger(maxDelayMs) || maxDelayMs < initialDelayMs) {
    throw new Error("npm verification maximum delay must be an integer no smaller than the initial delay.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 0) {
    throw new Error("npm verification timeout must be a non-negative integer.");
  }
}

async function readPublishedState(readVersion, entry) {
  try {
    const published = await readVersion({ name: entry.name, version: entry.version });
    if (published === null) return { error: null, state: "pending" };
    const matches = published.version === entry.version && published.integrity === entry.integrity;
    return { error: null, state: matches ? "verified" : "mismatch" };
  } catch (error) {
    return { error, state: "pending" };
  }
}

async function verifyPublishedVersion(entry, settings) {
  const { initialDelayMs, maxDelayMs, now, onRetry, readVersion, sleep, timeoutMs } = settings;
  const deadline = now() + timeoutMs;
  let delayMs = initialDelayMs;

  for (let attempt = 1; ; attempt += 1) {
    const { error, state } = await readPublishedState(readVersion, entry);
    // A different artifact under the released version can never become correct by waiting.
    if (state !== "pending") return { attempts: attempt, error: null, spec: entry.spec, status: state };

    const remainingMs = deadline - now();
    if (remainingMs <= 0) return { attempts: attempt, error, spec: entry.spec, status: "timeout" };

    const waitMs = Math.min(delayMs, remainingMs);
    onRetry({ attempt, delayMs: waitMs, spec: entry.spec });
    await sleep(waitMs);
    delayMs = Math.min(delayMs * 2, maxDelayMs);
  }
}

// Verifies every published version concurrently. Each entry polls with a short exponential backoff
// inside the same fifteen-minute window the previous serial wait allowed per package, and passes only
// when the registry serves the exact version and tarball integrity that this run packed.
export async function verifyPublishedVersions(entries, options = {}) {
  const settings = {
    initialDelayMs: 2000,
    maxDelayMs: 15_000,
    now: Date.now,
    onRetry: () => undefined,
    readVersion: readRegistryVersion,
    sleep: sleepMilliseconds,
    timeoutMs: 15 * 60 * 1000,
    ...options,
  };
  assertVerificationOptions(settings);
  return Promise.all(entries.map((entry) => verifyPublishedVersion(entry, settings)));
}

function describeVerificationFailure(result) {
  if (result.status === "mismatch") {
    return `${result.spec} is on npm with a different integrity than the package built from this commit.`;
  }
  const detail = result.error instanceof Error ? ` Last registry error: ${result.error.message}` : "";
  return `${result.spec} did not verify on npm after ${result.attempts} attempts.${detail}`;
}

// Publishes serially in dependency order, then verifies everything that was published in one
// concurrent pass. Versions published before a failure are still verified, so the registry state is
// known before the run stops and a rerun can skip them.
export async function publishThenVerify(plan, { publish, verify }) {
  const published = [];
  const issues = [];

  for (const entry of plan) {
    if (entry.decision !== "publish") continue;
    try {
      publish(entry);
      published.push(entry);
    } catch (error) {
      issues.push(error instanceof Error ? error.message : String(error));
      break;
    }
  }

  const results = await verify(published);
  issues.push(...results.filter((result) => result.status !== "verified").map(describeVerificationFailure));
  if (issues.length > 0) throw new Error(issues.join("\n"));
  return results;
}

export function parseRemoteTagOutput(output) {
  const refs = new Map(
    output
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [commit, ref] = line.split(/\s+/u);
        return [ref, commit];
      }),
  );
  const peeled = [...refs.entries()].find(([ref]) => ref?.endsWith("^{}"));
  const direct = [...refs.entries()].find(([ref]) => !ref?.endsWith("^{}"));
  return peeled?.[1] ?? direct?.[1] ?? null;
}

export function remoteTagCommit(tagName) {
  const ref = `refs/tags/${tagName}`;
  const lsRemote = spawnSync("git", ["ls-remote", "--exit-code", "--tags", "origin", ref, `${ref}^{}`], {
    encoding: "utf8",
  });
  if (lsRemote.error) throw lsRemote.error;
  if (lsRemote.status === 2) return { tagExists: false, remoteCommit: null };
  if (lsRemote.status !== 0) {
    throw new Error(`Unable to inspect remote tag ${tagName}; refusing to infer tag state.`);
  }

  const commit = parseRemoteTagOutput(lsRemote.stdout);
  if (commit === null) throw new Error(`Remote tag ${tagName} returned no commit.`);
  return { tagExists: true, remoteCommit: commit };
}

export function createAndPushTag(tagName, message) {
  execFileSync("git", ["tag", "-a", tagName, "-m", message]);
  execFileSync("git", ["push", "origin", `refs/tags/${tagName}`]);
}
