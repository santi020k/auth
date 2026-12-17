import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createSantiAuthClient,
  createSantiAuthHelpers,
  normalizeAuthClientError,
  resolveAuthClientOptions,
  takeMagicLinkToken,
  unwrapAuthResult,
} from "../src/index.js";

void describe("auth browser client", () => {
  void it("requires an explicit origin outside the browser", () => {
    assert.throws(() => createSantiAuthHelpers(), /auth_client_base_url_required/u);
  });

  void it("unwraps session data and throws only the displayable failure message", () => {
    assert.equal(unwrapAuthResult({ ok: true, data: null, error: null }), null);
    const failure = normalizeAuthClientError(new Error("technical detail"));
    assert.throws(() => unwrapAuthResult({ ok: false, data: null, error: failure }), { message: failure.message });
  });

  void it("normalizes an exact HTTPS origin and auth path", () => {
    assert.deepEqual(resolveAuthClientOptions({ basePath: "/auth/v2", baseURL: "https://auth.example.com" }), {
      basePath: "/auth/v2",
      baseURL: "https://auth.example.com",
    });
  });

  void it("allows local HTTP while rejecting unsafe or ambiguous base URLs", () => {
    assert.equal(resolveAuthClientOptions({ baseURL: "http://127.0.0.1:8787" }).baseURL, "http://127.0.0.1:8787");
    assert.throws(() => resolveAuthClientOptions({ baseURL: "http://example.com" }), /auth_client_base_url_invalid/u);
    assert.throws(
      () => resolveAuthClientOptions({ baseURL: "https://example.com/path" }),
      /auth_client_base_url_invalid/u,
    );
    assert.throws(
      () => resolveAuthClientOptions({ basePath: "/api/auth/", baseURL: "https://example.com" }),
      /auth_client_base_path_invalid/u,
    );
    assert.throws(() => resolveAuthClientOptions({ baseURL: "not a URL" }), /auth_client_base_url_invalid/u);
    assert.equal(resolveAuthClientOptions({ baseURL: "http://[::1]:8787" }).baseURL, "http://[::1]:8787");
    assert.throws(
      () => resolveAuthClientOptions({ baseURL: "https://user:pass@example.com" }),
      /auth_client_base_url_invalid/u,
    );
    // The client accepts exactly the base paths the server accepts.
    for (const basePath of ["/api auth", "/api/auth?x=1", "/api/auth#x", "/api//auth", "/", "api/auth"]) {
      // Untyped JavaScript callers can pass any string.
      const options = { basePath, baseURL: "https://example.com" } as unknown as Parameters<
        typeof resolveAuthClientOptions
      >[0];
      assert.throws(() => resolveAuthClientOptions(options), /auth_client_base_path_invalid/u);
    }
    assert.equal(
      resolveAuthClientOptions({ basePath: "/auth/v2", baseURL: "https://example.com" }).basePath,
      "/auth/v2",
    );
  });

  void it("exposes the email OTP, passkey, session, and sign-out client contracts", () => {
    const client = createSantiAuthClient({ baseURL: "https://example.com" });
    assert.equal(typeof client.emailOtp.sendVerificationOtp, "function");
    assert.equal(typeof client.signIn.emailOtp, "function");
    assert.equal(typeof client.signIn.passkey, "function");
    assert.equal(typeof client.passkey.addPasskey, "function");
    assert.equal(typeof client.getSession, "function");
    assert.equal(typeof client.signOut, "function");
  });

  void it("normalizes Better Fetch, thrown, and unknown errors", () => {
    assert.deepEqual(normalizeAuthClientError({ code: "INVALID OTP", message: "The code is invalid", status: 401 }), {
      code: "invalid_otp",
      diagnostic: { code: "INVALID OTP", message: "The code is invalid", name: null },
      message: "The code is invalid",
      status: 401,
    });
    assert.deepEqual(normalizeAuthClientError(new Error("offline")), {
      code: "auth_request_failed",
      diagnostic: { code: null, message: "offline", name: "Error" },
      message: "We couldn't complete the authentication request. Check your connection and try again.",
      status: null,
    });
    assert.deepEqual(normalizeAuthClientError(null), {
      code: "auth_request_failed",
      diagnostic: null,
      message: "Authentication request failed",
      status: null,
    });
    assert.equal(normalizeAuthClientError({ code: "_".repeat(100_000) }).code, "auth_request_failed");
  });

  void it("asks for a new sign-in when a change needs a recent one", () => {
    assert.deepEqual(
      normalizeAuthClientError({ code: "SESSION_NOT_FRESH", message: "Session is not fresh", status: 403 }),
      {
        code: "recent_authentication_required",
        diagnostic: { code: "SESSION_NOT_FRESH", message: "Session is not fresh", name: null },
        message: "For your security, sign in again before making this change.",
        status: 403,
      },
    );
  });

  void it("separates passkey guidance from WebAuthn diagnostics", () => {
    const cause = new DOMException(
      "The operation either timed out or was not allowed. See the WebAuthn privacy considerations.",
      "NotAllowedError",
    );
    const error = new Error(cause.message, { cause });
    error.name = "NotAllowedError";
    Object.assign(error, { code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" });

    assert.deepEqual(normalizeAuthClientError(error), {
      code: "passkey_cancelled_or_timed_out",
      diagnostic: {
        code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
        message: "The operation either timed out or was not allowed. See the WebAuthn privacy considerations.",
        name: "NotAllowedError",
      },
      message:
        "The passkey prompt was cancelled or timed out. Try again and approve the prompt, or use another sign-in method.",
      status: null,
    });
  });

  void it("classifies the actual browser cause instead of treating every pass-through error as cancellation", () => {
    const cases = [
      ["SecurityError", "passkey_site_mismatch"],
      ["NotSupportedError", "passkey_not_supported"],
      ["ConstraintError", "passkey_not_supported"],
      ["UnknownError", "passkey_authenticator_failed"],
      ["AbortError", "request_cancelled"],
      ["NotAllowedError", "passkey_cancelled_or_timed_out"],
    ] as const;
    for (const [name, code] of cases) {
      const cause = new DOMException("Technical browser detail", name);
      const error = new Error("Wrapper detail", { cause });
      Object.assign(error, { code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" });
      const result = normalizeAuthClientError(error);
      assert.equal(result.code, code);
      assert.equal(result.diagnostic?.name, name);
      assert.equal(result.diagnostic.message, "Technical browser detail");
      assert.equal(result.status, null);
      assert.doesNotMatch(result.message, /Technical browser detail|Wrapper detail/u);
    }
  });

  void it("keeps unknown browser failures safe and maps explicit WebAuthn configuration failures", () => {
    const error = new Error("Internal browser URL and technical detail");
    Object.assign(error, { code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" });
    const unknown = normalizeAuthClientError(error);
    assert.equal(unknown.code, "passkey_request_failed");
    assert.doesNotMatch(unknown.message, /Internal browser/u);
    assert.equal(unknown.diagnostic?.message, error.message);

    const cases = [
      ["ERROR_INVALID_RP_ID", "passkey_site_mismatch"],
      ["ERROR_INVALID_DOMAIN", "passkey_site_mismatch"],
      ["ERROR_INVALID_USER_ID_LENGTH", "passkey_configuration_error"],
      ["ERROR_MALFORMED_PUBKEYCREDPARAMS", "passkey_configuration_error"],
      ["ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG", "passkey_not_supported"],
      ["ERROR_AUTO_REGISTER_USER_VERIFICATION_FAILURE", "passkey_request_failed"],
      ["ERROR_CEREMONY_ABORTED", "request_cancelled"],
      ["ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT", "passkey_not_supported"],
      ["ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT", "passkey_not_supported"],
    ] as const;
    for (const [code, expected] of cases) {
      assert.equal(normalizeAuthClientError({ error: { code, message: "Technical detail" } }).code, expected);
    }
  });

  void it("keeps flattened passkey plugin failures safe through the registration helper", async () => {
    const originalFetch = globalThis.fetch;
    try {
      for (const code of ["ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", "UNKNOWN_ERROR"]) {
        globalThis.fetch = () =>
          Promise.resolve(
            Response.json(
              {
                code,
                message: "Browser diagnostic: https://www.w3.org/TR/webauthn/#sctn-privacy-considerations-client",
              },
              { status: 400 },
            ),
          );
        const helpers = createSantiAuthHelpers({ baseURL: "https://example.com" });
        const result = await helpers.addPasskey({ name: "Laptop" });
        assert.equal(result.ok, false);
        assert.equal(result.error.code, code === "UNKNOWN_ERROR" ? "auth_request_failed" : "passkey_request_failed");
        assert.match(result.error.message, /another sign-in method/u);
        assert.doesNotMatch(result.error.message, /Browser diagnostic|w3\.org|cancelled/u);
        assert.equal(result.error.diagnostic?.code, code);
        assert.match(result.error.diagnostic.message, /w3\.org/u);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  void it("exposes stable result-based helpers without returning session tokens", async () => {
    const originalFetch = globalThis.fetch;
    const requests: { body: string | null; captchaResponse: string | null; method: string; url: string }[] = [];
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const request = new Request(input, init);
      return request.text().then((body) => {
        requests.push({
          body: body || null,
          captchaResponse: request.headers.get("x-captcha-response"),
          method: request.method,
          url: request.url,
        });
        if (request.url.endsWith("/list-sessions")) {
          return Response.json([
            {
              createdAt: "2026-09-25T12:00:00.000Z",
              expiresAt: "2026-10-25T12:00:00.000Z",
              id: "safe-session-id",
              ipAddress: "127.0.0.1",
              token: "secret-session-token",
              updatedAt: "2026-09-25T12:00:00.000Z",
              userAgent: "test browser",
            },
          ]);
        }
        if (request.url.endsWith("/get-session")) {
          return Response.json({
            session: {
              createdAt: "2026-09-25T12:00:00.000Z",
              expiresAt: "2026-10-25T12:00:00.000Z",
              id: "safe-session-id",
            },
            user: { email: "owner@example.com", id: "owner-id" },
          });
        }
        if (request.url.endsWith("/passkey/list-user-passkeys")) {
          return Response.json([
            {
              backedUp: true,
              createdAt: "2026-09-25T12:00:00.000Z",
              deviceType: "multiDevice",
              id: "passkey-id",
              name: "Laptop",
              publicKey: "not-for-ui",
            },
          ]);
        }
        if (request.url.endsWith("/sign-in/social") || request.url.endsWith("/link-social")) {
          return Response.json({ redirect: true, url: "https://accounts.example.com/authorize" });
        }
        return Response.json({ status: true });
      });
    };

    try {
      const helpers = createSantiAuthHelpers({ baseURL: "https://example.com" });
      assert.equal(typeof helpers.addPasskey, "function");
      assert.equal(typeof helpers.deletePasskey, "function");
      assert.equal(typeof helpers.listPasskeys, "function");
      assert.equal(typeof helpers.renamePasskey, "function");
      assert.equal(typeof helpers.signInWithPasskey, "function");
      assert.equal(typeof helpers.requestEmailOtp, "function");
      assert.equal(typeof helpers.signInWithSocial, "function");
      assert.equal(typeof helpers.linkSocialAccount, "function");

      const codeRequest = await helpers.requestEmailOtp("owner@example.com", { captchaResponse: "turnstile-token" });
      assert.equal(codeRequest.ok, true);
      assert.equal(
        requests.find((request) => request.url.endsWith("/email-otp/send-verification-otp"))?.captchaResponse,
        "turnstile-token",
      );

      const missing = await helpers.revokeSession("not-loaded");
      assert.equal(missing.ok, false);
      assert.equal(missing.error.code, "auth_session_not_loaded");

      const inventory = await helpers.listSessions();
      assert.equal(inventory.ok, true);
      assert.deepEqual(inventory.data, [
        {
          createdAt: "2026-09-25T12:00:00.000Z",
          expiresAt: "2026-10-25T12:00:00.000Z",
          id: "safe-session-id",
          ipAddress: "127.0.0.1",
          updatedAt: "2026-09-25T12:00:00.000Z",
          userAgent: "test browser",
        },
      ]);
      assert.equal(JSON.stringify(inventory.data).includes("secret-session-token"), false);

      const currentSession = await helpers.getSession();
      assert.deepEqual(currentSession, {
        data: {
          authenticatedAt: "2026-09-25T12:00:00.000Z",
          email: "owner@example.com",
          expiresAt: "2026-10-25T12:00:00.000Z",
          sessionId: "safe-session-id",
          userId: "owner-id",
        },
        error: null,
        ok: true,
      });

      const passkeys = await helpers.listPasskeys();
      assert.equal(passkeys.ok, true);
      assert.deepEqual(passkeys.data, [
        {
          backedUp: true,
          createdAt: "2026-09-25T12:00:00.000Z",
          deviceType: "multiDevice",
          id: "passkey-id",
          name: "Laptop",
        },
      ]);
      assert.equal(JSON.stringify(passkeys.data).includes("not-for-ui"), false);

      const revoked = await helpers.revokeSession("safe-session-id");
      assert.equal(revoked.ok, true);
      const revokeRequest = requests.find((request) => request.url.endsWith("/revoke-session"));
      assert.ok(revokeRequest?.body);
      assert.deepEqual(JSON.parse(revokeRequest.body), { token: "secret-session-token" });

      const social = await helpers.signInWithSocial("google", {
        callbackURL: "https://example.com/auth/complete",
        disableRedirect: true,
        scopes: ["openid", "email"],
      });
      assert.deepEqual(social, {
        data: { redirect: true, url: "https://accounts.example.com/authorize" },
        error: null,
        ok: true,
      });
      const socialRequest = requests.find((request) => request.url.endsWith("/sign-in/social"));
      assert.ok(socialRequest?.body);
      assert.deepEqual(JSON.parse(socialRequest.body), {
        callbackURL: "https://example.com/auth/complete",
        disableRedirect: true,
        provider: "google",
        scopes: ["openid", "email"],
      });

      const invalidProvider = await helpers.signInWithSocial("Not Valid");
      assert.equal(invalidProvider.ok, false);
      assert.equal(invalidProvider.error.code, "auth_request_failed");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  void it("uses links, provider tokens, and linked accounts without exposing provider credentials", async () => {
    const originalFetch = globalThis.fetch;
    const requests: { body: unknown; captcha: string | null; method: string; path: string }[] = [];
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const text = await request.text();
      const path = new URL(request.url).pathname.replace("/api/auth", "");
      requests.push({
        body: text ? JSON.parse(text) : null,
        captcha: request.headers.get("x-captcha-response"),
        method: request.method,
        path,
      });
      if (path === "/list-accounts") {
        return Response.json([
          {
            accessToken: "hidden",
            accountId: "subject",
            createdAt: "2026-12-01T00:00:00.000Z",
            id: "a1",
            providerId: "acme",
          },
        ]);
      }
      if (path === "/magic-link/verify" && text.includes("used")) {
        return Response.json({ code: "INVALID_MAGIC_LINK", message: "Expired" }, { status: 400 });
      }
      return Response.json({ success: true });
    };
    try {
      const helpers = createSantiAuthHelpers({ baseURL: "https://example.com" });
      assert.equal((await helpers.requestMagicLink("owner@example.com", { captchaResponse: "turnstile" })).ok, true);
      assert.equal((await helpers.signInWithMagicLink("fresh")).ok, true);
      const used = await helpers.signInWithMagicLink("used");
      assert.equal(used.error?.code, "invalid_magic_link");
      assert.equal((await helpers.signInWithIdToken("google", { nonce: "n", token: "jwt" })).ok, true);
      assert.equal((await helpers.signInWithIdToken("Not Valid", { token: "jwt" })).ok, false);
      const accounts = await helpers.listAccounts();
      assert.deepEqual(accounts.data, [{ createdAt: "2026-12-01T00:00:00.000Z", id: "a1", providerId: "acme" }]);
      assert.equal((await helpers.unlinkAccount("a1")).ok, true);
      const post = { captcha: null, method: "POST" };
      assert.deepEqual(requests, [
        { body: { email: "owner@example.com" }, captcha: "turnstile", method: "POST", path: "/sign-in/magic-link" },
        { ...post, body: { token: "fresh" }, path: "/magic-link/verify" },
        { ...post, body: { token: "used" }, path: "/magic-link/verify" },
        { ...post, body: { idToken: { nonce: "n", token: "jwt" }, provider: "google" }, path: "/sign-in/social" },
        { body: null, captcha: null, method: "GET", path: "/list-accounts" },
        { ...post, body: { accountId: "a1" }, path: "/unlink-account" },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  void it("takes a link token out of the address bar and resolves return paths on the page origin", async () => {
    const originalFetch = globalThis.fetch;
    let address = "";
    let body: unknown;
    const location = {
      hash: "#token=linkToken",
      href: "https://app.example.com/sign-in/link",
      origin: "https://app.example.com",
      pathname: "/sign-in/link",
      search: "?lang=es",
    };
    const history = {
      replaceState: (_state: unknown, _title: string, url: string) => {
        address = url;
      },
      state: null,
    };
    Object.defineProperty(globalThis, "window", { configurable: true, value: { history, location } });
    globalThis.fetch = async (input, init) => {
      body = await new Request(input, init).json();
      return Response.json({ redirect: false, url: "https://idp.example.com/authorize" });
    };
    try {
      assert.equal(takeMagicLinkToken(), "linkToken");
      assert.equal(address, "/sign-in/link?lang=es");
      const helpers = createSantiAuthHelpers({ baseURL: "https://api.example.com" });
      await helpers.signInWithSocial("acme", { callbackURL: "/dashboard", disableRedirect: true });
      assert.deepEqual(body, {
        callbackURL: "https://app.example.com/dashboard",
        disableRedirect: true,
        provider: "acme",
      });
    } finally {
      globalThis.fetch = originalFetch;
      Reflect.deleteProperty(globalThis, "window");
    }
  });
});
