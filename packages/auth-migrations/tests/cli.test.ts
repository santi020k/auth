import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { generateAuthAgentMigration } from "../src/agent.js";
import { type CliIO, runAuthMigrationsCli } from "../src/cli-lib.js";
import { createAuthD1Migration } from "../src/index.js";

const AUTH_D1_MIGRATION = createAuthD1Migration();

function fakeIO(stdin = ""): CliIO & { files: Map<string, string>; stderrText: string[]; stdoutText: string[] } {
  return {
    files: new Map(),
    readStdin: () => Promise.resolve(stdin),
    stderrText: [],
    stderr(text) {
      this.stderrText.push(text);
    },
    stdoutText: [],
    stdout(text) {
      this.stdoutText.push(text);
    },
    writeFile(path, contents) {
      this.files.set(path, contents);
      return Promise.resolve();
    },
  };
}

void describe("auth-migrations CLI", () => {
  void it("prints usage and exits 0 for no arguments or --help", async () => {
    const io = fakeIO();
    assert.equal(await runAuthMigrationsCli([], io), 0);
    assert.match(io.stdoutText.join(""), /Usage: auth-migrations/u);

    const helpIO = fakeIO();
    assert.equal(await runAuthMigrationsCli(["--help"], helpIO), 0);
    assert.match(helpIO.stdoutText.join(""), /Usage: auth-migrations/u);
  });

  void it("prints usage to stderr and exits 1 for an unknown command", async () => {
    const io = fakeIO();
    assert.equal(await runAuthMigrationsCli(["bogus"], io), 1);
    assert.match(io.stderrText.join(""), /Usage: auth-migrations/u);
    assert.deepEqual(io.stdoutText, []);
  });

  void it("generates the default schema to stdout", async () => {
    const io = fakeIO();
    assert.equal(await runAuthMigrationsCli(["generate"], io), 0);
    assert.equal(io.stdoutText.join(""), AUTH_D1_MIGRATION);
  });

  void it("generates a prefixed schema and writes it to a file when --out is given", async () => {
    const io = fakeIO();
    assert.equal(await runAuthMigrationsCli(["generate", "--prefix", "demo", "--out", "out.sql"], io), 0);
    assert.deepEqual(io.stdoutText, []);
    assert.equal(io.files.get("out.sql"), createAuthD1Migration({ tablePrefix: "demo" }));
  });

  void it("names the version a command means: --to for generate, --applied-version for check", async () => {
    const generated = fakeIO();
    assert.equal(await runAuthMigrationsCli(["generate", "--to", "1"], generated), 0);
    assert.equal(generated.stdoutText.join(""), AUTH_D1_MIGRATION);
    for (const argv of [
      ["generate", "--version", "1"],
      ["check", "--tables", "user", "--version", "1"],
    ]) {
      const io = fakeIO();
      assert.equal(await runAuthMigrationsCli(argv, io), 1);
      assert.deepEqual(io.stdoutText, []);
    }
  });

  void it("rejects an unknown schema version for generate", async () => {
    const io = fakeIO();
    assert.equal(await runAuthMigrationsCli(["generate", "--to", "99"], io), 1);
    assert.match(io.stderrText.join(""), /auth_migration_to_version_invalid/u);
  });

  void it("prints or saves a single agent migration with the requested prefix", async () => {
    const io = fakeIO();
    assert.equal(await runAuthMigrationsCli(["generate-agent", "--component", "access"], io), 0);
    assert.equal(io.stdoutText.join(""), generateAuthAgentMigration({ component: "access" }));

    for (const component of ["session-revocation", "action-approvals"] as const) {
      const output = fakeIO();
      const args = ["generate-agent", "--component", component, "--prefix", "demo", "--out", "agent.sql"];
      assert.equal(await runAuthMigrationsCli(args, output), 0);
      assert.deepEqual(output.stdoutText, []);
      assert.equal(output.files.get("agent.sql"), generateAuthAgentMigration({ component, tablePrefix: "demo" }));
    }
  });

  void it("rejects ambiguous or invalid agent migrations before writing output", async () => {
    for (const args of [
      [],
      ["--component", "unknown"],
      ["--component", "access", "--component", "session-revocation"],
      ["--component", "access", "--prefix", "invalid-prefix"],
    ]) {
      const io = fakeIO();
      assert.equal(await runAuthMigrationsCli(["generate-agent", ...args, "--out", "agent.sql"], io), 1);
      assert.equal(io.files.size, 0);
      assert.deepEqual(io.stdoutText, []);
      assert.equal(io.stderrText.length, 1);
    }
  });

  void it("plans an upgrade and reports when nothing needs to apply", async () => {
    const io = fakeIO();
    assert.equal(await runAuthMigrationsCli(["plan", "--from", "0"], io), 0);
    assert.equal(io.stdoutText.join(""), AUTH_D1_MIGRATION);

    const noop = fakeIO();
    assert.equal(await runAuthMigrationsCli(["plan", "--from", "1", "--to", "1"], noop), 0);
    assert.deepEqual(noop.stdoutText, []);
    assert.match(noop.stderrText.join(""), /Already at version 1/u);
  });

  void it("requires --from for plan", async () => {
    const io = fakeIO();
    assert.equal(await runAuthMigrationsCli(["plan"], io), 1);
    assert.match(io.stderrText.join(""), /auth_migrations_cli_from_required/u);
  });

  void it("checks compatibility from --tables and exits non-zero when not up-to-date", async () => {
    const io = fakeIO();
    assert.equal(await runAuthMigrationsCli(["check", "--tables", ""], io), 1);
    assert.match(io.stdoutText.join(""), /"not-initialized"/u);

    const upToDate = fakeIO();
    const tables = "user,session,account,verification,passkey,rateLimit";
    assert.equal(await runAuthMigrationsCli(["check", "--tables", tables, "--applied-version", "1"], upToDate), 0);
    assert.match(upToDate.stdoutText.join(""), /"up-to-date"/u);
  });

  void it("reads table names from stdin when --tables is omitted", async () => {
    const io = fakeIO("user\nsession\naccount\nverification\npasskey\nrateLimit\n");
    assert.equal(await runAuthMigrationsCli(["check", "--applied-version", "1"], io), 0);
    assert.match(io.stdoutText.join(""), /"up-to-date"/u);
  });

  void it("does not pass a complete table set without the applied version", async () => {
    const io = fakeIO();
    const tables = "user,session,account,verification,passkey,rateLimit";
    assert.equal(await runAuthMigrationsCli(["check", "--tables", tables], io), 1);
    assert.match(io.stdoutText.join(""), /"version-unknown"/u);
  });
});
