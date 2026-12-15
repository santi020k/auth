import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import type { D1Database } from "@cloudflare/workers-types";
import { createAuthD1TestHarness } from "@santi020k/auth-testing";
import { Miniflare } from "miniflare";

import { checkAuthSchema, checkOwnerAuthSchema } from "../src/schema.js";

const canonicalSchemaPath = fileURLToPath(new URL("../../schema/d1.sql", import.meta.url));
let databaseSequence = 0;

async function canonicalSchema(): Promise<string> {
  return readFile(canonicalSchemaPath, "utf8");
}

// Miniflare types bindings with `@cloudflare/workers-types/experimental`, while the auth packages accept the stable
// entry point's `D1Database` class type. Narrow the binding at runtime instead of asserting across declarations.
function isD1Database(value: unknown): value is D1Database {
  return (
    typeof value === "object" &&
    value !== null &&
    "batch" in value &&
    typeof value.batch === "function" &&
    "exec" in value &&
    typeof value.exec === "function" &&
    "prepare" in value &&
    typeof value.prepare === "function"
  );
}

async function createDatabase(): Promise<{ database: D1Database; miniflare: Miniflare }> {
  databaseSequence += 1;
  const bindingName = `auth-schema-test-${databaseSequence}`;
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          compatibilityDate: "2026-09-24",
          env: { AUTH_DB: { name: bindingName, type: "d1" } },
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                contents: "export default { fetch() { return new Response('unused'); } };",
                type: "esm",
              },
            },
            modulesRoot: fileURLToPath(new URL(".", import.meta.url)),
          },
          name: bindingName,
        },
      },
    ],
  });
  const binding: unknown = await miniflare.getD1Database("AUTH_DB");
  if (!isD1Database(binding)) {
    await miniflare.dispose();
    throw new Error("schema_test_d1_binding_invalid");
  }
  return { database: binding, miniflare };
}

async function applySql(database: D1Database, sql: string): Promise<void> {
  const statements = sql
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
  await database.batch(statements.map((statement) => database.prepare(statement)));
}

void describe("checkOwnerAuthSchema", () => {
  void it("accepts the canonical D1 schema", async () => {
    const { database, miniflare } = await createDatabase();
    try {
      await applySql(database, await canonicalSchema());
      assert.deepEqual(await checkOwnerAuthSchema(database), { findings: [], ok: true });
      assert.deepEqual(await checkAuthSchema(database), { findings: [], ok: true });
    } finally {
      await miniflare.dispose();
    }
  });

  void it("reports missing tables, columns, and indexes", async () => {
    const { database, miniflare } = await createDatabase();
    try {
      const incompleteSchema = (await canonicalSchema())
        .replace('  "image" TEXT,\n', "")
        .replace('CREATE INDEX "session_userId_idx" ON "session" ("userId");\n', "")
        .replace(
          /CREATE TABLE "rateLimit" \(\n[ ]{2}"id" TEXT PRIMARY KEY NOT NULL,\n[ ]{2}"key" TEXT NOT NULL UNIQUE,\n[ ]{2}"count" INTEGER NOT NULL,\n[ ]{2}"lastRequest" INTEGER NOT NULL\n\);\n/u,
          "",
        );
      await applySql(database, incompleteSchema);

      assert.deepEqual(await checkOwnerAuthSchema(database), {
        findings: [
          { column: "image", kind: "missing_column", table: "user" },
          { columns: ["userId"], index: "session_userId_idx", kind: "missing_index", table: "session" },
          { kind: "missing_table", table: "rateLimit" },
        ],
        ok: false,
      });
    } finally {
      await miniflare.dispose();
    }
  });

  void it("reports missing primary keys", async () => {
    const { database, miniflare } = await createDatabase();
    try {
      const schemaWithoutPrimaryKeys = (await canonicalSchema()).replaceAll(
        '"id" TEXT PRIMARY KEY NOT NULL',
        '"id" TEXT NOT NULL',
      );
      await applySql(database, schemaWithoutPrimaryKeys);

      assert.deepEqual(await checkOwnerAuthSchema(database), {
        findings: [
          { columns: ["id"], kind: "missing_primary_key", table: "user" },
          { columns: ["id"], kind: "missing_primary_key", table: "session" },
          { columns: ["id"], kind: "missing_primary_key", table: "account" },
          { columns: ["id"], kind: "missing_primary_key", table: "verification" },
          { columns: ["id"], kind: "missing_primary_key", table: "passkey" },
          { columns: ["id"], kind: "missing_primary_key", table: "rateLimit" },
        ],
        ok: false,
      });
    } finally {
      await miniflare.dispose();
    }
  });

  void it("reports missing required unique constraints", async () => {
    const { database, miniflare } = await createDatabase();
    try {
      const schemaWithoutUniqueConstraints = (await canonicalSchema()).replaceAll(" NOT NULL UNIQUE", " NOT NULL");
      await applySql(database, schemaWithoutUniqueConstraints);

      assert.deepEqual(await checkOwnerAuthSchema(database), {
        findings: [
          { columns: ["email"], kind: "missing_unique_constraint", table: "user" },
          { columns: ["token"], kind: "missing_unique_constraint", table: "session" },
          { columns: ["credentialID"], kind: "missing_unique_constraint", table: "passkey" },
          { columns: ["key"], kind: "missing_unique_constraint", table: "rateLimit" },
        ],
        ok: false,
      });
    } finally {
      await miniflare.dispose();
    }
  });

  void it("does not accept a partial unique index as a required unique constraint", async () => {
    const { database, miniflare } = await createDatabase();
    try {
      const schemaWithPartialEmailUniqueness = (await canonicalSchema()).replace(
        '  "email" TEXT NOT NULL UNIQUE,',
        '  "email" TEXT NOT NULL,',
      );
      await applySql(
        database,
        `${schemaWithPartialEmailUniqueness}\nCREATE UNIQUE INDEX "partial_user_email_unique" ON "user" ("email") WHERE "emailVerified" = 1;`,
      );

      assert.deepEqual(await checkOwnerAuthSchema(database), {
        findings: [{ columns: ["email"], kind: "missing_unique_constraint", table: "user" }],
        ok: false,
      });
    } finally {
      await miniflare.dispose();
    }
  });

  void it("allows consumer-owned tables, columns, and indexes", async () => {
    const { database, miniflare } = await createDatabase();
    try {
      await applySql(database, await canonicalSchema());
      await applySql(
        database,
        `
          ALTER TABLE "user" ADD COLUMN "consumerMetadata" TEXT;
          CREATE TABLE "consumer_settings" ("id" TEXT PRIMARY KEY NOT NULL);
          CREATE INDEX "consumer_user_email_idx" ON "user" ("email");
        `,
      );

      assert.deepEqual(await checkOwnerAuthSchema(database), { findings: [], ok: true });
    } finally {
      await miniflare.dispose();
    }
  });

  void it("checks the tables and indexes of a prefixed schema", async () => {
    const harness = await createAuthD1TestHarness({ tablePrefix: "isolated" });
    try {
      assert.deepEqual(await checkAuthSchema(harness.database, { tablePrefix: "isolated" }), {
        findings: [],
        ok: true,
      });

      const unprefixed = await checkAuthSchema(harness.database);
      assert.equal(unprefixed.ok, false);
      assert.ok(unprefixed.findings.some((finding) => finding.kind === "missing_table" && finding.table === "user"));

      await harness.database.prepare('DROP INDEX "isolated_session_userId_idx"').run();
      assert.deepEqual(await checkOwnerAuthSchema(harness.database, { tablePrefix: "isolated" }), {
        findings: [
          {
            columns: ["userId"],
            index: "isolated_session_userId_idx",
            kind: "missing_index",
            table: "isolated_session",
          },
        ],
        ok: false,
      });
    } finally {
      await harness.dispose();
    }
  });

  void it("checks a prefixed schema whose prefix starts with sqlite", async () => {
    // cspell:ignore sqlitedb
    const harness = await createAuthD1TestHarness({ tablePrefix: "sqlitedb" });
    try {
      assert.deepEqual(await checkOwnerAuthSchema(harness.database, { tablePrefix: "sqlitedb" }), {
        findings: [],
        ok: true,
      });
    } finally {
      await harness.dispose();
    }
  });
});
