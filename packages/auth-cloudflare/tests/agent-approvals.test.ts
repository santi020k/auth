import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { it } from "node:test";

import { createAuthD1TestHarness } from "@santi020k/auth-testing";

import { createAgentActionApprovals } from "../src/agent-approvals.js";
import type { AuthAgentSecurityEvent } from "../src/agent-events.js";

void it("expires pending approvals and commits a single decision with the application write", async () => {
  const migrations = new URL("../../../../apps/playground/migrations/", import.meta.url);
  const schema = await readFile(new URL("0004_agent_action_approvals.sql", migrations), "utf8");
  const mock = await readFile(new URL("0005_mock_invitations.sql", migrations), "utf8");
  const harness = await createAuthD1TestHarness({
    migration: `
    CREATE TABLE oauthAccessToken (id TEXT PRIMARY KEY, token TEXT, clientId TEXT, userId TEXT, sessionId TEXT, revoked INTEGER);
    CREATE TABLE oauthClient (clientId TEXT PRIMARY KEY, disabled INTEGER);
    ${schema}`,
  });
  const { database } = harness;
  try {
    // A trigger with an inner statement must be submitted whole to D1.
    const triggerStart = mock.indexOf("CREATE TRIGGER");
    await database.prepare(mock.slice(0, triggerStart)).run();
    await database.prepare(mock.slice(triggerStart)).run();
    const tokenValue = "test-token";
    const digest = createHash("sha256").update(tokenValue).digest("base64url");
    await database.prepare("INSERT INTO oauthClient VALUES ('client', 0)").run();
    await database
      .prepare("INSERT INTO oauthAccessToken VALUES ('grant', ?, 'client', 'owner', 'session', NULL)")
      .bind(digest)
      .run();
    const origin = "https://app.example";
    const scope = "invitation:draft";
    const resource = origin + "/mcp";
    const events: AuthAgentSecurityEvent[] = [];
    let tokenExpiry = Date.now() + 60_000;
    const approvals = createAgentActionApprovals({
      authenticate: () => Promise.resolve({ clientId: "client", expiresAt: tokenExpiry, tokenValue, userId: "owner" }),
      browserSession: (cookie) => Promise.resolve({ id: cookie, userId: "owner" }),
      database,
      origin,
      prefix: "",
      report: (event) => {
        events.push(event);
        return Promise.resolve();
      },
      resource,
    });
    const review = new Request(origin, { headers: { Cookie: "session" } });
    const post = new Request(origin, { method: "POST", headers: { Cookie: "session", Origin: origin } });
    const draft = { calendar: "Work", guest: "ana@example.com", startsAt: "2027-01-20T15:00:00Z" };
    const create = async (details: Record<string, string> = draft) => {
      const result = await approvals.request(new Request(resource), scope, details);
      assert.ok(!(result instanceof Response));
      return result.id;
    };
    const id = await create();
    const recorded = await approvals.review(review, id, scope);
    assert.deepEqual(recorded, { clientId: "client", details: draft, expiresAt: tokenExpiry });
    assert.equal(
      await approvals.review(new Request(origin, { headers: { Cookie: "different-session" } }), id, scope),
      null,
    );
    assert.equal(await approvals.decide(post, id, "different:scope", "approve"), false);
    const competing = await Promise.all([
      approvals.decide(post, id, scope, "approve"),
      approvals.decide(post, id, scope, "approve"),
    ]);
    assert.deepEqual(competing.sort(), [false, true]);
    assert.deepEqual(events, [
      { actionId: id, clientId: "client", scope, type: "agent_action_requested", userId: "owner" },
      { actionId: id, clientId: "client", decision: "approve", type: "agent_action_decided", userId: "owner" },
    ]);
    assert.deepEqual(
      await database
        .prepare("SELECT * FROM playground_invitation")
        .all()
        .then((rows) => rows.results),
      [{ approvalId: id, ...draft }],
    );
    assert.equal(await approvals.review(review, id, scope), null);

    const expired = await create();
    await database.prepare("UPDATE agentActionApproval SET expiresAt = 0 WHERE id = ?").bind(expired).run();
    assert.equal(await approvals.review(review, expired, scope), null);
    assert.equal(await approvals.decide(post, expired, scope, "approve"), false);

    const invalid = await create({ calendar: "Work" });
    await assert.rejects(approvals.decide(post, invalid, scope, "approve"), /constraint/iu);
    assert.ok(await approvals.review(review, invalid, scope));
    assert.equal(await approvals.decide(post, invalid, scope, "deny"), true);
    assert.equal(await approvals.decide(post, invalid, scope, "approve"), false);

    const validExpiry = tokenExpiry;
    await database.prepare("UPDATE oauthClient SET disabled = 1").run();
    const disabledClient = await approvals.request(new Request(resource), scope, draft);
    assert.ok(disabledClient instanceof Response);
    assert.equal(disabledClient.status, 403);
    await database.prepare("UPDATE oauthClient SET disabled = 0").run();

    // The bearer expires after the request captured its time but before D1 runs the insert.
    const realNow = Date.now;
    Date.now = () => realNow() - 10_000;
    try {
      tokenExpiry = realNow() - 1_000;
      const expiredBearer = await approvals.request(new Request(resource), scope, draft);
      assert.ok(expiredBearer instanceof Response);
      assert.equal(expiredBearer.status, 403);
    } finally {
      Date.now = realNow;
      tokenExpiry = validExpiry;
    }

    const revoked = await create();
    await database.prepare("UPDATE oauthAccessToken SET revoked = 1").run();
    assert.equal(await approvals.decide(post, revoked, scope, "approve"), false);
    const count = await database.prepare("SELECT COUNT(*) AS count FROM playground_invitation").first<number>("count");
    assert.equal(count, 1);
  } finally {
    await harness.dispose();
  }
});
