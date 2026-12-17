import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";

import { createAuthD1TestHarness, createAuthJsonRequest, readResponseCookies } from "@santi020k/auth-testing";

import { type AuthSecurityEvent, createMultiUserAuth } from "../src/index.js";

const origin = "http://localhost:8787";
const resource = `${origin}/mcp`;
const callback = "https://client.example/callback";
const verifier = "v".repeat(43);

interface Grant {
  access_token: string;
  refresh_token: string;
}

async function createAgentFixture(tablePrefix?: string) {
  const harness = await createAuthD1TestHarness({ agentAccess: {}, ...(tablePrefix ? { tablePrefix } : {}) });
  const tasks: Promise<unknown>[] = [];
  const events: AuthSecurityEvent[] = [];
  let otp = "";
  const auth = createMultiUserAuth({
    agentAccess: {
      consentPage: "/consent",
      loginPage: "/sign-in",
      resourcePath: "/mcp",
      scopes: ["calendar:read", "calendar:draft"],
    },
    appName: "Agent connections test",
    authorizeEmail: () => true,
    baseURL: origin,
    cookiePrefix: "agent-connections",
    database: harness.database,
    onSecurityEvent: (event) => {
      if (event.type.startsWith("agent")) events.push(event);
    },
    secret: "agent-connections-test-secret-at-least-32-characters",
    sendVerificationOTP: (message) => {
      otp = message.otp;
      return Promise.resolve();
    },
    ...(tablePrefix ? { tablePrefix } : {}),
    waitUntil: (task) => {
      tasks.push(task);
    },
  });
  const access = auth.agentAccess;
  assert.ok(access);
  const post = (path: `/${string}`, body: Record<string, unknown>, cookie?: string) =>
    auth.handler(createAuthJsonRequest({ body, ...(cookie ? { cookie } : {}), origin, path }));

  async function signIn(email: string) {
    await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
    await Promise.all(tasks);
    const response = await post("/sign-in/email-otp", { email, otp });
    assert.equal(response.status, 200, await response.clone().text());
    const cookie = readResponseCookies(response);
    const identity = await auth.resolveSession(new Headers({ Cookie: cookie }));
    assert.ok(identity);
    return { cookie, sessionId: identity.sessionId, userId: identity.userId };
  }

  async function register(cookie: string, name: string) {
    const client = await access?.registerClient(new Headers({ Cookie: cookie }), { name, redirectURIs: [callback] });
    assert.ok(client);
    return client.clientId;
  }

  async function decide(cookie: string, clientId: string, scope: string, accept = true): Promise<URL> {
    const query = new URLSearchParams({
      client_id: clientId,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      prompt: "consent",
      redirect_uri: callback,
      resource,
      response_type: "code",
      scope,
    });
    const authorization = await auth.handler(
      new Request(`${origin}/api/auth/oauth2/authorize?${query}`, { headers: { Cookie: cookie } }),
    );
    const location = authorization.headers.get("Location");
    assert.ok(location, await authorization.clone().text());
    const signed = new URL(location, origin).search.slice(1);
    const consent = await post("/oauth2/consent", { accept, oauth_query: signed }, cookie);
    assert.equal(consent.status, 200, await consent.clone().text());
    return new URL((await consent.json<{ url: string }>()).url);
  }

  async function approve(cookie: string, clientId: string, scope: string): Promise<string> {
    const code = (await decide(cookie, clientId, scope)).searchParams.get("code");
    assert.ok(code);
    return code;
  }

  const token = (clientId: string, grant: Record<string, string>) =>
    auth.handler(
      new Request(`${origin}/api/auth/oauth2/token`, {
        body: new URLSearchParams({ client_id: clientId, resource, ...grant }),
        method: "POST",
      }),
    );
  const exchange = (clientId: string, code: string) =>
    token(clientId, { code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: callback });
  const refresh = (clientId: string, grant: Grant) =>
    token(clientId, { grant_type: "refresh_token", refresh_token: grant.refresh_token });

  async function connect(cookie: string, clientId: string, scope = "calendar:read offline_access"): Promise<Grant> {
    const response = await exchange(clientId, await approve(cookie, clientId, scope));
    assert.equal(response.status, 200, await response.clone().text());
    return response.json<Grant>();
  }

  async function status(grant: Pick<Grant, "access_token">, scope = "calendar:read"): Promise<number> {
    const request = new Request(resource, { headers: { Authorization: `Bearer ${grant.access_token}` } });
    const result = await access?.authorize(request, [scope]);
    return result instanceof Response ? result.status : 200;
  }

  return {
    access,
    approve,
    auth,
    connect,
    database: harness.database,
    decide,
    events,
    exchange,
    refresh,
    register,
    signIn,
    status,
    dispose: async () => {
      await Promise.all(tasks);
      await harness.dispose();
    },
  };
}

for (const tablePrefix of [undefined, "team"]) {
  void it(`disconnects one agent and keeps the others${tablePrefix ? " with a table prefix" : ""}`, async () => {
    const fixture = await createAgentFixture(tablePrefix);
    const { access } = fixture;
    try {
      const owner = await fixture.signIn("owner@example.com");
      const other = await fixture.signIn("other@example.com");
      const calendar = await fixture.register(owner.cookie, "Calendar agent");
      const notes = await fixture.register(owner.cookie, "Notes agent");
      const removed = await fixture.connect(owner.cookie, calendar);
      const kept = await fixture.connect(owner.cookie, notes);
      const unrelated = await fixture.connect(other.cookie, calendar);

      const listed = await access.listConnections(owner.userId);
      assert.deepEqual(
        listed
          .map(({ active, clientId, clientName, scopes }) => ({ active, clientId, clientName, scopes }))
          .sort((left, right) => left.clientName.localeCompare(right.clientName)),
        [
          {
            active: true,
            clientId: calendar,
            clientName: "Calendar agent",
            scopes: ["calendar:read", "offline_access"],
          },
          { active: true, clientId: notes, clientName: "Notes agent", scopes: ["calendar:read", "offline_access"] },
        ],
      );
      for (const connection of listed) {
        assert.ok(Number.isFinite(Date.parse(connection.connectedAt)));
        assert.ok(Number.isFinite(Date.parse(connection.lastTokenIssuedAt ?? "")));
      }

      const unfinished = await fixture.approve(owner.cookie, calendar, "calendar:read offline_access");
      assert.equal(await access.disconnectClient(owner.userId, calendar), true);
      assert.equal(await fixture.status(removed), 401);
      assert.equal((await fixture.refresh(calendar, removed)).status, 400);
      assert.equal((await fixture.exchange(calendar, unfinished)).status, 400);
      assert.equal(await fixture.status(kept), 200);
      assert.equal(await fixture.status(unrelated), 200);
      assert.deepEqual(
        (await access.listConnections(owner.userId)).map((connection) => connection.clientId),
        [notes],
      );

      const renewed = await fixture.refresh(notes, kept);
      assert.equal(renewed.status, 200, await renewed.clone().text());
      assert.equal(await fixture.status(await renewed.json<Grant>()), 200);

      assert.equal(await access.disconnectClient(owner.userId, calendar), false);
      const again = await fixture.connect(owner.cookie, calendar);
      assert.equal(await fixture.status(again), 200);
      assert.equal(await fixture.status(removed), 401);
      assert.equal(await fixture.status(kept), 200);
    } finally {
      await fixture.dispose();
    }
  });
}

void it("rejects a grant stored after its agent was disconnected, even once the agent reconnects", async () => {
  const fixture = await createAgentFixture();
  const { access, database } = fixture;
  try {
    const owner = await fixture.signIn("owner@example.com");
    const client = await fixture.register(owner.cookie, "Racing agent");
    const grant = await fixture.connect(owner.cookie, client);
    // Replay the rows a token request already in progress would store just after the disconnect commits.
    const tables = ["oauthRefreshToken", "oauthAccessToken"];
    for (const table of tables) await database.prepare(`CREATE TABLE late_${table} AS SELECT * FROM ${table}`).run();
    assert.equal(await access.disconnectClient(owner.userId, client), true);
    for (const table of tables) await database.prepare(`INSERT INTO ${table} SELECT * FROM late_${table}`).run();

    assert.equal(await fixture.status(grant), 401);
    assert.deepEqual(await access.listConnections(owner.userId), []);
    await fixture.connect(owner.cookie, client);
    assert.equal(await fixture.status(grant), 401);
    const renewed = await fixture.refresh(client, grant);
    if (renewed.ok) assert.equal(await fixture.status(await renewed.json<Grant>()), 401);
  } finally {
    await fixture.dispose();
  }
});

void it("rolls back a disconnect that cannot finish", async () => {
  const fixture = await createAgentFixture();
  const { access, database } = fixture;
  try {
    const owner = await fixture.signIn("owner@example.com");
    const client = await fixture.register(owner.cookie, "Calendar agent");
    const grant = await fixture.connect(owner.cookie, client);
    fixture.events.length = 0;
    await database
      .prepare(
        `CREATE TRIGGER rejectGeneration BEFORE INSERT ON agentGrantGeneration
         BEGIN SELECT RAISE(ABORT, 'disconnect_test_failure'); END`,
      )
      .run();
    await assert.rejects(access.disconnectClient(owner.userId, client), /disconnect_test_failure/u);
    assert.equal(await fixture.status(grant), 200);
    assert.deepEqual(fixture.events, []);
  } finally {
    await fixture.dispose();
  }
});

void it("lists what each agent can still do", async () => {
  const fixture = await createAgentFixture();
  const { access, database } = fixture;
  try {
    const owner = await fixture.signIn("owner@example.com");
    const client = await fixture.register(owner.cookie, "Calendar agent");
    await fixture.connect(owner.cookie, client, "calendar:read calendar:draft offline_access");
    await fixture.connect(owner.cookie, client, "calendar:read offline_access");
    const [wide] = await access.listConnections(owner.userId);
    assert.deepEqual([...(wide?.scopes ?? [])].sort(), ["calendar:draft", "calendar:read", "offline_access"]);

    await database.prepare("UPDATE oauthClient SET disabled = 1").run();
    assert.equal((await access.listConnections(owner.userId))[0]?.active, false);
    await database.prepare("UPDATE oauthClient SET disabled = 0").run();

    assert.equal(await fixture.auth.revokeSession(owner.userId, owner.sessionId), true);
    const [signedOut] = await access.listConnections(owner.userId);
    assert.equal(signedOut?.active, false);
    assert.equal(signedOut.lastTokenIssuedAt, null);
    assert.deepEqual(signedOut.scopes, ["calendar:read", "offline_access"]);
    assert.equal(await access.disconnectClient(owner.userId, client), true);
    assert.deepEqual(await access.listConnections(owner.userId), []);
  } finally {
    await fixture.dispose();
  }
});

void it("reports agent activity without tokens or codes", async () => {
  const fixture = await createAgentFixture();
  const { access, events } = fixture;
  try {
    const { cookie, userId } = await fixture.signIn("owner@example.com");
    const clientId = await fixture.register(cookie, "Calendar agent");
    const denied = await fixture.decide(cookie, clientId, "calendar:read", false);
    assert.equal(denied.searchParams.get("error"), "access_denied");
    const scopes = ["calendar:read", "offline_access"];
    const grant = await fixture.connect(cookie, clientId);
    assert.equal((await fixture.refresh(clientId, grant)).status, 200);
    assert.equal((await fixture.refresh(clientId, grant)).status, 400);
    const current = await fixture.connect(cookie, clientId);
    assert.equal(await fixture.status(current, "calendar:draft"), 403);
    assert.equal(await fixture.status({ access_token: "unknown" }), 401);
    assert.equal(await fixture.status({ access_token: `saa_${"a".repeat(32)}` }), 401);
    const discovery = await access.authorize(new Request(resource), ["calendar:read"]);
    assert.ok(discovery instanceof Response);
    assert.equal(await access.disconnectClient(userId, clientId), true);
    assert.equal(await access.disconnectClient(userId, clientId), false);
    await access.disconnect(userId);

    assert.deepEqual(events, [
      { clientId, type: "agent_consent_denied", userId },
      { clientId, scopes, type: "agent_connected", userId },
      { clientId, error: "invalid_grant", type: "agent_token_rejected" },
      { clientId, scopes, type: "agent_connected", userId },
      { clientId, reason: "insufficient_scope", type: "agent_request_rejected", userId },
      { reason: "token_invalid", type: "agent_request_rejected" },
      { reason: "token_invalid", type: "agent_request_rejected" },
      { clientId, type: "agent_disconnected", userId },
      { type: "agents_disconnected_all", userId },
    ]);
    const serialized = JSON.stringify(events);
    for (const secret of [grant.access_token, grant.refresh_token, current.access_token, current.refresh_token])
      assert.ok(!serialized.includes(secret));
  } finally {
    await fixture.dispose();
  }
});

void it("advertises renewal only in the authorization server metadata", async () => {
  const fixture = await createAgentFixture();
  const { access } = fixture;
  try {
    const metadata = await access.resourceMetadata().json<{ scopes_supported: string[] }>();
    assert.deepEqual(metadata.scopes_supported, ["calendar:read", "calendar:draft"]);
    const challenge = await access.authorize(new Request(resource), ["calendar:read"]);
    assert.ok(challenge instanceof Response);
    assert.match(challenge.headers.get("WWW-Authenticate") ?? "", / scope="calendar:read"$/u);
    const issuer = await access.authorizationMetadata(new Request(origin));
    const { scopes_supported: supported } = await issuer.json<{ scopes_supported: string[] }>();
    assert.ok(supported.includes("offline_access"));
  } finally {
    await fixture.dispose();
  }
});
