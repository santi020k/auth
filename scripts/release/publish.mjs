import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { assertTarballFiles, packPackage, readPackedManifest, unresolvedProtocolIssues } from "./lib/pack.mjs";
import { readWorkspacePackages, topologicalOrder } from "./lib/packages.mjs";
import {
  bootstrapContextIssue,
  captureBootstrapCredential,
  createAndPushTag,
  npmView,
  planInitialPublication,
  planPublish,
  planTag,
  publicationEnvironment,
  publishThenVerify,
  remoteTagCommit,
  verifyPublishedVersions,
} from "./lib/registry.mjs";
import { validateFixedGroupCoherence, validatePackageMetadata } from "./lib/validate.mjs";

const dryRun = process.argv.includes("--dry-run");
const allowInitialPublish = process.argv.includes("--bootstrap-missing");
function optionValue(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a directory.`);
  return resolve(value);
}

// The release workflow splits in two. Its verify job installs dependencies, runs the gate, and packs with
// `--pack-only <dir>`; only that job runs third-party code. Its publish job holds the npm OIDC and tag-push permissions,
// installs nothing, and publishes those exact tarballs with `--packed <dir>`.
const packOnlyDir = optionValue("--pack-only");
const packedDir = optionValue("--packed");
const PACKED_MANIFEST = "packed.json";
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const packagesRoot = join(repoRoot, "packages");
const bootstrapToken = captureBootstrapCredential(process.env);

function log(message) {
  process.stdout.write(`${message}\n`);
}

function packAll(order, destination) {
  mkdirSync(destination, { recursive: true });
  const issues = [];
  const entries = [];
  for (const pkg of order) {
    const packed = packPackage(join(packagesRoot, pkg.dir), destination);
    issues.push(
      ...assertTarballFiles(packed.files, pkg),
      ...unresolvedProtocolIssues(readPackedManifest(packed.tarballPath)),
    );
    entries.push({ file: basename(packed.tarballPath), name: pkg.manifest.name, version: pkg.manifest.version });
  }
  if (issues.length > 0) throw new Error(issues.join("\n"));
  writeFileSync(join(destination, PACKED_MANIFEST), `${JSON.stringify(entries, null, 2)}\n`);
  log(`Packed ${entries.length} package(s) into ${destination}.`);
}

function readPacked(directory) {
  const entries = JSON.parse(readFileSync(join(directory, PACKED_MANIFEST), "utf8"));
  return new Map(entries.map((entry) => [entry.name, entry]));
}

// Uses a tarball from the verify job. Its packed manifest must name this exact package and version.
function prepackedTarball(pkg, packed) {
  const entry = packed.get(pkg.manifest.name);
  if (!entry || entry.version !== pkg.manifest.version || basename(entry.file) !== entry.file) {
    throw new Error(`No packed tarball for ${pkg.manifest.name}@${pkg.manifest.version}.`);
  }
  const tarballPath = join(packedDir, entry.file);
  const manifest = readPackedManifest(tarballPath);
  if (manifest.name !== pkg.manifest.name || manifest.version !== pkg.manifest.version) {
    throw new Error(`${entry.file} does not contain ${pkg.manifest.name}@${pkg.manifest.version}.`);
  }
  const contents = readFileSync(tarballPath);
  return { integrity: `sha512-${createHash("sha512").update(contents).digest("base64")}`, tarballPath };
}

function loadReleasableOrder() {
  const changesetConfig = JSON.parse(readFileSync(join(repoRoot, ".changeset", "config.json"), "utf8"));
  const packages = readWorkspacePackages(packagesRoot);

  const metadataIssues = packages.flatMap((pkg) => validatePackageMetadata(pkg, { requirePublishable: true }));
  const coherenceIssues = validateFixedGroupCoherence(packages, changesetConfig);
  if (metadataIssues.length > 0 || coherenceIssues.length > 0) {
    throw new Error([...metadataIssues, ...coherenceIssues].join("\n"));
  }

  return topologicalOrder(packages);
}

function checkReleaseBranch(version) {
  if ((process.env.GITHUB_EVENT_NAME ?? "") !== "pull_request") return;

  const releaseBranch = process.env.RELEASE_BRANCH ?? "";
  const expectedBranch = `release/v${version}`;
  if (releaseBranch !== expectedBranch) {
    throw new Error(`Expected release branch ${expectedBranch}, received ${releaseBranch}.`);
  }
}

// Decide what a package needs without mutating anything: pack it, compare integrity against the
// registry, but never publish here. planPackage failures are collected across the whole dependency
// order before any package is published, so a problem found late does not leave earlier packages
// published with no way to bring the rest of the fixed group along.
function planPackage(pkg, packDir, packed) {
  const pkgDir = join(packagesRoot, pkg.dir);
  const spec = `${pkg.manifest.name}@${pkg.manifest.version}`;

  const initialPublication = planInitialPublication({
    allowInitialPublish,
    packageExists: npmView(pkg.manifest.name, "name") !== null,
  });
  if (initialPublication === "reject") {
    throw new Error(
      `${pkg.manifest.name} does not exist on npm yet. Its initial publication must be completed ` +
        "through the explicitly authorized GitHub Actions bootstrap mode before ordinary OIDC releases can continue.",
    );
  }

  const tarball = packed ? prepackedTarball(pkg, packed) : packPackage(pkgDir, packDir);
  const registryVersion = npmView(spec, "version");
  const registryIntegrity = registryVersion ? npmView(spec, "dist.integrity") : null;
  const decision = planPublish({
    localIntegrity: tarball.integrity,
    registryVersionExists: registryVersion !== null,
    registryIntegrity,
  });

  if (decision === "error-mismatch") {
    throw new Error(
      `${spec} exists on npm, but its integrity does not match the package built from this commit. ` +
        "Refusing to create source tags or a GitHub Release.",
    );
  }

  return {
    decision,
    initialPublication,
    integrity: tarball.integrity,
    name: pkg.manifest.name,
    spec,
    tarballPath: tarball.tarballPath,
    version: pkg.manifest.version,
  };
}

function buildPublishPlan(order, packDir) {
  const plan = [];
  const blockingIssues = [];
  const packed = packedDir ? readPacked(packedDir) : null;

  for (const pkg of order) {
    try {
      plan.push(planPackage(pkg, packDir, packed));
    } catch (error) {
      blockingIssues.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (blockingIssues.length > 0) {
    throw new Error(blockingIssues.join("\n"));
  }
  return plan;
}

function publishEntry(entry) {
  log(`Publishing ${entry.spec}`);
  // Publish the exact tarball whose integrity was checked during planning. Publishing
  // the directory would repack it and could make the registry artifact differ from
  // the bytes approved above.
  const publishResult = spawnSync("pnpm", ["publish", entry.tarballPath, "--access", "public", "--no-git-checks"], {
    cwd: repoRoot,
    env: publicationEnvironment({
      bootstrapToken,
      environment: process.env,
      initialPublication: entry.initialPublication,
    }),
    stdio: "inherit",
  });
  if (publishResult.status !== 0) {
    throw new Error(`pnpm publish failed for ${entry.spec}.`);
  }
}

async function verifyEntries(entries) {
  if (entries.length > 0) log(`Verifying ${entries.length} published package(s) on npm.`);
  const results = await verifyPublishedVersions(entries, {
    onRetry: ({ attempt, delayMs, spec }) => log(`Waiting ${delayMs / 1000}s for ${spec} on npm (attempt ${attempt}).`),
  });
  for (const result of results) {
    if (result.status === "verified") log(`Verified ${result.spec} on npm.`);
  }
  return results;
}

function ensureTag(tagName, releaseCommit) {
  const { tagExists, remoteCommit } = remoteTagCommit(tagName);
  const decision = planTag({ releaseCommit, remoteCommit, tagExists });
  if (decision === "conflict") {
    throw new Error(`Tag ${tagName} already points to ${remoteCommit}, expected ${releaseCommit}.`);
  }
  if (decision === "already-correct") {
    log(`Tag ${tagName} already points to the release commit.`);
    return;
  }
  createAndPushTag(tagName, `Release ${tagName}`);
  log(`Created tag ${tagName}.`);
}

function tagRelease(version, plan) {
  const releaseCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  execFileSync("git", ["config", "user.name", "github-actions[bot]"]);
  execFileSync("git", ["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);

  ensureTag(`v${version}`, releaseCommit);
  for (const entry of plan) ensureTag(entry.spec, releaseCommit);

  return releaseCommit;
}

function publishGithubRelease(version) {
  const repository = process.env.GITHUB_REPOSITORY ?? "";
  const repositoryTag = `v${version}`;
  const releaseView = spawnSync("gh", ["release", "view", repositoryTag, "--repo", repository], { stdio: "ignore" });
  if (releaseView.status === 0) {
    log(`GitHub Release ${repositoryTag} already exists.`);
    return;
  }

  const create = spawnSync(
    "gh",
    [
      "release",
      "create",
      repositoryTag,
      "--repo",
      repository,
      "--title",
      repositoryTag,
      "--verify-tag",
      "--generate-notes",
    ],
    { stdio: "inherit" },
  );
  if (create.status !== 0) {
    throw new Error(`Failed to create GitHub Release ${repositoryTag}.`);
  }
}

function writeSummary(releaseCommit, plan) {
  const summaryLines = [`Published at ${releaseCommit}:`, ...plan.map((entry) => `- ${entry.spec}`), ""].join("\n");
  log(`\n${summaryLines}`);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) appendFileSync(summaryPath, summaryLines);
}

async function run() {
  const contextIssue = bootstrapContextIssue({
    allowInitialPublish,
    dryRun,
    eventName: process.env.GITHUB_EVENT_NAME ?? "",
    githubActions: process.env.GITHUB_ACTIONS ?? "",
    ref: process.env.GITHUB_REF ?? "",
  });
  if (contextIssue) throw new Error(contextIssue);

  const order = loadReleasableOrder();
  const version = order[0].manifest.version;
  checkReleaseBranch(version);

  log(`Releasing ${order.length} package(s) at v${version} in dependency order:`);
  for (const pkg of order) log(`  ${pkg.manifest.name}`);

  const packDir = mkdtempSync(join(tmpdir(), "auth-release-publish-"));
  try {
    const plan = buildPublishPlan(order, packDir);
    for (const entry of plan) {
      log(`${entry.spec}: ${entry.decision === "publish" ? "will publish" : "already published, matches; skipping"}`);
    }

    if (dryRun) {
      log("\nDry run complete; no packages were published and no tags were created.");
      return;
    }

    await publishThenVerify(plan, { publish: publishEntry, verify: verifyEntries });

    const releaseCommit = tagRelease(version, plan);
    publishGithubRelease(version);
    writeSummary(releaseCommit, plan);
  } finally {
    rmSync(packDir, { recursive: true, force: true });
  }
}

async function main() {
  if (packOnlyDir && packedDir) throw new Error("Use --pack-only or --packed, not both.");
  if (packOnlyDir) packAll(loadReleasableOrder(), packOnlyDir);
  else await run();
}

try {
  await main();
} catch (error) {
  process.stderr.write(`::error::${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
