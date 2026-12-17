import assert from "node:assert/strict";
import { it } from "node:test";

import { generateAuthAgentMigrationStatements } from "@santi020k/auth-migrations/agent";

import { createAuthD1TestHarness } from "../src/index.js";

void it("installs optional agent tables without changing the existing users or sessions", async () => {
  const harness = await createAuthD1TestHarness({ tablePrefix: "fixture" });
  const { database } = harness;
  try {
    await database.batch([
      database.prepare(
        "INSERT INTO fixture_user (id, name, email, createdAt, updatedAt) VALUES ('u', 'Test', 'test@example.com', 1, 1)",
      ),
      database.prepare(
        `INSERT INTO fixture_session (id, userId, token, expiresAt, createdAt, updatedAt)
         VALUES ('one', 'u', 'test-one', 100, 1, 1), ('two', 'u', 'test-two', 100, 1, 1)`,
      ),
    ]);
    for (const component of ["access", "session-revocation", "action-approvals"] as const) {
      const statements = generateAuthAgentMigrationStatements({ component, tablePrefix: "fixture" });
      await database.batch(statements.map((statement) => database.prepare(statement)));
    }
    const ids = async (table: string) => {
      const rows = await database.prepare(`SELECT id FROM "fixture_${table}" ORDER BY id`).all<{ id: string }>();
      return rows.results.map((row) => row.id);
    };
    assert.deepEqual(await ids("user"), ["u"]);
    assert.deepEqual(await ids("session"), ["one", "two"]);
    await database
      .prepare("INSERT INTO fixture_oauthClient (id, clientId, redirectUris) VALUES ('c', 'client', '[]')")
      .run();
    for (const table of ["oauthAccessToken", "oauthRefreshToken"]) {
      await database
        .prepare(
          `INSERT INTO "fixture_${table}" (id, token, clientId, sessionId, userId, expiresAt, createdAt, scopes)
         SELECT id, token, 'client', id, userId, expiresAt, createdAt, '[]' FROM fixture_session`,
        )
        .run();
    }
    await database
      .prepare(
        `INSERT INTO fixture_agentActionApproval (id, tokenId, clientId, resource, scope, details, expiresAt)
       SELECT id, id, clientId, 'resource', 'test', '{}', expiresAt FROM fixture_oauthAccessToken`,
      )
      .run();
    await database.prepare("DELETE FROM fixture_session WHERE id = 'one'").run();
    for (const table of ["session", "oauthAccessToken", "oauthRefreshToken", "agentActionApproval"]) {
      assert.deepEqual(await ids(table), ["two"], table);
    }
    assert.deepEqual(await ids("user"), ["u"]);
    assert.deepEqual(await ids("oauthClient"), ["c"]);
  } finally {
    await harness.dispose();
  }
});

void it("includes action approvals only when requested in a fresh agent fixture", async () => {
  for (const actionApprovals of [false, true]) {
    const harness = await createAuthD1TestHarness({ agentAccess: { actionApprovals } });
    try {
      const rows = await harness.database
        .prepare("SELECT name FROM sqlite_schema WHERE name IN ('agentSessionRevokeGrants', 'agentActionApproval')")
        .all<{ name: string }>();
      const names = rows.results.map((row) => row.name);
      assert.ok(names.includes("agentSessionRevokeGrants"));
      assert.equal(names.includes("agentActionApproval"), actionApprovals);
    } finally {
      await harness.dispose();
    }
  }
});
