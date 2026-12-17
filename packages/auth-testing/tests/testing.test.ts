import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  assertMachineAuthFailureIsSafe,
  createAuthContractFixtures,
  createAuthD1TestHarness,
  createAuthJsonRequest,
  createAuthTestClock,
  createConsumerIsolationFixtures,
  createMachineAuthContractFixtures,
  createWebAuthnBoundaryFixtures,
  readResponseCookie,
  readResponseCookies,
} from "../src/index.js";

void describe("auth testing utilities", () => {
  void it("creates an isolated prefixed D1 schema", async () => {
    const harness = await createAuthD1TestHarness({ tablePrefix: "fixture" });
    try {
      const rows = await harness.database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'fixture_%' ORDER BY name")
        .all<{ name: string }>();
      assert.deepEqual(
        rows.results.map((row) => row.name),
        [
          "fixture_account",
          "fixture_passkey",
          "fixture_rateLimit",
          "fixture_session",
          "fixture_user",
          "fixture_verification",
        ],
      );
    } finally {
      await harness.dispose();
    }
  });

  void it("builds JSON auth requests without leaking unrelated headers", async () => {
    const request = createAuthJsonRequest({
      body: { email: "owner@example.com" },
      origin: "https://example.com",
      path: "/email-otp/send-verification-otp",
    });
    assert.equal(request.url, "https://example.com/api/auth/email-otp/send-verification-otp");
    assert.equal(request.headers.get("Origin"), "https://example.com");
    assert.equal(request.headers.get("Authorization"), null);
    assert.deepEqual(await request.json(), { email: "owner@example.com" });
  });

  void it("extracts a named request cookie from a successful response", () => {
    assert.equal(
      readResponseCookie(new Response(null, { headers: { "Set-Cookie": "session=value; HttpOnly" } }), "session"),
      "session=value",
    );
    assert.throws(() => readResponseCookie(new Response(), "session"), /auth_test_cookie_missing/u);
    assert.throws(() => readResponseCookies(new Response()), /auth_test_cookie_missing/u);
  });

  void it("reads every cookie a response sets, in any order, and skips deleted ones", () => {
    // `get("Set-Cookie")` comma-joins multiple Set-Cookie headers into one string. When the first
    // cookie carries no `;`-delimited attribute (nothing to stop at before the join), a plain
    // `;`-split runs past the comma and merges both cookies into one corrupted value. Reading
    // through `getSetCookie()` keeps each header distinct regardless of its attributes.
    const response = new Response(null, {
      headers: [
        ["Set-Cookie", "webauthn-challenge=abc; Path=/; Max-Age=0"],
        ["Set-Cookie", "session=value"],
        ["Set-Cookie", "session_data=cached; Path=/; HttpOnly"],
        ["Set-Cookie", "stale=gone; Expires=Thu, 01 Jan 1970 00:00:00 GMT"],
      ],
    });
    assert.equal(readResponseCookie(response, "session"), "session=value");
    assert.equal(readResponseCookie(response, "session_data"), "session_data=cached");
    assert.throws(() => readResponseCookie(response, "webauthn-challenge"), /auth_test_cookie_missing/u);
    assert.equal(readResponseCookies(response), "session=value; session_data=cached");
  });

  void it("splits a migration file on statement boundaries only", async () => {
    const harness = await createAuthD1TestHarness({
      migration: `-- a comment; with a semicolon
CREATE TABLE "note" ("id" TEXT PRIMARY KEY NOT NULL, "body" TEXT NOT NULL DEFAULT 'a;b', "end_at" INTEGER);
/* block; comment */
CREATE TABLE "log" ("id" TEXT PRIMARY KEY NOT NULL, "kind" TEXT);
CREATE TRIGGER "note_log" AFTER INSERT ON "note"
BEGIN
  INSERT INTO "log" ("id", "kind") VALUES (NEW."id", CASE WHEN NEW."body" = 'x' THEN 'x;' ELSE 'other' END);
  UPDATE "note" SET "end_at" = 1 WHERE "id" = NEW."id";
END;
INSERT INTO "note" ("id") VALUES ('n1');`,
    });
    try {
      const note = await harness.database.prepare('SELECT "body", "end_at" FROM "note"').first();
      assert.deepEqual(note, { body: "a;b", end_at: 1 });
      const log = await harness.database.prepare('SELECT "kind" FROM "log"').first();
      assert.deepEqual(log, { kind: "other" });
    } finally {
      await harness.dispose();
    }
    const statements = await createAuthD1TestHarness({ migration: ['CREATE TABLE "solo" ("id" TEXT)'] });
    await statements.dispose();
  });

  void it("builds independent expiry, revocation, rate-limit, and origin contract vectors", () => {
    const fixtures = createAuthContractFixtures({
      allowedOrigin: "https://app.example.com",
      rateLimitAttempts: 4,
      sessionCookie: "example_session=fixture",
    });
    assert.equal(fixtures.expiredSession.request.headers.get("Cookie"), "example_session=fixture");
    assert.equal(fixtures.expiredSession.request.url, "https://app.example.com/private");
    assert.equal(fixtures.revokedSession.kind, "revoked-session");
    assert.equal(fixtures.rateLimit.requests.length, 4);
    assert.equal(fixtures.rateLimit.expectedFinalStatus, 200);
    assert.match(fixtures.rateLimit.prerequisite, /public response stays generic HTTP 200/u);
    assert.equal(fixtures.originAllowed.request.headers.get("Origin"), "https://app.example.com");
    assert.equal(fixtures.originRejected.request.headers.get("Origin"), "https://not-allowed.invalid");
    assert.notEqual(fixtures.rateLimit.requests[0], fixtures.rateLimit.requests[1]);
    assert.throws(
      () => createAuthContractFixtures({ allowedOrigin: "https://app.example.com", rateLimitAttempts: 1 }),
      /auth_test_rate_limit_attempts_invalid/u,
    );
  });

  void it("provides deterministic isolated consumer namespaces", () => {
    const [first, second] = createConsumerIsolationFixtures("consumer-test");
    assert.deepEqual(first, { cookiePrefix: "consumer-test-a", tablePrefix: "consumer_test_a" });
    assert.deepEqual(second, { cookiePrefix: "consumer-test-b", tablePrefix: "consumer_test_b" });
    assert.notEqual(first.cookiePrefix, second.cookiePrefix);
    assert.notEqual(first.tablePrefix, second.tablePrefix);
  });

  void it("builds machine-auth request vectors and checks safe failures", async () => {
    const fixtures = createMachineAuthContractFixtures({
      activationToken: "sma_scheduled_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      digestMismatchToken: "sma_mismatch_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      expiredToken: "sma_expired_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      insufficientScopeToken: "sma_reader_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      origin: "https://api.example.com",
      revokedToken: "sma_revoked_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      unknownCredentialToken: "sma_unknown_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      validToken: "sma_writer_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    });
    assert.equal(fixtures.validCredential.expectedStatus, 200);
    assert.equal(fixtures.missingToken.request.headers.get("Authorization"), null);
    assert.match(fixtures.oversizedToken.request.headers.get("Authorization") ?? "", /a{81}/u);
    assert.equal(fixtures.insufficientScope.expectedStatus, 403);
    assert.equal(fixtures.digestMismatch.expectedStatus, 401);
    assert.equal(
      fixtures.notYetActive.request.headers.get("Authorization"),
      fixtures.activeAtBoundary.request.headers.get("Authorization"),
    );
    assert.match(fixtures.notYetActive.prerequisite, /one millisecond before/u);
    assert.equal(fixtures.activeAtBoundary.expectedStatus, 200);
    assert.equal(fixtures.expiredCredential.kind, "expired-credential");
    assert.equal(fixtures.revokedCredential.kind, "revoked-credential");

    const safeResponse = Response.json(
      { error: "machine_authentication_required" },
      { headers: { "Cache-Control": "no-store" }, status: 401 },
    );
    await assertMachineAuthFailureIsSafe(safeResponse, ["sma_secret"]);
    await assert.rejects(
      assertMachineAuthFailureIsSafe(
        Response.json({ error: "sma_secret" }, { headers: { "Cache-Control": "no-store" }, status: 401 }),
        ["sma_secret"],
      ),
      /auth_test_machine_failure_secret_leaked/u,
    );
    await assert.rejects(
      assertMachineAuthFailureIsSafe(Response.json({ error: "unsafe" }, { status: 401 }), []),
      /auth_test_machine_failure_cache_invalid/u,
    );
  });

  void it("provides a deterministic clock for expiry contracts", () => {
    const clock = createAuthTestClock(new Date("2026-01-01T00:00:00.000Z"));
    clock.advance(60_000);
    assert.equal(clock.now(), Date.parse("2026-01-01T00:01:00.000Z"));
    assert.throws(() => {
      clock.advance(-1);
    }, /auth_test_clock_advance_invalid/u);
  });

  void it("builds WebAuthn client-data boundary vectors without pretending to sign assertions", () => {
    const fixtures = createWebAuthnBoundaryFixtures("https://app.example.com", "challenge-123");
    assert.equal(fixtures.validAuthentication.type, "webauthn.get");
    assert.equal(fixtures.validRegistration.type, "webauthn.create");
    assert.equal(fixtures.wrongChallenge.challenge, "wrong-challenge");
    assert.equal(fixtures.wrongOrigin.origin, "https://wrong-origin.invalid");
    assert.equal(fixtures.crossOrigin.crossOrigin, true);

    const encoded = fixtures.validAuthentication.clientDataJSON.replaceAll("-", "+").replaceAll("_", "/");
    const binary = atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const decoded: unknown = JSON.parse(new TextDecoder().decode(bytes));
    assert.deepEqual(decoded, {
      challenge: "challenge-123",
      crossOrigin: false,
      origin: "https://app.example.com",
      type: "webauthn.get",
    });
    assert.throws(() => createWebAuthnBoundaryFixtures("http://app.example.com"), /auth_test_webauthn_origin_invalid/u);
    assert.equal(
      createWebAuthnBoundaryFixtures("http://localhost:8787").validAuthentication.origin,
      "http://localhost:8787",
    );
  });
});
