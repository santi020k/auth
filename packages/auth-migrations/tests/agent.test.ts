import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";

import {
  AUTH_AGENT_ACCESS_TABLES,
  type AuthAgentMigrationOptions,
  generateAuthAgentMigration,
  generateAuthAgentMigrationStatements,
} from "../src/agent.js";
import { createAuthD1Migration } from "../src/index.js";

function reviewedMigration(file: string): string {
  const sql = readFileSync(resolve(process.cwd(), "../../apps/playground/migrations", file), "utf8");
  return sql.replace(/^--.*$/gmu, "").trim();
}

void describe("agent migrations", () => {
  void it("matches the reviewed SQL, omitting the separate legacy cleanup", () => {
    const revocation = reviewedMigration("0006_agent_session_revocation.sql");
    const reviewed = {
      access: reviewedMigration("0003_agent_access.sql"),
      "session-revocation": revocation.slice(0, revocation.indexOf("END;") + "END;".length),
      "action-approvals": reviewedMigration("0004_agent_action_approvals.sql"),
    };
    for (const component of ["access", "session-revocation", "action-approvals"] as const) {
      const actual = generateAuthAgentMigration({ component });
      assert.equal(actual.trim().replaceAll("\n\n", "\n"), reviewed[component].replaceAll("\n\n", "\n"));
    }
    assert.equal(generateAuthAgentMigrationStatements({ component: "session-revocation" }).length, 1);
  });

  void it("rejects unsupported components and unsafe prefixes", () => {
    assert.throws(
      // @ts-expect-error JavaScript callers must also supply a supported component.
      () => generateAuthAgentMigration({ component: "constructor" }),
      /auth_migration_agent_component_invalid/u,
    );
    assert.throws(
      () => generateAuthAgentMigration({ component: "access", tablePrefix: "invalid-prefix" }),
      /auth_table_prefix_invalid/u,
    );
  });

  void it("installs access on a fresh base schema with approvals added separately", (context) => {
    const database = new DatabaseSync(":memory:");
    context.after(() => {
      database.close();
    });
    database.exec(createAuthD1Migration());
    database.exec(generateAuthAgentMigration({ component: "access" }));
    database.exec(generateAuthAgentMigration({ component: "session-revocation" }));
    const table = database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?");
    assert.equal(table.get("agentActionApproval"), undefined);
    database.exec(generateAuthAgentMigration({ component: "action-approvals" }));
    for (const name of AUTH_AGENT_ACCESS_TABLES) assert.ok(table.get(name), name);
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  });

  void it("preserves existing rows and revokes only the deleted session's grants under a prefix", (context) => {
    const database = new DatabaseSync(":memory:");
    context.after(() => {
      database.close();
    });
    database.exec(createAuthD1Migration({ tablePrefix: "team_v2" }));
    database.exec(`
      INSERT INTO team_v2_user (id, name, email, createdAt, updatedAt) VALUES ('u', 'Test', 'test@example.com', 1, 1);
      INSERT INTO team_v2_session (id, userId, token, expiresAt, createdAt, updatedAt)
        VALUES ('s', 'u', 'session', 2, 1, 1);
    `);
    const install = (component: AuthAgentMigrationOptions["component"]) => {
      for (const sql of generateAuthAgentMigrationStatements({ component, tablePrefix: "team_v2" })) {
        database.prepare(sql).run();
      }
    };
    install("access");
    database.exec(`
      INSERT INTO team_v2_oauthClient (id, clientId, redirectUris) VALUES ('c', 'client', '[]');
      INSERT INTO team_v2_oauthRefreshToken (id, token, clientId, sessionId, userId, expiresAt, createdAt, scopes)
        VALUES ('r', 'refresh', 'client', 's', 'u', 2, 1, '[]'),
               ('old', 'detached', 'client', NULL, 'u', 2, 1, '[]');
      INSERT INTO team_v2_oauthAccessToken (id, token, clientId, sessionId, userId, expiresAt, createdAt, scopes)
        VALUES ('a', 'access', 'client', 's', 'u', 2, 1, '[]'),
               ('old', 'detached', 'client', NULL, 'u', 2, 1, '[]');
    `);
    install("session-revocation");
    install("action-approvals");
    database.exec(`
      INSERT INTO team_v2_agentActionApproval (id, tokenId, clientId, resource, scope, details, expiresAt)
        VALUES ('pending', 'a', 'client', '/tools', 'draft', '{}', 2);
    `);
    const schema = database.prepare("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").all();
    for (const { name } of schema) assert.match(String(name), /^team_v2_/u);
    for (const name of AUTH_AGENT_ACCESS_TABLES) {
      const references = database.prepare(`PRAGMA foreign_key_list("team_v2_${name}")`).all();
      for (const row of references) assert.match(String(row.table), /^team_v2_/u);
    }
    const ids = (table: string) =>
      database
        .prepare(`SELECT id FROM ${table} ORDER BY id`)
        .all()
        .map((row) => row.id);
    assert.deepEqual(ids("team_v2_oauthAccessToken"), ["a", "old"]);
    assert.deepEqual(ids("team_v2_oauthRefreshToken"), ["old", "r"]);
    database.exec("DELETE FROM team_v2_session WHERE id = 's'");
    assert.deepEqual(ids("team_v2_oauthAccessToken"), ["old"]);
    assert.deepEqual(ids("team_v2_oauthRefreshToken"), ["old"]);
    assert.deepEqual(ids("team_v2_agentActionApproval"), []);
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  });
});
