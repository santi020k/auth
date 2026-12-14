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

function packResult(value: unknown): PackResult {
  if (typeof value !== "object" || value === null || !("filename" in value) || typeof value.filename !== "string") {
    throw new Error("packed_machine_consumer_metadata_invalid");
  }
  return { filename: value.filename };
}

interface VersionManifest {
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

async function readManifest(path: string): Promise<VersionManifest> {
  return JSON.parse(await readFile(path, "utf8")) as VersionManifest;
}

/** The lowest Hono the published peer range accepts, then the Hono the workspace tests run against. */
async function supportedHonoVersions(packageDirectory: string): Promise<string[]> {
  const peerRange = (await readManifest(resolve(packageDirectory, "package.json"))).peerDependencies?.hono ?? "";
  const minimum = /^>=(\d+\.\d+\.\d+)\s/u.exec(peerRange)?.[1];
  const workspace = (await readManifest(resolve(packageDirectory, "node_modules/hono/package.json"))).version;
  if (!minimum || !workspace) throw new Error("packed_machine_consumer_hono_versions_unreadable");
  return [...new Set([minimum, workspace])];
}

async function pack(packageDirectory: string, destination: string): Promise<string> {
  const { stdout } = await execFileAsync("pnpm", ["pack", "--pack-destination", destination, "--json"], {
    cwd: packageDirectory,
  });
  return resolve(destination, packResult(JSON.parse(stdout) as unknown).filename);
}

void describe("packed machine-auth consumer", () => {
  void it("installs, typechecks, and runs the public Hono contracts on the lowest and current supported Hono", async () => {
    const honoDirectory = process.cwd();
    const machineDirectory = resolve(honoDirectory, "../auth-machine");
    const temporaryDirectory = await mkdtemp(resolve(tmpdir(), "auth-machine-consumer-"));
    try {
      const machineTarball = await pack(machineDirectory, temporaryDirectory);
      const honoTarball = await pack(honoDirectory, temporaryDirectory);
      assert.ok((await readFile(machineTarball)).byteLength > 0);
      assert.ok((await readFile(honoTarball)).byteLength > 0);
      await writeFile(
        resolve(temporaryDirectory, "package.json"),
        JSON.stringify({ name: "auth-machine-clean-consumer", private: true, type: "module" }),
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
        `import { createRequireHonoMachineAuth } from "@santi020k/auth-hono";
import { listMachineCredentialInventory, resolveMachineBearer, revokeMachineCredential, rotateMachineCredential, type MachineCredentialRecord } from "@santi020k/auth-machine";

declare const record: MachineCredentialRecord;
declare const request: Request;
void resolveMachineBearer(request, async (credentialId) => credentialId === record.credentialId ? record : null);
void createRequireHonoMachineAuth({
  requiredScopes: ["reports:read"],
  resolveCredential: (_context, credentialId) => credentialId === record.credentialId ? record : null,
});
void listMachineCredentialInventory([record]);
void revokeMachineCredential(record);
void rotateMachineCredential(record, {
  expiresAt: "2028-01-01T00:00:00Z",
  newCredentialId: "reports-2",
  retirePreviousAt: "2027-01-01T00:00:00Z",
});
`,
      );
      await writeFile(
        resolve(temporaryDirectory, "runtime.mjs"),
        `import assert from "node:assert/strict";
import { createHonoAuthCors, createRequireHonoAuth, createRequireHonoMachineAuth } from "@santi020k/auth-hono";
import { Hono } from "hono";

const app = new Hono();
app.use("*", createHonoAuthCors({ allowedOrigins: ["https://app.example.com"] }));
app.get(
  "/session",
  createRequireHonoAuth({
    createAuth: () => ({
      handler: () => Promise.resolve(new Response(null, { status: 404 })),
      resolveSession: (headers) => Promise.resolve(headers.get("Cookie") === "session=valid" ? { email: "owner@example.com", userId: "owner-id" } : null),
    }),
  }),
  (context) => context.json({ ok: true }),
);
app.get(
  "/machine",
  createRequireHonoMachineAuth({ requiredScopes: ["reports:read"], resolveCredential: () => null }),
  (context) => context.json({ ok: true }),
);

const browser = { Origin: "https://app.example.com" };
const signedOut = await app.request("https://api.example.com/session", { headers: browser });
assert.equal(signedOut.status, 401);
assert.equal(signedOut.headers.get("Access-Control-Allow-Origin"), "https://app.example.com");
const signedIn = await app.request("https://api.example.com/session", { headers: { ...browser, Cookie: "session=valid" } });
assert.equal(signedIn.status, 200);
assert.equal(signedIn.headers.get("Access-Control-Allow-Credentials"), "true");
const foreign = await app.request("https://api.example.com/session", { headers: { Origin: "https://other.example.com" } });
assert.equal(foreign.status, 403);
const machine = await app.request("https://api.example.com/machine");
assert.equal(machine.status, 401);
assert.equal(machine.headers.get("Cache-Control"), "no-store");
`,
      );
      for (const [index, honoVersion] of (await supportedHonoVersions(honoDirectory)).entries()) {
        try {
          await execFileAsync(
            "npm",
            [
              "install",
              "--ignore-scripts",
              "--no-audit",
              "--no-fund",
              ...(index === 0 ? [machineTarball, honoTarball] : []),
              `hono@${honoVersion}`,
            ],
            { cwd: temporaryDirectory, timeout: 180_000 },
          );
        } catch (error: unknown) {
          throw commandError(error, `npm install failed with Hono ${honoVersion}`);
        }
        assert.equal(
          (await readManifest(resolve(temporaryDirectory, "node_modules/hono/package.json"))).version,
          honoVersion,
        );
        try {
          await execFileAsync(resolve(honoDirectory, "node_modules/.bin/tsc"), ["--project", "tsconfig.json"], {
            cwd: temporaryDirectory,
          });
        } catch (error: unknown) {
          throw commandError(error, `Type check failed with Hono ${honoVersion}`);
        }
        try {
          await execFileAsync(process.execPath, ["runtime.mjs"], { cwd: temporaryDirectory });
        } catch (error: unknown) {
          throw commandError(error, `Runtime check failed with Hono ${honoVersion}`);
        }
      }
    } finally {
      await rm(temporaryDirectory, { force: true, recursive: true });
    }
  });
});
