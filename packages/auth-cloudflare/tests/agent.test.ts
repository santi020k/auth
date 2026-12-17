import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { it } from "node:test";

import { createAuthD1TestHarness, createAuthJsonRequest, readResponseCookies } from "@santi020k/auth-testing";

import { type AuthSecurityEvent, createMultiUserAuth } from "../src/index.js";

void it("checks current app authorization when minting and using opaque agent credentials", async (context) => {
  const migration = await readFile(
    new URL("../../../../apps/playground/migrations/0003_agent_access.sql", import.meta.url),
    "utf8",
  );
  const harness = await createAuthD1TestHarness();
  const { database } = harness;
  const backgroundTasks: Promise<void>[] = [];
  try {
    await database.batch(
      migration
        .split(";")
        .map((statement) => statement.trim())
        .filter(Boolean)
        .map((statement) => database.prepare(statement)),
    );
    const origin = "http://localhost:8787";
    const email = "owner@example.com";
    const resource = `${origin}/mcp`;
    const callback = "https://client.example/callback";
    const scope = "calendar:read";
    const verifier = "v".repeat(43);
    const lockouts: AuthSecurityEvent[] = [];
    let allowed = true;
    let otp = "";
    const auth = createMultiUserAuth({
      agentAccess: {
        consentPage: "/consent",
        loginPage: "/sign-in",
        resourcePath: "/mcp",
        scopes: [scope],
      },
      appName: "Agent test",
      authorizeEmail: () => allowed,
      baseURL: origin,
      cookiePrefix: "agent-test",
      database,
      onSecurityEvent: (event) => {
        if (event.type === "emergency_lockout") lockouts.push(event);
      },
      secret: "agent-integration-test-secret-at-least-32-characters",
      sendVerificationOTP: (message) => {
        otp = message.otp;
        return Promise.resolve();
      },
      waitUntil: (task) => {
        backgroundTasks.push(task);
      },
    });
    const access = auth.agentAccess;
    assert.ok(access);
    const json = (path: `/${string}`, body: Record<string, unknown>, cookie?: string) =>
      auth.handler(createAuthJsonRequest({ body, ...(cookie ? { cookie } : {}), origin, path }));

    const sent = await json("/email-otp/send-verification-otp", { email, type: "sign-in" });
    assert.equal(sent.status, 200);
    await Promise.all(backgroundTasks);
    const signedIn = await json("/sign-in/email-otp", { email, otp });
    assert.equal(signedIn.status, 200, await signedIn.clone().text());
    const cookie = readResponseCookies(signedIn);
    const identity = await auth.resolveSession(new Headers({ Cookie: cookie }));
    assert.ok(identity);

    const { clientId } = await access.registerClient(new Headers({ Cookie: cookie }), {
      name: "Test calendar client",
      redirectURIs: [callback],
    });
    const params = new URLSearchParams({
      client_id: clientId,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      redirect_uri: callback,
      resource,
      response_type: "code",
      scope: `${scope} offline_access`,
    });

    async function consentFor(client: string, redirect: string) {
      const request = new URLSearchParams({ ...Object.fromEntries(params), client_id: client, redirect_uri: redirect });
      const authorization = await auth.handler(
        new Request(`${origin}/api/auth/oauth2/authorize?${request}`, { headers: { Cookie: cookie } }),
      );
      const location = authorization.headers.get("Location");
      assert.ok(location, await authorization.clone().text());
      return access?.resolveConsent(new URL(location, origin).search.slice(1));
    }

    assert.deepEqual(await consentFor(clientId, callback), {
      callback: "https://client.example",
      callbackSource: "https://client.example",
      clientName: "Test calendar client",
      scopes: [scope, "offline_access"],
      selfRegistered: false,
    });
    const nativeCallbacks = ["com.example.calendar:/oauth/callback", "calendar-app://example.calendar/oauth/callback"];
    const native = await access.registerClient(new Headers({ Cookie: cookie }), {
      name: "Native calendar client",
      native: true,
      redirectURIs: nativeCallbacks,
    });
    const nativeConsents = await Promise.all(nativeCallbacks.map((redirect) => consentFor(native.clientId, redirect)));
    assert.deepEqual(
      nativeConsents.map((consent) => [consent?.callback, consent?.callbackSource]),
      [
        ["com.example.calendar:/oauth/callback", "com.example.calendar:"],
        ["calendar-app://example.calendar/oauth/callback", "calendar-app:"],
      ],
    );
    // A client that registered without a signed-in user (only possible with allowPublicRegistration) has no owner.
    await database.prepare('UPDATE "oauthClient" SET "userId" = NULL WHERE "clientId" = ?').bind(native.clientId).run();
    assert.equal((await consentFor(native.clientId, nativeCallbacks[0] ?? ""))?.selfRegistered, true);

    async function approve(): Promise<string> {
      const authorization = await auth.handler(
        new Request(`${origin}/api/auth/oauth2/authorize?${params}`, { headers: { Cookie: cookie } }),
      );
      const location = authorization.headers.get("Location");
      assert.ok(location, await authorization.clone().text());
      const query = new URL(location, origin).search.slice(1);
      const consent = await json("/oauth2/consent", { accept: true, oauth_query: query }, cookie);
      assert.equal(consent.status, 200, await consent.clone().text());
      const { url } = await consent.json<{ url: string }>();
      const code = new URL(url).searchParams.get("code");
      assert.ok(code);
      return code;
    }

    const token = (grant: Record<string, string>) =>
      auth.handler(
        new Request(`${origin}/api/auth/oauth2/token`, {
          body: new URLSearchParams({ client_id: clientId, resource, ...grant }),
          method: "POST",
        }),
      );
    const exchange = (code: string) =>
      token({ code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: callback });

    const disconnected = await approve();
    await access.disconnect(identity.userId);
    assert.equal((await exchange(disconnected)).status, 400);

    const minted = await exchange(await approve());
    assert.equal(minted.status, 200, await minted.clone().text());
    const grant = await minted.json<{ access_token: string; refresh_token: string }>();
    const toolRequest = new Request(resource, { headers: { Authorization: `Bearer ${grant.access_token}` } });
    const refresh = () => token({ grant_type: "refresh_token", refresh_token: grant.refresh_token });
    assert.ok(!((await access.authorize(toolRequest, [scope])) instanceof Response));

    allowed = false;
    const useDenied = await access.authorize(toolRequest, [scope]);
    assert.ok(useDenied instanceof Response);
    assert.equal(useDenied.status, 401);
    const refreshDenied = await refresh();
    assert.equal(refreshDenied.status, 400);
    assert.deepEqual(await refreshDenied.json(), { error: "invalid_grant" });

    allowed = true;
    const refreshed = await refresh();
    assert.equal(refreshed.status, 200, await refreshed.clone().text());

    await context.test("emergency lockout commits session and grant revocation together", async () => {
      const current = await refreshed.json<{ access_token: string }>();
      const request = new Request(resource, { headers: { Authorization: `Bearer ${current.access_token}` } });
      const headers = new Headers({ Cookie: cookie });
      for (const table of ["oauthConsent", "session"]) {
        await database
          .prepare(
            `CREATE TRIGGER rejectLockout BEFORE DELETE ON "${table}"
             BEGIN SELECT RAISE(ABORT, 'lockout_test_failure'); END`,
          )
          .run();
        await assert.rejects(auth.emergencyLockout(identity.userId), /lockout_test_failure/u);
        assert.deepEqual(lockouts, []);
        assert.ok(await auth.resolveSession(headers));
        assert.ok(!((await access.authorize(request, [scope])) instanceof Response));
        await database.prepare("DROP TRIGGER rejectLockout").run();
      }

      assert.equal(await auth.emergencyLockout(identity.userId), 1);
      assert.deepEqual(lockouts, [
        {
          removedPasskeys: 0,
          removedProviderAccounts: 0,
          revokedSessions: 1,
          type: "emergency_lockout",
          userId: identity.userId,
        },
      ]);
      assert.equal(await auth.resolveSession(headers), null);
      const denied = await access.authorize(request, [scope]);
      assert.ok(denied instanceof Response);
      assert.equal(denied.status, 401);
    });
  } finally {
    await Promise.all(backgroundTasks);
    await harness.dispose();
  }
});
