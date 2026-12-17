import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

interface PackResult {
  filename: string;
}

interface VersionManifest {
  exports?: Record<string, unknown>;
  peerDependencies?: Record<string, string>;
  version?: string;
}

function commandError(error: unknown, label: string): Error {
  if (typeof error === "object" && error !== null) {
    const stderr = "stderr" in error && typeof error.stderr === "string" ? error.stderr : "";
    const stdout = "stdout" in error && typeof error.stdout === "string" ? error.stdout : "";
    if (stderr || stdout) return new Error([label, stderr, stdout].filter(Boolean).join("\n"), { cause: error });
  }
  return new Error(label, { cause: error });
}

function packResult(value: unknown): PackResult {
  if (typeof value !== "object" || value === null || !("filename" in value) || typeof value.filename !== "string") {
    throw new Error("packed_consumer_metadata_invalid");
  }
  return { filename: value.filename };
}

async function readManifest(path: string): Promise<VersionManifest> {
  return JSON.parse(await readFile(path, "utf8")) as VersionManifest;
}

const WORKERS_TYPES = "@cloudflare/workers-types";

/** The lowest Workers types the published peer range accepts, then the version the workspace tests run against. */
async function supportedWorkersTypesVersions(packageDirectory: string): Promise<string[]> {
  const peerRange = (await readManifest(resolve(packageDirectory, "package.json"))).peerDependencies?.[WORKERS_TYPES];
  const minimum = /^\^(\d+\.\d+\.\d+)$/u.exec(peerRange ?? "")?.[1];
  const workspace = (await readManifest(resolve(packageDirectory, "node_modules", WORKERS_TYPES, "package.json")))
    .version;
  if (!minimum || !workspace) throw new Error("packed_consumer_workers_types_versions_unreadable");
  return [...new Set([minimum, workspace])];
}

void describe("packed package consumer", () => {
  void it("installs and typechecks every public entry point on the lowest and current supported Workers types", async () => {
    const packageDirectory = process.cwd();
    const temporaryDirectory = await mkdtemp(resolve(tmpdir(), "auth-cloudflare-consumer-"));
    try {
      const { stdout } = await execFileAsync("pnpm", ["pack", "--pack-destination", temporaryDirectory, "--json"], {
        cwd: packageDirectory,
      });
      const metadata = packResult(JSON.parse(stdout) as unknown);
      const tarballPath = resolve(temporaryDirectory, metadata.filename);
      assert.ok((await readFile(tarballPath)).byteLength > 0);

      await writeFile(
        resolve(temporaryDirectory, "package.json"),
        JSON.stringify({ name: "auth-cloudflare-clean-consumer", private: true, type: "module" }),
      );
      await writeFile(
        resolve(temporaryDirectory, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            module: "NodeNext",
            moduleResolution: "NodeNext",
            noEmit: true,
            skipLibCheck: true,
            strict: true,
            target: "ES2023",
          },
          include: ["consumer.ts"],
        }),
      );
      await writeFile(
        resolve(temporaryDirectory, "consumer.ts"),
        `import {
  type AuthSessionIdentity,
  createMultiUserAuth,
  createOwnerAuth,
  type MultiUserAuthOptions,
  type OwnerAuthOptions,
} from "@santi020k/auth-cloudflare";
import { checkAuthSchema, checkOwnerAuthSchema } from "@santi020k/auth-cloudflare/schema";

declare const options: OwnerAuthOptions;
declare const multiUserOptions: MultiUserAuthOptions;
const auth = createOwnerAuth(options);
const multiUserAuth = createMultiUserAuth(multiUserOptions);
const identity: AuthSessionIdentity | null = await auth.resolveSession(new Headers());
void identity?.sessionId.length;
void multiUserAuth.policy.baseURL;
void checkOwnerAuthSchema(options.database);
void checkAuthSchema(options.database);
`,
      );
      const installed = await readManifest(resolve(packageDirectory, "package.json"));
      assert.deepEqual(Object.keys(installed.exports ?? {}), [".", "./schema"]);
      for (const [index, typesVersion] of (await supportedWorkersTypesVersions(packageDirectory)).entries()) {
        try {
          await execFileAsync(
            "npm",
            [
              "install",
              "--ignore-scripts",
              "--no-audit",
              "--no-fund",
              ...(index === 0 ? [tarballPath] : []),
              `${WORKERS_TYPES}@${typesVersion}`,
            ],
            { cwd: temporaryDirectory, timeout: 180_000 },
          );
        } catch (error: unknown) {
          throw commandError(error, `npm install failed with ${WORKERS_TYPES} ${typesVersion}`);
        }
        assert.equal(
          (await readManifest(resolve(temporaryDirectory, "node_modules", WORKERS_TYPES, "package.json"))).version,
          typesVersion,
        );
        try {
          await execFileAsync(resolve(packageDirectory, "node_modules/.bin/tsc"), ["--project", "tsconfig.json"], {
            cwd: temporaryDirectory,
          });
        } catch (error: unknown) {
          throw commandError(error, `Type check failed with ${WORKERS_TYPES} ${typesVersion}`);
        }
      }
    } finally {
      await rm(temporaryDirectory, { force: true, recursive: true });
    }
  });
});
