import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, describe, it } from "node:test";

import type { D1Database } from "@cloudflare/workers-types";
import { type AuthD1TestHarness, createAuthD1TestHarness, readResponseCookies } from "@santi020k/auth-testing";
import { Hono } from "hono";

import {
  type AuthSecurityEvent,
  createMultiUserAuth,
  createOwnerAuth,
  type OwnerAuthInstance,
  type OwnerAuthOptions,
} from "../src/index.js";

const origin = "http://127.0.0.1:8787";
const ownerEmail = "owner@example.com";
interface DeliveredCode {
  email: string;
  otp: string;
}

let auth: OwnerAuthInstance;
let app: Hono;
let database: D1Database;
let deliveredCode: DeliveredCode | null = null;
let harness: AuthD1TestHarness | undefined;
let requestIpSuffix = 1;
const backgroundTasks: Promise<void>[] = [];

function waitUntilForTest(task: Promise<void>): void {
  backgroundTasks.push(task);
}

function authRequest(path: string, body: Record<string, unknown>): Request {
  requestIpSuffix += 1;
  return new Request(`${origin}/api/auth${path}`, {
    body: JSON.stringify(body),
    headers: {
      "CF-Connecting-IP": `127.0.0.${requestIpSuffix}`,
      "Content-Type": "application/json",
      Origin: origin,
    },
    method: "POST",
  });
}

async function drainBackgroundTasks(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 10);
  });
}

async function waitForBackgroundEffect(effectOccurred: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (effectOccurred()) return;
    await drainBackgroundTasks();
  }
  assert.fail("Timed out waiting for the background authentication effect");
}

before(async () => {
  harness = await createAuthD1TestHarness({ databaseName: "auth-integration-test" });
  database = harness.database;
  auth = createOwnerAuth({
    appName: "Owner auth integration test",
    baseURL: origin,
    cookiePrefix: "integration-owner",
    database,
    ownerEmail,
    secret: "integration-test-secret-that-is-at-least-32-characters",
    sendVerificationOTP: (email) => {
      deliveredCode = email;
      return Promise.resolve();
    },
    waitUntil: waitUntilForTest,
  });
  app = new Hono();
  app.all("/api/auth/*", (context) => auth.handler(context.req.raw));
});

after(async () => {
  await Promise.all(backgroundTasks);
  await harness?.dispose();
});

void describe("Cloudflare D1 integration", () => {
  void it("uses the same table prefix contract as the migration package", async () => {
    const prefixedHarness = await createAuthD1TestHarness({ tablePrefix: "isolated" });
    try {
      let otp = "";
      const prefixedAuth = createOwnerAuth({
        appName: "Prefixed auth integration test",
        baseURL: origin,
        cookiePrefix: "integration-prefixed",
        database: prefixedHarness.database,
        ownerEmail,
        secret: "integration-test-secret-that-is-at-least-32-characters",
        sendVerificationOTP: (email) => {
          otp = email.otp;
          return Promise.resolve();
        },
        tablePrefix: "isolated",
        waitUntil: waitUntilForTest,
      });
      const send = await prefixedAuth.handler(
        authRequest("/email-otp/send-verification-otp", { email: ownerEmail, type: "sign-in" }),
      );
      assert.equal(send.status, 200);
      await waitForBackgroundEffect(() => otp !== "");
      assert.match(otp, /^\d{6}$/u);
      const signIn = await prefixedAuth.handler(authRequest("/sign-in/email-otp", { email: ownerEmail, otp }));
      assert.equal(signIn.status, 200, await signIn.clone().text());
      const stored = await prefixedHarness.database
        .prepare("SELECT email FROM isolated_user")
        .first<{ email: string }>();
      assert.deepEqual(stored, { email: ownerEmail });
    } finally {
      await prefixedHarness.dispose();
    }
  });

  void it("signs in the owner through a hashed email OTP and resolves the session", async () => {
    const sendResponse = await app.request(
      authRequest("/email-otp/send-verification-otp", {
        email: ownerEmail,
        type: "sign-in",
      }),
    );
    assert.equal(sendResponse.status, 200);
    await waitForBackgroundEffect(() => deliveredCode !== null);
    assert.ok(deliveredCode);
    const code = deliveredCode.otp;
    assert.match(code, /^\d{6}$/u);

    const verification = await database
      .prepare("SELECT value FROM verification WHERE identifier = ? ORDER BY createdAt DESC LIMIT 1")
      .bind(`sign-in-otp-${ownerEmail}`)
      .first<{ value: string }>();
    assert.ok(verification);
    const digest = createHmac("sha256", "integration-test-secret-that-is-at-least-32-characters")
      .update(`santi-auth/email-otp/v1\0${code}`)
      .digest("base64");
    assert.equal(verification.value.split(":")[0], digest);

    const signInResponse = await app.request(authRequest("/sign-in/email-otp", { email: ownerEmail, otp: code }));
    assert.equal(signInResponse.status, 200, await signInResponse.clone().text());
    const cookie = readResponseCookies(signInResponse);

    const session = await auth.resolveSession(new Headers({ Cookie: cookie }));
    assert.ok(session);
    assert.equal(session.email, ownerEmail);
    assert.match(session.userId, /^[A-Za-z0-9_-]{20,}$/u);
    assert.equal(Number.isNaN(Date.parse(session.authenticatedAt)), false);
    assert.equal(Number.isNaN(Date.parse(session.expiresAt)), false);
    assert.ok(Date.parse(session.expiresAt) > Date.parse(session.authenticatedAt));

    const user = await database
      .prepare("SELECT email, emailVerified FROM user WHERE id = ?")
      .bind(session.userId)
      .first<{ email: string; emailVerified: number }>();
    assert.deepEqual(user, { email: ownerEmail, emailVerified: 1 });
    const rateLimit = await database.prepare("SELECT COUNT(*) AS total FROM rateLimit").first<{ total: number }>();
    assert.ok(rateLimit && rateLimit.total > 0);
  });

  void it("does not persist or deliver an OTP for another email", async () => {
    deliveredCode = null;
    const response = await app.request(
      authRequest("/email-otp/send-verification-otp", {
        email: "not-the-owner@example.com",
        type: "sign-in",
      }),
    );
    assert.equal(response.status, 200);
    assert.equal(deliveredCode, null);
    const row = await database
      .prepare("SELECT id FROM verification WHERE identifier = ?")
      .bind("sign-in-otp-not-the-owner@example.com")
      .first();
    assert.equal(row, null);
  });

  void it("keeps authorized and rejected email requests indistinguishable when delivery fails", async () => {
    const events: AuthSecurityEvent[] = [];
    const tasks: Promise<void>[] = [];
    const failingAuth = createOwnerAuth({
      appName: "Failing delivery integration test",
      baseURL: origin,
      cookiePrefix: "integration-failing-delivery",
      database,
      onSecurityEvent: (event) => {
        events.push(event);
      },
      ownerEmail: "delivery-owner@example.com",
      secret: "integration-test-secret-that-is-at-least-32-characters",
      sendVerificationOTP: () => Promise.reject(new Error("provider unavailable")),
      waitUntil: (task) => {
        tasks.push(task);
      },
    });

    const approved = await failingAuth.handler(
      authRequest("/email-otp/send-verification-otp", {
        email: "delivery-owner@example.com",
        type: "sign-in",
      }),
    );
    const rejected = await failingAuth.handler(
      authRequest("/email-otp/send-verification-otp", {
        email: "rejected-delivery@example.com",
        type: "sign-in",
      }),
    );

    assert.equal(approved.status, 200);
    assert.equal(rejected.status, 200);
    assert.deepEqual(await approved.json(), { success: true });
    assert.deepEqual(await rejected.json(), { success: true });
    await Promise.all(tasks);
    assert.ok(events.some((event) => event.type === "email_otp_delivery_failed"));
    assert.ok(events.some((event) => event.type === "email_otp_delivery_suppressed"));
  });

  void it("reports an issuance failure without exposing the membership lookup or its error", async () => {
    const events: AuthSecurityEvent[] = [];
    const tasks: Promise<void>[] = [];
    let checked = false;
    let sent = false;
    const unavailable = createMultiUserAuth({
      appName: "Admission failure integration test",
      authorizeEmail: () => {
        checked = true;
        throw new Error("private membership lookup failure");
      },
      baseURL: origin,
      cookiePrefix: "integration-admission-failure",
      database,
      onSecurityEvent: (event) => {
        events.push(event);
      },
      secret: "integration-test-secret-that-is-at-least-32-characters",
      sendVerificationOTP: () => {
        sent = true;
        return Promise.resolve();
      },
      waitUntil: (task) => {
        tasks.push(task);
      },
    });
    const response = await unavailable.handler(
      authRequest("/email-otp/send-verification-otp", { email: ownerEmail, type: "sign-in" }),
    );
    assert.equal(checked, false);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
    await Promise.all(tasks);
    assert.equal(checked, true);
    assert.equal(sent, false);
    assert.deepEqual(events, [{ type: "email_otp_issuance_failed" }]);
  });

  void it("reports a verification server error without changing the public invalid-code response", async () => {
    const fixture = await createAuthD1TestHarness({ tablePrefix: "offline" });
    const events: AuthSecurityEvent[] = [];
    const tasks: Promise<void>[] = [];
    try {
      const instance = createOwnerAuth({
        appName: "Verification error integration test",
        baseURL: origin,
        cookiePrefix: "integration-verification-failure",
        database: fixture.database,
        ownerEmail,
        secret: "integration-test-secret-that-is-at-least-32-characters",
        sendVerificationOTP: () => Promise.resolve(),
        tablePrefix: "offline",
        onSecurityEvent: (event) => {
          events.push(event);
        },
        waitUntil: (task) => {
          tasks.push(task);
        },
      });
      const verify = async () => {
        const response = await instance.handler(
          authRequest("/sign-in/email-otp", { email: ownerEmail, otp: "000000" }),
        );
        assert.equal(response.headers.get("Set-Cookie"), null);
        await Promise.all(tasks.splice(0));
        return { body: await response.json(), status: response.status };
      };
      const invalid = await verify();
      assert.deepEqual(invalid, { body: { code: "INVALID_OTP", message: "Invalid OTP" }, status: 400 });
      assert.deepEqual(events, []);
      await fixture.database.prepare('ALTER TABLE "offline_verification" RENAME TO "offline_unavailable"').run();
      assert.deepEqual(await verify(), invalid);
      assert.deepEqual(events, [{ type: "email_otp_verification_error" }]);
    } finally {
      await Promise.all(tasks);
      await fixture.dispose();
    }
  });

  void it("answers approved and unapproved addresses identically on every email-code route", async () => {
    const isolatedHarness = await createAuthD1TestHarness();
    let statements = 0;
    const countingDatabase = new Proxy(isolatedHarness.database, {
      get(target, property, receiver) {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if (property === "prepare" || property === "exec") statements += 1;
          return Reflect.apply(value, target, args) as unknown;
        };
      },
    });
    const approvedEmail = "enumeration-owner@example.com";
    const unknownEmail = "enumeration-unknown@example.com";
    const tasks: Promise<void>[] = [];
    let otp = "";
    try {
      const isolatedAuth = createOwnerAuth({
        appName: "Enumeration integration test",
        baseURL: origin,
        cookiePrefix: "integration-enumeration",
        database: countingDatabase,
        ownerEmail: approvedEmail,
        secret: "integration-test-secret-that-is-at-least-32-characters",
        sendVerificationOTP: (delivery) => {
          otp = delivery.otp;
          return Promise.resolve();
        },
        waitUntil: (task) => {
          tasks.push(task);
        },
      });
      const observe = async (
        path: string,
        body: Record<string, unknown>,
      ): Promise<{ body: string; statements: number; status: number; type: string | null }> => {
        const before = statements;
        const response = await isolatedAuth.handler(authRequest(path, body));
        // Count only the work done before answering; deferred work starts on a later task.
        const answeredAfter = statements - before;
        return {
          body: await response.text(),
          statements: answeredAfter,
          status: response.status,
          type: response.headers.get("Content-Type"),
        };
      };
      const settle = async (): Promise<void> => {
        while (tasks.length > 0) await Promise.all(tasks.splice(0));
      };
      const compare = async (path: string, body: Record<string, unknown>, label: string) => {
        const approved = await observe(path, { ...body, email: approvedEmail });
        await settle();
        const unknown = await observe(path, { ...body, email: unknownEmail });
        await settle();
        assert.deepEqual(approved, unknown, `${label}: ${path}`);
        return approved;
      };

      for (const path of [
        "/email-otp/check-verification-otp",
        "/email-otp/verify-email",
        "/email-otp/request-password-reset",
        "/forget-password/email-otp",
        "/email-otp/reset-password",
        "/email-otp/request-email-change",
        "/email-otp/change-email",
      ]) {
        const unused = await compare(path, { newEmail: "next@example.com", otp: "123456", password: "x" }, "unused");
        assert.equal(unused.status, 404, path);
      }

      const sent = await compare("/email-otp/send-verification-otp", { type: "sign-in" }, "send before work");
      assert.equal(sent.status, 200);
      assert.deepEqual(JSON.parse(sent.body), { success: true });
      assert.match(otp, /^\d{6}$/u);

      const wrongCode = otp === "000000" ? "111111" : "000000";
      for (let attempt = 1; attempt <= 7; attempt += 1) {
        const failed = await observe("/sign-in/email-otp", { email: approvedEmail, otp: wrongCode });
        const unknown = await observe("/sign-in/email-otp", { email: unknownEmail, otp: wrongCode });
        assert.deepEqual(
          { body: failed.body, status: failed.status, type: failed.type },
          { body: unknown.body, status: unknown.status, type: unknown.type },
          `sign-in attempt ${attempt}`,
        );
        assert.equal(failed.status, 400);
        assert.deepEqual(JSON.parse(failed.body), { code: "INVALID_OTP", message: "Invalid OTP" });
      }

      const noPendingCode = await compare("/sign-in/email-otp", { otp: wrongCode }, "sign-in without a code");
      assert.equal(noPendingCode.status, 400);
    } finally {
      await Promise.all(tasks);
      await isolatedHarness.dispose();
    }
  });

  void it("keeps approved and rejected code requests indistinguishable when rate limited", async () => {
    const limitedAuth = createOwnerAuth({
      appName: "Rate-limit enumeration integration test",
      baseURL: origin,
      cookiePrefix: "integration-rate-enumeration",
      database,
      emailOtpRateLimit: { max: 1, window: 600 },
      ownerEmail: "rate-owner@example.com",
      secret: "integration-test-secret-that-is-at-least-32-characters",
      sendVerificationOTP: () => Promise.resolve(),
      waitUntil: waitUntilForTest,
    });
    const requestCode = (email: string): Request =>
      new Request(`${origin}/api/auth/email-otp/send-verification-otp`, {
        body: JSON.stringify({ email, type: "sign-in" }),
        headers: {
          "CF-Connecting-IP": "127.0.0.200",
          "Content-Type": "application/json",
          Origin: origin,
        },
        method: "POST",
      });

    const responses = await Promise.all([
      limitedAuth.handler(requestCode("rate-owner@example.com")),
      limitedAuth.handler(requestCode("rate-owner@example.com")),
      limitedAuth.handler(requestCode("rejected-rate@example.com")),
      limitedAuth.handler(requestCode("rejected-rate@example.com")),
    ]);
    for (const response of responses) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { success: true });
    }
  });

  void it("returns exact credentialed CORS headers on split-origin responses", async () => {
    const splitAuth = createOwnerAuth({
      appName: "Split-origin integration test",
      baseURL: origin,
      browserOrigin: "http://localhost:4321",
      cookiePrefix: "integration-split-origin",
      database,
      ownerEmail,
      secret: "integration-test-secret-that-is-at-least-32-characters",
      sendVerificationOTP: () => Promise.resolve(),
      waitUntil: waitUntilForTest,
    });
    const request = new Request(`${origin}/api/auth/get-session`, {
      headers: { Origin: "http://localhost:4321" },
    });
    const response = await splitAuth.handler(request);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "http://localhost:4321");
    assert.equal(response.headers.get("Access-Control-Allow-Credentials"), "true");
    assert.equal(response.headers.get("Vary"), "Origin");
  });

  void it("fails closed when Turnstile is enabled and the browser omits its token", async () => {
    let delivered = false;
    const protectedAuth = createOwnerAuth({
      appName: "Turnstile auth integration test",
      baseURL: origin,
      cookiePrefix: "integration-turnstile",
      database,
      ownerEmail,
      secret: "integration-test-secret-that-is-at-least-32-characters",
      sendVerificationOTP: () => {
        delivered = true;
        return Promise.resolve();
      },
      turnstile: { secretKey: "turnstile-test-secret-at-least-20-characters" },
      waitUntil: waitUntilForTest,
    });
    const request = authRequest("/email-otp/send-verification-otp", { email: ownerEmail, type: "sign-in" });
    request.headers.set("CF-Connecting-IP", "127.0.0.99");
    const response = await protectedAuth.handler(request);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
    assert.equal(delivered, false);
  });

  void it("signs in multiple application-approved identities and applies revocation to existing sessions", async () => {
    const approvedEmails = new Set(["first@example.com", "second@example.com"]);
    const deliveredCodes = new Map<string, string>();
    const multiUserAuth = createMultiUserAuth({
      appName: "Multi-user auth integration test",
      authorizeEmail: (email) => approvedEmails.has(email),
      baseURL: origin,
      cookiePrefix: "integration-members",
      database,
      secret: "integration-test-secret-that-is-at-least-32-characters",
      sendVerificationOTP: ({ email, otp }) => {
        deliveredCodes.set(email, otp);
        return Promise.resolve();
      },
      waitUntil: waitUntilForTest,
    });
    const multiUserApp = new Hono();
    multiUserApp.all("/api/auth/*", (context) => multiUserAuth.handler(context.req.raw));

    async function signIn(email: string): Promise<string> {
      const sendResponse = await multiUserApp.request(
        authRequest("/email-otp/send-verification-otp", { email, type: "sign-in" }),
      );
      assert.equal(sendResponse.status, 200);
      await waitForBackgroundEffect(() => deliveredCodes.has(email));
      const otp = deliveredCodes.get(email);
      assert.ok(otp);
      const signInResponse = await multiUserApp.request(authRequest("/sign-in/email-otp", { email, otp }));
      assert.equal(signInResponse.status, 200, await signInResponse.clone().text());
      return readResponseCookies(signInResponse);
    }

    const firstCookie = await signIn("first@example.com");
    const secondCookie = await signIn("second@example.com");
    assert.equal(
      (await multiUserAuth.resolveSession(new Headers({ Cookie: firstCookie })))?.email,
      "first@example.com",
    );
    assert.equal(
      (await multiUserAuth.resolveSession(new Headers({ Cookie: secondCookie })))?.email,
      "second@example.com",
    );

    const users = await database
      .prepare("SELECT COUNT(*) AS total FROM user WHERE email IN (?, ?)")
      .bind("first@example.com", "second@example.com")
      .first<{ total: number }>();
    assert.deepEqual(users, { total: 2 });

    approvedEmails.delete("first@example.com");
    assert.equal(await multiUserAuth.resolveSession(new Headers({ Cookie: firstCookie })), null);
    const rawSessionResponse = await multiUserAuth.handler(
      new Request(`${origin}/api/auth/get-session`, {
        headers: { Cookie: firstCookie, Origin: origin },
      }),
    );
    assert.equal(rawSessionResponse.status, 401);
    assert.deepEqual(await rawSessionResponse.json(), {
      code: "invalid_credentials",
      message: "invalid_credentials",
    });
    assert.equal(
      (await multiUserAuth.resolveSession(new Headers({ Cookie: secondCookie })))?.email,
      "second@example.com",
    );
  });

  void it("does not deliver or persist a code for an identity rejected by the consumer", async () => {
    let deliveryCount = 0;
    const multiUserAuth = createMultiUserAuth({
      appName: "Multi-user auth integration test",
      authorizeEmail: (email) => email === "approved@example.com",
      baseURL: origin,
      cookiePrefix: "integration-allowlist",
      database,
      secret: "integration-test-secret-that-is-at-least-32-characters",
      sendVerificationOTP: () => {
        deliveryCount += 1;
        return Promise.resolve();
      },
      waitUntil: waitUntilForTest,
    });
    const multiUserApp = new Hono();
    multiUserApp.all("/api/auth/*", (context) => multiUserAuth.handler(context.req.raw));

    const response = await multiUserApp.request(
      authRequest("/email-otp/send-verification-otp", {
        email: "rejected@example.com",
        type: "sign-in",
      }),
    );
    assert.equal(response.status, 200);
    assert.equal(deliveryCount, 0);
    const row = await database
      .prepare("SELECT id FROM verification WHERE identifier = ?")
      .bind("sign-in-otp-rejected@example.com")
      .first();
    assert.equal(row, null);
  });

  void it("bounds unauthorized-email requests even though Better Auth's own rate limiter never sees them", async () => {
    // Better Auth's rate limiter lives inside auth.handler, which this package deliberately
    // never calls for a request rejected over an unauthorized email (so no OTP row is ever
    // created for an address that will never receive one). Without an independent limit for
    // that rejection path, authorizeEmail — a D1 lookup for multi-user consumers — could be
    // invoked without bound.
    const isolatedHarness = await createAuthD1TestHarness({ tablePrefix: "denial" });
    const events: AuthSecurityEvent[] = [];
    try {
      const floodAuth = createOwnerAuth({
        appName: "Flood guard integration test",
        baseURL: origin,
        cookiePrefix: "integration-denial",
        database: isolatedHarness.database,
        onSecurityEvent: (event) => {
          events.push(event);
        },
        ownerEmail,
        secret: "integration-test-secret-that-is-at-least-32-characters",
        sendVerificationOTP: () => Promise.resolve(),
        tablePrefix: "denial",
        waitUntil: waitUntilForTest,
      });

      const limitedRequest = (path: string) =>
        new Request(`${origin}/api/auth${path}`, {
          body: JSON.stringify({ email: "not-the-owner@example.com", type: "sign-in", otp: "123456" }),
          headers: { "CF-Connecting-IP": "203.0.113.9", "Content-Type": "application/json", Origin: origin },
          method: "POST",
        });

      const before = await isolatedHarness.database.prepare("SELECT COUNT(*) AS count FROM denial_rateLimit").first();
      const unknown = await floodAuth.handler(authRequest("/unknown", {}));
      assert.equal(unknown.status, 404);
      assert.deepEqual(
        await isolatedHarness.database.prepare("SELECT COUNT(*) AS count FROM denial_rateLimit").first(),
        before,
      );

      for (const path of ["/email-otp/send-verification-otp", "/sign-in/email-otp"]) {
        for (let attempt = 1; attempt <= 20; attempt += 1) {
          const response = await floodAuth.handler(limitedRequest(path));
          assert.equal(response.status, path === "/sign-in/email-otp" ? 400 : 200, `${path} attempt ${attempt}`);
        }
        const limited = await floodAuth.handler(limitedRequest(path));
        assert.equal(limited.status, 429);
        assert.equal(limited.headers.get("Retry-After"), "60");
        assert.deepEqual(await limited.json(), { code: "request_rate_limited", message: "request_rate_limited" });
      }
      assert.ok(events.some((event) => event.type === "request_rate_limited"));

      const otherIpRequest = new Request(`${origin}/api/auth/email-otp/send-verification-otp`, {
        body: JSON.stringify({ email: "not-the-owner@example.com", type: "sign-in" }),
        headers: { "CF-Connecting-IP": "198.51.100.4", "Content-Type": "application/json", Origin: origin },
        method: "POST",
      });
      assert.equal((await floodAuth.handler(otherIpRequest)).status, 200);
    } finally {
      await isolatedHarness.dispose();
    }
  });

  void it("prunes expired rate-limit rows through explicit consumer-owned maintenance", async () => {
    const isolatedHarness = await createAuthD1TestHarness({ tablePrefix: "retention" });
    try {
      const retentionAuth = createOwnerAuth({
        appName: "Rate-limit retention integration test",
        baseURL: origin,
        cookiePrefix: "integration-retention",
        database: isolatedHarness.database,
        ownerEmail,
        secret: "integration-test-secret-that-is-at-least-32-characters",
        sendVerificationOTP: () => Promise.resolve(),
        tablePrefix: "retention",
        waitUntil: waitUntilForTest,
      });
      const now = Date.parse("2026-09-26T00:00:00Z");
      await isolatedHarness.database
        .prepare(
          'INSERT INTO "retention_rateLimit" ("id", "key", "count", "lastRequest") VALUES (?, ?, ?, ?), (?, ?, ?, ?)',
        )
        .bind(
          "stale",
          "pre-auth:stale",
          1,
          now - 2 * 24 * 60 * 60 * 1000,
          "fresh",
          "pre-auth:fresh",
          1,
          now - 60 * 60 * 1000,
        )
        .run();

      assert.equal(await retentionAuth.pruneRateLimits({ now }), 1);
      const remaining = await isolatedHarness.database
        .prepare('SELECT "key" FROM "retention_rateLimit" ORDER BY "key"')
        .all<{ key: string }>();
      assert.deepEqual(remaining.results, [{ key: "pre-auth:fresh" }]);
      await assert.rejects(
        retentionAuth.pruneRateLimits({ now, retentionSeconds: 0 }),
        /auth_rate_limit_retention_invalid/u,
      );
    } finally {
      await isolatedHarness.dispose();
    }
  });

  void it("lists only active safe session summaries and supports scoped revocation and lockout", async () => {
    const isolatedHarness = await createAuthD1TestHarness({ tablePrefix: "managed" });
    const events: AuthSecurityEvent[] = [];
    let otp = "";
    try {
      const managedAuth = createOwnerAuth({
        appName: "Managed sessions integration test",
        baseURL: origin,
        cookiePrefix: "integration-managed",
        database: isolatedHarness.database,
        onSecurityEvent: (event) => {
          events.push(event);
        },
        ownerEmail,
        secret: "integration-test-secret-that-is-at-least-32-characters",
        sendVerificationOTP: (message) => {
          otp = message.otp;
          return Promise.resolve();
        },
        tablePrefix: "managed",
        waitUntil: waitUntilForTest,
      });

      const suppressed = await managedAuth.handler(
        authRequest("/email-otp/send-verification-otp", { email: "unknown@example.com", type: "sign-in" }),
      );
      assert.equal(suppressed.status, 200);
      const blockedOrigin = await managedAuth.handler(
        new Request(`${origin}/api/auth/sign-in/email-otp`, {
          body: JSON.stringify({ email: ownerEmail, otp: "123456" }),
          headers: { "Content-Type": "application/json", Origin: "https://attacker.example" },
          method: "POST",
        }),
      );
      assert.equal(blockedOrigin.status, 403);

      async function signIn(): Promise<{ cookie: string; sessionId: string; userId: string }> {
        otp = "";
        const sendResponse = await managedAuth.handler(
          authRequest("/email-otp/send-verification-otp", { email: ownerEmail, type: "sign-in" }),
        );
        assert.equal(sendResponse.status, 200);
        await waitForBackgroundEffect(() => otp !== "");
        const signInResponse = await managedAuth.handler(authRequest("/sign-in/email-otp", { email: ownerEmail, otp }));
        assert.equal(signInResponse.status, 200, await signInResponse.clone().text());
        const cookie = readResponseCookies(signInResponse);
        const identity = await managedAuth.resolveSession(new Headers({ Cookie: cookie }));
        assert.ok(identity);
        return { cookie, sessionId: identity.sessionId, userId: identity.userId };
      }

      const first = await signIn();
      await isolatedHarness.database
        .prepare(
          'INSERT INTO "managed_session" ("id", "userId", "token", "expiresAt", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind("expired-session", first.userId, "expired-token", Date.now() - 1, Date.now() - 2, Date.now() - 2)
        .run();

      const sessions = await managedAuth.listSessions(first.userId);
      assert.equal(sessions.length, 1);
      const listedSession = sessions[0];
      assert.ok(listedSession);
      assert.equal(listedSession.id, first.sessionId);
      assert.match(listedSession.createdAt, /^\d{4}-\d{2}-\d{2}T/u);
      assert.equal(Object.hasOwn(listedSession, "token"), false);
      assert.equal(await managedAuth.revokeSession("another-user", first.sessionId), false);
      assert.equal(await managedAuth.revokeSession(first.userId, first.sessionId), true);
      assert.equal(await managedAuth.resolveSession(new Headers({ Cookie: first.cookie })), null);

      const second = await signIn();
      assert.equal(await managedAuth.revokeAllSessions(second.userId), 2);
      assert.equal(await managedAuth.resolveSession(new Headers({ Cookie: second.cookie })), null);

      const third = await signIn();
      assert.equal(await managedAuth.emergencyLockout(third.userId), 1);
      assert.equal(await managedAuth.resolveSession(new Headers({ Cookie: third.cookie })), null);
      assert.ok(events.some((event) => event.type === "session_created"));
      assert.ok(events.some((event) => event.type === "session_revoked"));
      assert.ok(events.some((event) => event.type === "sessions_revoked_all"));
      assert.ok(events.some((event) => event.type === "emergency_lockout"));
      assert.ok(events.some((event) => event.type === "email_otp_delivery_suppressed"));
      assert.ok(events.some((event) => event.type === "request_origin_rejected"));
    } finally {
      await isolatedHarness.dispose();
    }
  });
});

void describe("per-address, per-network, and request-size protections", () => {
  const testSecret = "integration-test-secret-that-is-at-least-32-characters";

  async function createProtectedAuth(
    tablePrefix: string,
    overrides: Pick<OwnerAuthOptions, "emailAddressRateLimit" | "emailOtpAttemptLimit" | "magicLink"> = {},
  ): Promise<{
    delivered: string[];
    events: AuthSecurityEvent[];
    harness: AuthD1TestHarness;
    instance: OwnerAuthInstance;
  }> {
    const isolatedHarness = await createAuthD1TestHarness({ tablePrefix });
    const delivered: string[] = [];
    const events: AuthSecurityEvent[] = [];
    const instance = createOwnerAuth({
      appName: "Protection integration test",
      baseURL: origin,
      cookiePrefix: `integration-${tablePrefix}`,
      database: isolatedHarness.database,
      onSecurityEvent: (event) => {
        events.push(event);
      },
      ownerEmail,
      secret: testSecret,
      sendVerificationOTP: ({ otp }) => {
        delivered.push(otp);
        return Promise.resolve();
      },
      tablePrefix,
      waitUntil: waitUntilForTest,
      ...overrides,
    });
    return { delivered, events, harness: isolatedHarness, instance };
  }

  async function requestCode(instance: OwnerAuthInstance, delivered: string[]): Promise<string> {
    const count = delivered.length;
    const response = await instance.handler(
      authRequest("/email-otp/send-verification-otp", { email: ownerEmail, type: "sign-in" }),
    );
    assert.equal(response.status, 200);
    await waitForBackgroundEffect(() => delivered.length > count);
    const otp = delivered.at(-1);
    assert.ok(otp);
    return otp;
  }

  void it("caps the codes and links one address receives, however many IP addresses ask", async () => {
    const links: string[] = [];
    const {
      delivered,
      events,
      harness: isolated,
      instance,
    } = await createProtectedAuth("addressed", {
      emailAddressRateLimit: { max: 2, window: 3600 },
      magicLink: {
        confirmationPath: "/sign-in/link",
        sendMagicLink: ({ url }) => {
          links.push(url);
          return Promise.resolve();
        },
      },
    });
    try {
      // Every request comes from a different IP address, so only the per-address limit applies.
      for (const path of [
        "/email-otp/send-verification-otp",
        "/sign-in/magic-link",
        "/email-otp/send-verification-otp",
      ]) {
        const response = await instance.handler(authRequest(path, { email: ownerEmail, type: "sign-in" }));
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { success: true });
      }
      await Promise.all(backgroundTasks);
      assert.equal(delivered.length + links.length, 2);
      const throttled = events.filter(
        (event) => event.type === "email_otp_request_throttled" || event.type === "magic_link_request_throttled",
      );
      assert.equal(throttled.length, 1);
      const keys = await isolated.database
        .prepare('SELECT "key" FROM "addressed_rateLimit" WHERE "key" LIKE \'email-send:%\'')
        .all<{ key: string }>();
      assert.equal(keys.results.length, 1);
      assert.equal(keys.results[0]?.key.includes(ownerEmail), false);
    } finally {
      await isolated.dispose();
    }
  });

  void it("stops checking an address's codes after too many attempts and resets after a sign-in", async () => {
    const {
      delivered,
      events,
      harness: isolated,
      instance,
    } = await createProtectedAuth("attempts", {
      emailOtpAttemptLimit: { max: 2, window: 3600 },
    });
    const signIn = (otp: string) => instance.handler(authRequest("/sign-in/email-otp", { email: ownerEmail, otp }));
    const attemptRows = async () =>
      (
        await isolated.database
          .prepare('SELECT COUNT(*) AS count FROM "attempts_rateLimit" WHERE "key" LIKE \'email-attempt:%\'')
          .first<{ count: number }>()
      )?.count;
    try {
      let otp = await requestCode(instance, delivered);
      const wrong = otp === "000000" ? "111111" : "000000";
      assert.equal((await signIn(wrong)).status, 400);
      assert.equal((await signIn(otp)).status, 200);
      assert.equal(await attemptRows(), 0);

      otp = await requestCode(instance, delivered);
      assert.equal((await signIn(wrong)).status, 400);
      assert.equal((await signIn(wrong)).status, 400);
      const blocked = await signIn(otp);
      assert.equal(blocked.status, 400);
      assert.deepEqual(await blocked.json(), { code: "INVALID_OTP", message: "Invalid OTP" });
      await waitForBackgroundEffect(() => events.some((event) => event.type === "email_otp_verification_throttled"));

      // The blocked attempt never reached the code, so the code still works once the window ends.
      await isolated.database
        .prepare('UPDATE "attempts_rateLimit" SET "lastRequest" = 0 WHERE "key" LIKE \'email-attempt:%\'')
        .run();
      assert.equal((await signIn(otp)).status, 200);
    } finally {
      await isolated.dispose();
    }
  });

  void it("counts every IPv6 address in one /64 as one client", async () => {
    const { harness: isolated, instance } = await createProtectedAuth("network");
    const request = (address: string) =>
      new Request(`${origin}/api/auth/email-otp/send-verification-otp`, {
        body: JSON.stringify({ email: "not-the-owner@example.com", type: "sign-in" }),
        headers: { "CF-Connecting-IP": address, "Content-Type": "application/json", Origin: origin },
        method: "POST",
      });
    try {
      for (let index = 1; index <= 20; index += 1) {
        assert.equal((await instance.handler(request(`2001:db8:1:2::${index.toString(16)}`))).status, 200);
      }
      assert.equal((await instance.handler(request("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff"))).status, 429);
      assert.equal((await instance.handler(request("2001:db8:1:3::1"))).status, 200);
    } finally {
      await isolated.dispose();
    }
  });

  void it("refuses authentication bodies over 64 KiB", async () => {
    const oversized = await auth.handler(
      authRequest("/sign-in/email-otp", { email: ownerEmail, otp: "123456", padding: "x".repeat(70 * 1024) }),
    );
    assert.equal(oversized.status, 413);
    assert.deepEqual(await oversized.json(), { code: "request_body_too_large", message: "request_body_too_large" });

    const declared = authRequest("/sign-in/email-otp", { email: ownerEmail, otp: "123456" });
    const headers = new Headers(declared.headers);
    headers.set("Content-Length", String(1024 * 1024));
    const response = await auth.handler(
      new Request(declared.url, { body: await declared.arrayBuffer(), headers, method: "POST" }),
    );
    assert.equal(response.status, 413);
  });

  void it("reports passkey removal, requires a recent sign-in to add one, and removes them on lockout", async () => {
    const { delivered, events, harness: isolated, instance } = await createProtectedAuth("lockout");
    try {
      const otp = await requestCode(instance, delivered);
      const signIn = await instance.handler(authRequest("/sign-in/email-otp", { email: ownerEmail, otp }));
      assert.equal(signIn.status, 200);
      const cookie = readResponseCookies(signIn);
      const identity = await instance.resolveSession(new Headers({ Cookie: cookie }));
      assert.ok(identity);
      const { userId } = identity;

      const now = Date.now();
      for (const id of ["passkey-one", "passkey-two"]) {
        await isolated.database
          .prepare(
            `INSERT INTO "lockout_passkey" ("id", "publicKey", "userId", "credentialID", "counter", "deviceType", "backedUp", "createdAt")
             VALUES (?, 'key', ?, ?, 0, 'singleDevice', 0, ?)`,
          )
          .bind(id, userId, `credential-${id}`, now)
          .run();
      }
      await isolated.database
        .prepare(
          `INSERT INTO "lockout_account" ("id", "userId", "accountId", "providerId", "createdAt", "updatedAt")
           VALUES ('linked-account', ?, 'provider-subject', 'github', ?, ?)`,
        )
        .bind(userId, now, now)
        .run();

      const removal = await instance.handler(
        new Request(`${origin}/api/auth/passkey/delete-passkey`, {
          body: JSON.stringify({ id: "passkey-one" }),
          headers: {
            "CF-Connecting-IP": "192.0.2.80",
            Cookie: cookie,
            "Content-Type": "application/json",
            Origin: origin,
          },
          method: "POST",
        }),
      );
      assert.equal(removal.status, 200, await removal.clone().text());
      assert.ok(
        events.some(
          (event) => event.type === "passkey_removed" && event.passkeyId === "passkey-one" && event.userId === userId,
        ),
      );

      const registrationOptions = () =>
        instance.handler(
          new Request(`${origin}/api/auth/passkey/generate-register-options`, {
            headers: { Cookie: cookie, Origin: origin },
          }),
        );
      assert.equal((await registrationOptions()).status, 200);
      await isolated.database
        .prepare('UPDATE "lockout_session" SET "createdAt" = ? WHERE "userId" = ?')
        .bind(now - 16 * 60 * 1000, userId)
        .run();
      assert.equal((await registrationOptions()).status, 403);

      assert.equal(await instance.emergencyLockout(userId), 1);
      assert.deepEqual(
        events.find((event) => event.type === "emergency_lockout"),
        { removedPasskeys: 1, removedProviderAccounts: 1, revokedSessions: 1, type: "emergency_lockout", userId },
      );
      for (const table of ["lockout_passkey", "lockout_account", "lockout_session"]) {
        const remaining = await isolated.database
          .prepare(`SELECT COUNT(*) AS count FROM "${table}" WHERE "userId" = ?`)
          .bind(userId)
          .first<{ count: number }>();
        assert.equal(remaining?.count, 0, table);
      }
    } finally {
      await isolated.dispose();
    }
  });
});
