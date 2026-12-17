import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { type AuthD1TestHarness, createAuthD1TestHarness, readResponseCookies } from "@santi020k/auth-testing";

import {
  type AuthMagicLinkEmail,
  type AuthSecurityEvent,
  createMultiUserAuth,
  type MultiUserAuthInstance,
  NATIVE_AUTH_CLIENT_HEADER,
  NATIVE_AUTH_TOKEN_HEADER,
} from "../src/index.js";

const origin = "http://127.0.0.1:8787";
const memberEmail = "member@example.com";
const secret = "sign-in-methods-test-secret-of-at-least-32-characters";

let harness: AuthD1TestHarness | undefined;
let requestIpSuffix = 0;
const events: AuthSecurityEvent[] = [];
const backgroundTasks: Promise<void>[] = [];

function requestHeaders(extra: Record<string, string> = {}): Headers {
  requestIpSuffix += 1;
  return new Headers({ "CF-Connecting-IP": `10.1.0.${requestIpSuffix}`, Origin: origin, ...extra });
}

function post(path: string, body: Record<string, unknown>, extra: Record<string, string> = {}): Request {
  return new Request(`${origin}/api/auth${path}`, {
    body: JSON.stringify(body),
    headers: requestHeaders({ "Content-Type": "application/json", ...extra }),
    method: "POST",
  });
}

function base64url(value: ArrayBuffer | string): string {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function unsignedToken(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => base64url(JSON.stringify(value));
  return `${encode({ alg: "none" })}.${encode(claims)}.signature`;
}

type MethodOptions = Partial<Parameters<typeof createMultiUserAuth>[0]>;

function createAuth(options: MethodOptions = {}): MultiUserAuthInstance {
  assert.ok(harness);
  return createMultiUserAuth({
    appName: "Sign-in methods test",
    authorizeEmail: (email: string) => email.endsWith("@example.com"),
    baseURL: origin,
    cookiePrefix: "sign-in-methods",
    database: harness.database,
    onSecurityEvent: (event: AuthSecurityEvent) => {
      events.push(event);
    },
    secret,
    sendVerificationOTP: () => Promise.resolve(),
    waitUntil: (task: Promise<void>) => {
      backgroundTasks.push(task);
    },
    ...options,
  } as Parameters<typeof createMultiUserAuth>[0]);
}

before(async () => {
  harness = await createAuthD1TestHarness({ databaseName: "auth-sign-in-methods-test" });
});

after(async () => {
  await Promise.all(backgroundTasks);
  await harness?.dispose();
});

void describe("social providers", () => {
  const socialProviders = {
    apple: { clientId: "com.example.web", clientSecret: "apple-secret" },
    google: { clientId: "google-client", clientSecret: "google-secret", verifyIdToken: () => Promise.resolve(true) },
  };

  void it("rejects an approved address the provider has not verified", async () => {
    const auth = createAuth({ socialProviders });
    const token = unsignedToken({ email: memberEmail, email_verified: false, name: "Impostor", sub: "google-1" });
    const response = await auth.handler(post("/sign-in/social", { idToken: { token }, provider: "google" }));
    assert.notEqual(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get("Set-Cookie"), null);
    const user = await harness?.database.prepare("SELECT id FROM user WHERE email = ?").bind(memberEmail).first();
    assert.equal(user, null);
  });

  void it("accepts the cross-origin form post Apple uses to return", async () => {
    const auth = createAuth({ socialProviders });
    const response = await auth.handler(
      new Request(`${origin}/api/auth/callback/apple`, {
        body: new URLSearchParams({ code: "apple-code", state: "apple-state" }),
        headers: requestHeaders({ Origin: "https://appleid.apple.com" }),
        method: "POST",
      }),
    );
    assert.equal(response.status, 302, await response.clone().text());
    const location = new URL(response.headers.get("Location") ?? "");
    assert.equal(location.origin + location.pathname, `${origin}/api/auth/callback/apple`);
    assert.equal(location.searchParams.get("code"), "apple-code");
  });
});

void describe("magic links", () => {
  const delivered: AuthMagicLinkEmail[] = [];
  const magicLink = {
    confirmationPath: "/sign-in/link",
    sendMagicLink: (email: AuthMagicLinkEmail) => {
      delivered.push(email);
      return Promise.resolve();
    },
  } as const;
  const emailOtpRateLimit = { max: 100, window: 60 };

  async function settle(): Promise<void> {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
    await Promise.all(backgroundTasks);
  }

  async function requestLink(auth: MultiUserAuthInstance, email: string): Promise<string> {
    delivered.length = 0;
    const response = await auth.handler(
      post("/sign-in/magic-link", {
        callbackURL: "https://evil.example.net",
        email,
        metadata: { a: 1 },
        name: "Chosen",
      }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual(await response.json(), { success: true });
    await settle();
    const url = delivered[0] ? new URL(delivered[0].url) : null;
    return new URLSearchParams(url?.hash.slice(1)).get("token") ?? "";
  }

  void it("signs in once with a link whose token is only stored as a digest", async () => {
    const auth = createAuth({ emailOtpRateLimit, magicLink });
    const token = await requestLink(auth, "link@example.com");
    assert.match(token, /^[A-Za-z]{32}$/u);
    assert.equal(delivered[0]?.url, `${origin}/sign-in/link#token=${token}`);
    assert.equal(delivered[0].expiresInMinutes, 10);

    const stored = await harness?.database.prepare("SELECT identifier, value FROM verification").all();
    assert.ok(stored && stored.results.length > 0);
    assert.equal(JSON.stringify(stored.results).includes(token), false);

    const signIn = await auth.handler(post("/magic-link/verify", { token }));
    assert.equal(signIn.status, 200, await signIn.clone().text());
    assert.deepEqual(await signIn.clone().json(), { success: true });
    const session = await auth.resolveSession(new Headers({ Cookie: readResponseCookies(signIn) }));
    assert.equal(session?.email, "link@example.com");
    const user = await harness?.database
      .prepare("SELECT name, emailVerified FROM user WHERE email = ?")
      .bind("link@example.com")
      .first();
    assert.deepEqual(user, { emailVerified: 1, name: "" });

    const replay = await auth.handler(post("/magic-link/verify", { token }));
    assert.equal(replay.status, 400);
    assert.equal(replay.headers.get("Set-Cookie"), null);
  });

  void it("does not use up the token when a mail scanner or another site opens it", async () => {
    const auth = createAuth({ emailOtpRateLimit, magicLink });
    const token = await requestLink(auth, "scanned@example.com");
    const opened = await auth.handler(
      new Request(`${origin}/api/auth/magic-link/verify?token=${token}`, { headers: requestHeaders() }),
    );
    assert.equal(opened.status, 404);
    const foreign = await auth.handler(post("/magic-link/verify", { token }, { Origin: "https://evil.example.net" }));
    assert.equal(foreign.status, 403);
    const signIn = await auth.handler(post("/magic-link/verify", { token }));
    assert.equal(signIn.status, 200, await signIn.clone().text());
  });

  void it("never issues a link for an unapproved address", async () => {
    const auth = createAuth({ emailOtpRateLimit, magicLink });
    events.length = 0;
    assert.equal(await requestLink(auth, "stranger@elsewhere.test"), "");
    assert.deepEqual(events, [{ email: "stranger@elsewhere.test", type: "magic_link_delivery_suppressed" }]);
  });

  void it("rejects a link when the application removed the member after sending it", async () => {
    let approved = true;
    const auth = createAuth({ authorizeEmail: () => approved, emailOtpRateLimit, magicLink });
    const token = await requestLink(auth, "removed@example.com");
    approved = false;
    const signIn = await auth.handler(post("/magic-link/verify", { token }));
    assert.equal(signIn.status, 400);
    assert.equal(signIn.headers.get("Set-Cookie"), null);
  });

  void it("gives every unusable token the same answer", async () => {
    const auth = createAuth({ emailOtpRateLimit, magicLink });
    const token = await requestLink(auth, "expired@example.com");
    await harness?.database
      .prepare("UPDATE verification SET expiresAt = ?")
      .bind(Date.now() - 1000)
      .run();
    const bodies = [{ token }, { token: "a".repeat(32) }, { token: "short" }, { token: ["a"] }, {}];
    const answers = await Promise.all(
      bodies.map(async (body) => {
        const response = await auth.handler(post("/magic-link/verify", body));
        return { body: await response.json(), status: response.status };
      }),
    );
    for (const answer of answers) {
      assert.deepEqual(answer, {
        body: { code: "INVALID_MAGIC_LINK", message: "This sign-in link is invalid or has expired" },
        status: 400,
      });
    }
  });

  void it("reports a delivery failure without changing the response", async () => {
    events.length = 0;
    const auth = createAuth({
      emailOtpRateLimit,
      magicLink: { ...magicLink, sendMagicLink: () => Promise.reject(new Error("provider unavailable")) },
    });
    assert.equal(await requestLink(auth, "failing@example.com"), "");
    assert.deepEqual(events, [
      { email: "failing@example.com", type: "magic_link_requested" },
      { email: "failing@example.com", type: "magic_link_delivery_failed" },
    ]);
  });

  void it("reports a throttled link request without changing the response", async () => {
    const auth = createAuth({ emailOtpRateLimit: { max: 1, window: 600 }, magicLink });
    const ip = { "CF-Connecting-IP": "10.1.9.9" };
    const request = async (): Promise<void> => {
      const response = await auth.handler(post("/sign-in/magic-link", { email: "throttled@example.com" }, ip));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { success: true });
      await settle();
    };
    delivered.length = 0;
    events.length = 0;
    await request();
    await request();
    assert.equal(delivered.length, 1);
    assert.deepEqual(events, [
      { email: "throttled@example.com", type: "magic_link_requested" },
      { email: "throttled@example.com", type: "magic_link_request_throttled" },
    ]);
  });

  void it("stays off unless configured and rejects unsafe configuration", async () => {
    const response = await createAuth().handler(post("/sign-in/magic-link", { email: memberEmail }));
    assert.equal(response.status, 404);
    for (const confirmationPath of ["//evil.example.net", "/\\evil.example.net", "/link#x", "link"]) {
      assert.throws(
        () => createAuth({ magicLink: { ...magicLink, confirmationPath: confirmationPath as `/${string}` } }),
        /auth_magic_link_confirmation_path_invalid/u,
      );
    }
    assert.throws(
      () => createAuth({ magicLink: { ...magicLink, expiresIn: 86_400 } }),
      /auth_magic_link_lifetime_invalid/u,
    );
  });

  void it("covers links with the default Turnstile protection", async () => {
    const auth = createAuth({
      emailOtpRateLimit,
      magicLink,
      turnstile: { secretKey: "turnstile-secret-key-for-tests" },
    });
    assert.equal(await requestLink(auth, "captcha@example.com"), "");
  });
});

void describe("OpenID Connect providers", () => {
  const issuer = "https://idp.example.org";
  const oidcProvider = { clientId: "workspace", clientSecret: "oidc-secret", id: "acme", issuer };
  const originalFetch = globalThis.fetch;
  let claims: Record<string, unknown> = {};
  let idpAvailable = true;
  let signingKey: CryptoKey;
  let publicJwk: JsonWebKey;
  let discoveryRequests = 0;
  let tokenRequest: URLSearchParams | null = null;

  async function signedToken(payload: Record<string, unknown>): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const body = { aud: "workspace", exp: now + 300, iat: now, iss: issuer, sub: "acme-user", ...payload };
    const content = `${base64url(JSON.stringify({ alg: "RS256", kid: "test" }))}.${base64url(JSON.stringify(body))}`;
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signingKey, new TextEncoder().encode(content));
    return `${content}.${base64url(signature)}`;
  }

  before(async () => {
    const pair = await crypto.subtle.generateKey(
      { hash: "SHA-256", modulusLength: 2048, name: "RSASSA-PKCS1-v1_5", publicExponent: new Uint8Array([1, 0, 1]) },
      true,
      ["sign", "verify"],
    );
    signingKey = pair.privateKey;
    publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.origin !== issuer) return originalFetch(input, init);
      if (!idpAvailable) throw new TypeError("identity provider unavailable");
      if (url.pathname === "/.well-known/openid-configuration") {
        discoveryRequests += 1;
        return Response.json({
          authorization_endpoint: `${issuer}/authorize`,
          id_token_signing_alg_values_supported: ["RS256"],
          issuer,
          jwks_uri: `${issuer}/jwks`,
          token_endpoint: `${issuer}/token`,
        });
      }
      if (url.pathname === "/jwks") return Response.json({ keys: [{ ...publicJwk, alg: "RS256", kid: "test" }] });
      assert.equal(url.pathname, "/token");
      tokenRequest = new URLSearchParams(await request.text());
      return Response.json({ access_token: "access", id_token: await signedToken(claims), token_type: "Bearer" });
    };
  });

  after(() => {
    globalThis.fetch = originalFetch;
  });

  async function signIn(auth: MultiUserAuthInstance, email: string, extra: Record<string, unknown> = {}) {
    const start = await auth.handler(post("/sign-in/social", { callbackURL: "/dashboard", provider: "acme" }));
    assert.equal(start.status, 200, await start.clone().text());
    const { url } = await start.json<{ url: string }>();
    const authorization = new URL(url);
    claims = { email, email_verified: true, nonce: authorization.searchParams.get("nonce"), ...extra };
    const callback = new URL(`${origin}/api/auth/callback/acme`);
    callback.searchParams.set("code", "code");
    callback.searchParams.set("state", authorization.searchParams.get("state") ?? "");
    const headers = requestHeaders({ Cookie: readResponseCookies(start) });
    headers.delete("Origin");
    const response = await auth.handler(new Request(callback, { headers }));
    return { authorization, response };
  }

  function sessionFrom(auth: MultiUserAuthInstance, response: Response) {
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    return auth.resolveSession(new Headers({ Cookie: cookie }));
  }

  void it("signs in through discovery, PKCE, a nonce, and a verified ID token", async () => {
    const auth = createAuth({ oidcProviders: [oidcProvider] });
    const { authorization, response } = await signIn(auth, "oidc@example.com");
    assert.equal(authorization.origin, issuer);
    assert.equal(authorization.searchParams.get("redirect_uri"), `${origin}/api/auth/callback/acme`);
    assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
    assert.deepEqual(authorization.searchParams.get("scope")?.split(" ").toSorted(), ["email", "openid", "profile"]);
    assert.ok(authorization.searchParams.get("nonce"));
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("Location"), "/dashboard");
    assert.ok(tokenRequest?.get("code_verifier"));
    assert.equal((await sessionFrom(auth, response))?.email, "oidc@example.com");
  });

  void it("creates no session for an unapproved, unverified, replayed, or foreign identity", async () => {
    const auth = createAuth({ oidcProviders: [oidcProvider] });
    const attempts = [
      { email: "stranger@elsewhere.test", extra: {} },
      { email: "unverified@example.com", extra: { email_verified: false } },
      { email: "missing@example.com", extra: { email_verified: undefined } },
      { email: "replayed@example.com", extra: { nonce: "another-sign-in" } },
      { email: "audience@example.com", extra: { aud: "another-client" } },
      { email: "issuer@example.com", extra: { iss: "https://evil.example.net" } },
    ];
    for (const [index, { email, extra }] of attempts.entries()) {
      const { response } = await signIn(auth, email, { sub: `rejected-${index}`, ...extra });
      assert.equal(response.status, 302);
      assert.ok(new URL(response.headers.get("Location") ?? "", origin).searchParams.get("error"), email);
      assert.equal(await sessionFrom(auth, response), null, email);
      const user = await harness?.database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
      assert.equal(user, null, email);
    }
  });

  void it("accepts a directory without email_verified only when the application trusts it", async () => {
    const auth = createAuth({ oidcProviders: [{ ...oidcProvider, trustEmail: true }] });
    const { response } = await signIn(auth, "directory@example.com", { email_verified: undefined, sub: "directory" });
    assert.equal((await sessionFrom(auth, response))?.email, "directory@example.com");
  });

  void it("revokes access at the next request and lets a removed session start over", async () => {
    let approved = true;
    const auth = createAuth({ authorizeEmail: () => approved, oidcProviders: [oidcProvider] });
    const { response } = await signIn(auth, "revoked@example.com", { sub: "revoked" });
    assert.ok(await sessionFrom(auth, response));
    approved = false;
    assert.equal(await sessionFrom(auth, response), null);
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const restart = await auth.handler(post("/sign-in/social", { provider: "acme" }, { Cookie: cookie }));
    assert.equal(restart.status, 200, await restart.clone().text());
  });

  void it("lists and unlinks the provider account and reports both changes", async () => {
    events.length = 0;
    const auth = createAuth({ oidcProviders: [oidcProvider] });
    const { response } = await signIn(auth, "linked@example.com", { sub: "linked" });
    const Cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const list = await auth.handler(
      new Request(`${origin}/api/auth/list-accounts`, { headers: requestHeaders({ Cookie }) }),
    );
    const accounts = await list.json<{ id: string; providerId: string }[]>();
    assert.deepEqual(
      accounts.map(({ providerId }) => providerId),
      ["acme"],
    );
    const unlink = await auth.handler(post("/unlink-account", { accountId: accounts[0]?.id }, { Cookie }));
    assert.equal(unlink.status, 200, await unlink.clone().text());
    assert.deepEqual(
      events.map(({ type }) => type).filter((type) => type.startsWith("provider_account")),
      ["provider_account_linked", "provider_account_unlinked"],
    );
  });

  void it("keeps other sign-in methods independent of the identity provider", async () => {
    idpAvailable = false;
    discoveryRequests = 0;
    try {
      const auth = createAuth({ oidcProviders: [oidcProvider] });
      const code = await auth.handler(post("/sign-in/email-otp", { email: memberEmail, otp: "000000" }));
      assert.equal(code.status, 400);
      const failed = await auth.handler(post("/sign-in/social", { provider: "acme" }));
      assert.notEqual(failed.status, 200);
      idpAvailable = true;
      const recovered = await auth.handler(post("/sign-in/social", { provider: "acme" }));
      assert.equal(recovered.status, 200, await recovered.clone().text());
      assert.equal(discoveryRequests, 1);
    } finally {
      idpAvailable = true;
    }
  });

  void it("signs a native app in with a provider ID token and refuses a redirect flow", async () => {
    const auth = createAuth({ nativeClients: true, oidcProviders: [oidcProvider] });
    const nativePost = (body: Record<string, unknown>) => {
      const request = post("/sign-in/social", body, { [NATIVE_AUTH_CLIENT_HEADER]: "native" });
      request.headers.delete("Origin");
      return request;
    };
    const token = await signedToken({ email: "native@example.com", email_verified: true, nonce: "n", sub: "native" });
    const response = await auth.handler(nativePost({ idToken: { nonce: "n", token }, provider: "acme" }));
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get("Set-Cookie"), null);
    const bearer = response.headers.get(NATIVE_AUTH_TOKEN_HEADER);
    assert.ok(bearer);
    const session = await auth.resolveSession(new Headers({ Authorization: `Bearer ${bearer}` }));
    assert.equal(session?.email, "native@example.com");

    const wrongNonce = await auth.handler(nativePost({ idToken: { nonce: "other", token }, provider: "acme" }));
    assert.equal(wrongNonce.status, 401);
    const redirect = await auth.handler(nativePost({ provider: "acme" }));
    assert.equal(redirect.status, 403);
  });

  void it("works together with agent access", async () => {
    const agentHarness = await createAuthD1TestHarness({ agentAccess: {}, databaseName: "auth-oidc-agent-test" });
    try {
      const auth = createAuth({
        agentAccess: {
          consentPage: "/consent",
          loginPage: "/sign-in",
          resourcePath: "/mcp",
          scopes: ["calendar:read"],
        },
        database: agentHarness.database,
        oidcProviders: [oidcProvider],
      });
      const { response } = await signIn(auth, "agent@example.com", { sub: "agent" });
      assert.equal((await sessionFrom(auth, response))?.email, "agent@example.com");
      const metadata = new Request(`${origin}/.well-known/oauth-authorization-server/api/auth`);
      assert.equal((await auth.agentAccess?.authorizationMetadata(metadata))?.status, 200);
    } finally {
      await agentHarness.dispose();
    }
  });

  void it("rejects unsafe provider configuration", () => {
    const invalid = [
      [{ ...oidcProvider, issuer: "http://idp.example.org" }, /auth_oidc_issuer_invalid/u],
      [{ ...oidcProvider, issuer: "idp.example.org" }, /auth_oidc_issuer_invalid/u],
      [{ ...oidcProvider, id: "Not Valid" }, /auth_oidc_provider_id_invalid/u],
      [{ ...oidcProvider, clientId: " " }, /auth_oidc_client_id_invalid/u],
      [{ ...oidcProvider, clientSecret: "" }, /auth_oidc_client_secret_invalid/u],
    ] as const;
    for (const [provider, error] of invalid) assert.throws(() => createAuth({ oidcProviders: [provider] }), error);
    assert.throws(() => createAuth({ oidcProviders: [oidcProvider, oidcProvider] }), /auth_oidc_provider_id_invalid/u);
    assert.throws(
      () =>
        createAuth({
          oidcProviders: [{ ...oidcProvider, id: "google" }],
          socialProviders: { google: { clientId: "id", clientSecret: "secret" } },
        }),
      /auth_oidc_provider_id_invalid/u,
    );
  });
});
