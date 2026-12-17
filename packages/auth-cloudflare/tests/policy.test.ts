import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isRecentAuthentication,
  normalizeAuthEmail,
  type OwnerAuthPolicy,
  type OwnerAuthPolicyOptions,
  resolveOwnerAuthPolicy,
} from "../src/index.js";
import { enforceAuthRequest } from "../src/request-boundary.js";

/** The request checks `createOwnerAuth` runs before Better Auth, without a database. */
function enforceOwnerAuthRequest(policy: OwnerAuthPolicy, request: Request): Promise<Response | null> {
  return enforceAuthRequest(policy, (email) => email === policy.ownerEmail, "invalid_owner_credentials", request);
}

type SimpleOwnerAuthPolicyOptions = Extract<OwnerAuthPolicyOptions, { secret: string }>;

function options(overrides: Partial<SimpleOwnerAuthPolicyOptions> = {}): SimpleOwnerAuthPolicyOptions {
  return {
    appName: "Example Owner Workspace",
    baseURL: "https://planner.example.com",
    cookiePrefix: "example-owner",
    ownerEmail: "Owner@Example.com",
    secret: "a".repeat(32),
    ...overrides,
  };
}

void describe("owner auth policy", () => {
  void it("normalizes the owner identity and derives an isolated relying-party ID", () => {
    const policy = resolveOwnerAuthPolicy(options());
    assert.deepEqual(policy, {
      basePath: "/api/auth",
      baseURL: "https://planner.example.com",
      cookiePrefix: "example-owner",
      emailOtpRateLimit: { max: 3, window: 600 },
      nativeClients: false,
      origin: "https://planner.example.com",
      ownerEmail: "owner@example.com",
      relyingPartyId: "planner.example.com",
      secureCookies: true,
      tableNames: {
        account: "account",
        passkey: "passkey",
        rateLimit: "rateLimit",
        session: "session",
        user: "user",
        verification: "verification",
      },
    });
    assert.equal(normalizeAuthEmail(" MEMBER@EXAMPLE.COM "), "member@example.com");
    assert.throws(() => normalizeAuthEmail(`${"a".repeat(243)}@example.com`), /auth_email_invalid/u);
  });

  void it("separates the API base URL from a browser and WebAuthn origin", () => {
    const policy = resolveOwnerAuthPolicy(
      options({
        baseURL: "https://api.observatory.example.com",
        browserOrigin: "https://observatory.example.com",
      }),
    );
    assert.deepEqual(policy, {
      basePath: "/api/auth",
      baseURL: "https://api.observatory.example.com",
      cookiePrefix: "example-owner",
      emailOtpRateLimit: { max: 3, window: 600 },
      nativeClients: false,
      origin: "https://observatory.example.com",
      ownerEmail: "owner@example.com",
      relyingPartyId: "observatory.example.com",
      secureCookies: true,
      tableNames: {
        account: "account",
        passkey: "passkey",
        rateLimit: "rateLimit",
        session: "session",
        user: "user",
        verification: "verification",
      },
    });
  });

  void it("resolves collision-safe model names from one validated prefix", () => {
    const policy = resolveOwnerAuthPolicy(options({ tablePrefix: "owner_v2" }));
    assert.deepEqual(policy.tableNames, {
      account: "owner_v2_account",
      passkey: "owner_v2_passkey",
      rateLimit: "owner_v2_rateLimit",
      session: "owner_v2_session",
      user: "owner_v2_user",
      verification: "owner_v2_verification",
    });
  });

  void it("allows HTTP only for local development origins", () => {
    for (const baseURL of ["http://127.0.0.1:8792", "http://localhost:8792", "http://[::1]:8792"]) {
      assert.equal(resolveOwnerAuthPolicy(options({ baseURL })).secureCookies, false);
    }
    for (const baseURL of [
      "http://planner.example.com",
      "https://planner.example.com/path",
      "https://planner.example.com/?next=1",
      "https://user:pass@planner.example.com",
      "not a url",
    ]) {
      assert.throws(() => resolveOwnerAuthPolicy(options({ baseURL })), /auth_origin_invalid/u);
    }
    assert.throws(
      () => resolveOwnerAuthPolicy(options({ browserOrigin: "http://planner.example.com" })),
      /auth_origin_invalid/u,
    );
  });

  void it("requires a unique cookie prefix and a strong application secret", () => {
    assert.throws(() => resolveOwnerAuthPolicy(options({ cookiePrefix: "x" })), /auth_cookie_prefix_invalid/u);
    assert.throws(() => resolveOwnerAuthPolicy(options({ secret: "short" })), /auth_secret_invalid/u);
  });

  void it("accepts split origins, secret rotation, and a custom OTP rate limit", () => {
    const policy = resolveOwnerAuthPolicy({
      appName: "Rotating owner workspace",
      baseURL: "https://api.planner.example.com",
      browserOrigin: "https://planner.example.com",
      cookiePrefix: "rotating-owner",
      emailOtpRateLimit: { max: 4, window: 300 },
      legacySecret: "l".repeat(32),
      ownerEmail: "owner@example.com",
      secrets: [
        { value: "c".repeat(32), version: 2 },
        { value: "p".repeat(32), version: 1 },
      ],
    });
    assert.equal(policy.baseURL, "https://api.planner.example.com");
    assert.equal(policy.origin, "https://planner.example.com");
    assert.deepEqual(policy.emailOtpRateLimit, { max: 4, window: 300 });
  });

  void it("rejects ambiguous secret configuration from untyped JavaScript callers", () => {
    const simpleAndVersioned = {
      ...options(),
      secrets: [{ value: "v".repeat(32), version: 1 }],
    };
    const simpleAndLegacy = {
      ...options(),
      legacySecret: "l".repeat(32),
    };
    assert.throws(
      () => Reflect.apply(resolveOwnerAuthPolicy, undefined, [simpleAndVersioned]),
      /auth_secret_options_conflict/u,
    );
    assert.throws(
      () => Reflect.apply(resolveOwnerAuthPolicy, undefined, [simpleAndLegacy]),
      /auth_secret_options_conflict/u,
    );
  });

  void it("checks consumer-defined step-up freshness at exact boundaries", () => {
    const now = Date.parse("2026-09-25T12:00:00.000Z");
    assert.equal(isRecentAuthentication({ authenticatedAt: "2026-09-25T11:45:00.000Z" }, 15 * 60, now), true);
    assert.equal(isRecentAuthentication({ authenticatedAt: "2026-09-25T11:44:59.999Z" }, 15 * 60, now), false);
    assert.equal(isRecentAuthentication({ authenticatedAt: "invalid" }, 15 * 60, now), false);
    assert.throws(
      () => isRecentAuthentication({ authenticatedAt: "2026-09-25T12:00:00.000Z" }, 0, now),
      /auth_step_up_max_age_invalid/u,
    );
  });

  void it("rejects unsafe cross-origin requests before Better Auth handles them", async () => {
    const policy = resolveOwnerAuthPolicy(options());
    const response = await enforceOwnerAuthRequest(
      policy,
      new Request("https://planner.example.com/api/auth/sign-in/email-otp", {
        body: JSON.stringify({ email: "owner@example.com", otp: "123456" }),
        headers: { "Content-Type": "application/json", Origin: "https://attacker.example" },
        method: "POST",
      }),
    );
    assert.ok(response);
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
      code: "request_origin_not_allowed",
      message: "request_origin_not_allowed",
    });
  });

  void it("rejects an unsafe request when the Origin header is missing", async () => {
    const policy = resolveOwnerAuthPolicy(options());
    const response = await enforceOwnerAuthRequest(
      policy,
      new Request("https://planner.example.com/api/auth/sign-in/email-otp", {
        body: JSON.stringify({ email: "owner@example.com", otp: "123456" }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }),
    );
    assert.ok(response);
    assert.equal(response.status, 403);
  });

  void it("does not reveal whether a requested email is the configured owner", async () => {
    const policy = resolveOwnerAuthPolicy(options());
    const response = await enforceOwnerAuthRequest(
      policy,
      new Request("https://planner.example.com/api/auth/email-otp/send-verification-otp", {
        body: JSON.stringify({ email: "other@example.com", type: "sign-in" }),
        headers: { "Content-Type": "application/json", Origin: "https://planner.example.com" },
        method: "POST",
      }),
    );
    assert.ok(response);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
  });

  void it("lets same-origin requests for the owner reach Better Auth", async () => {
    const policy = resolveOwnerAuthPolicy(options());
    const response = await enforceOwnerAuthRequest(
      policy,
      new Request("https://planner.example.com/api/auth/email-otp/send-verification-otp", {
        body: JSON.stringify({ email: "owner@example.com", type: "sign-in" }),
        headers: { "Content-Type": "application/json", Origin: "https://planner.example.com" },
        method: "POST",
      }),
    );
    assert.equal(response, null);
  });

  void it("rejects a non-owner sign-in without revealing the configured email", async () => {
    const policy = resolveOwnerAuthPolicy(options());
    const response = await enforceOwnerAuthRequest(
      policy,
      new Request("https://planner.example.com/api/auth/sign-in/email-otp", {
        body: JSON.stringify({ email: "other@example.com", otp: "123456" }),
        headers: { "Content-Type": "application/json", Origin: "https://planner.example.com" },
        method: "POST",
      }),
    );
    assert.ok(response);
    // The same answer Better Auth gives the owner for a wrong code.
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { code: "INVALID_OTP", message: "Invalid OTP" });
  });

  void it("ignores requests outside the configured auth boundary", async () => {
    const policy = resolveOwnerAuthPolicy(options());
    const response = await enforceOwnerAuthRequest(
      policy,
      new Request("https://planner.example.com/api/projects", {
        method: "POST",
      }),
    );
    assert.equal(response, null);
  });

  void it("allows the CAPTCHA response header only for an enabled, trusted browser origin", async () => {
    const baseURL = "https://api.planner.example.com";
    const browserOrigin = "https://planner.example.com";
    for (const enabled of [false, true]) {
      const config = options({
        baseURL,
        browserOrigin,
        ...(enabled ? { turnstile: { secretKey: "test-turnstile-secret-key" } } : {}),
      });
      const policy = resolveOwnerAuthPolicy(config);
      for (const origin of [browserOrigin, "https://other.example.com"]) {
        const response = await enforceOwnerAuthRequest(
          policy,
          new Request(baseURL + "/api/auth/email-otp/send-verification-otp", {
            headers: {
              Origin: origin,
              "Access-Control-Request-Headers": "content-type, x-captcha-response",
              "Access-Control-Request-Method": "POST",
            },
            method: "OPTIONS",
          }),
        );
        assert.ok(response);
        assert.equal(response.status, enabled && origin === browserOrigin ? 204 : 403);
        if (response.status === 204)
          assert.match(response.headers.get("Access-Control-Allow-Headers") ?? "", /x-captcha-response/u);
      }
    }
  });

  void it("handles an allowed split-origin preflight with credentialed CORS", async () => {
    const policy = resolveOwnerAuthPolicy(
      options({ baseURL: "https://api.planner.example.com", browserOrigin: "https://planner.example.com" }),
    );
    const response = await enforceOwnerAuthRequest(
      policy,
      new Request("https://api.planner.example.com/api/auth/sign-in/email-otp", {
        headers: {
          "Access-Control-Request-Headers": "content-type",
          "Access-Control-Request-Method": "POST",
          Origin: "https://planner.example.com",
        },
        method: "OPTIONS",
      }),
    );
    assert.ok(response);
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://planner.example.com");
    assert.equal(response.headers.get("Access-Control-Allow-Credentials"), "true");
  });
});
