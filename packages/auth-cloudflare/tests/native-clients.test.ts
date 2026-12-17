import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { type AuthD1TestHarness, createAuthD1TestHarness, readResponseCookies } from "@santi020k/auth-testing";

import {
  type AuthVersionedSecret,
  createMultiUserAuth,
  isNativeAuthRequest,
  type MultiUserAuthInstance,
  NATIVE_AUTH_CLIENT_HEADER,
  NATIVE_AUTH_CLIENT_VALUE,
  NATIVE_AUTH_TOKEN_HEADER,
} from "../src/index.js";

const origin = "http://127.0.0.1:8787";
const memberEmail = "guardian@example.com";
const secret = "native-client-test-secret-that-is-at-least-32-characters";

let harness: AuthD1TestHarness | undefined;
let auth: MultiUserAuthInstance;
let browserOnlyAuth: MultiUserAuthInstance;
let requestIpSuffix = 1;
const codes = new Map<string, string>();
const backgroundTasks: Promise<void>[] = [];

type ClientKind = "browser" | "native" | "native-with-origin" | "no-origin";

function headersFor(kind: ClientKind, extra: Record<string, string> = {}): Headers {
  requestIpSuffix += 1;
  const headers = new Headers({ "CF-Connecting-IP": `10.0.0.${requestIpSuffix}`, ...extra });
  if (kind === "browser" || kind === "native-with-origin") headers.set("Origin", origin);
  if (kind === "native" || kind === "native-with-origin")
    headers.set(NATIVE_AUTH_CLIENT_HEADER, NATIVE_AUTH_CLIENT_VALUE);
  return headers;
}

function post(
  kind: ClientKind,
  path: string,
  body: Record<string, unknown>,
  extra: Record<string, string> = {},
): Request {
  const headers = headersFor(kind, { "Content-Type": "application/json", ...extra });
  return new Request(`${origin}/api/auth${path}`, { body: JSON.stringify(body), headers, method: "POST" });
}

async function waitForCode(email: string): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const code = codes.get(email);
    if (code) return code;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  assert.fail("Timed out waiting for the email OTP");
}

async function nativeSignIn(instance: MultiUserAuthInstance, email: string): Promise<Response> {
  // Let deliveries started by earlier requests land first so the code read below is this one.
  await Promise.all(backgroundTasks);
  codes.delete(email);
  const send = await instance.handler(post("native", "/email-otp/send-verification-otp", { email, type: "sign-in" }));
  assert.equal(send.status, 200, await send.clone().text());
  const otp = await waitForCode(email);
  return instance.handler(post("native", "/sign-in/email-otp", { email, otp }));
}

function createAuth(
  nativeClients: boolean,
  cookiePrefix: string,
  secretOptions: { secret: string } | { secrets: AuthVersionedSecret[]; legacySecret?: string } = { secret },
): MultiUserAuthInstance {
  assert.ok(harness);
  return createMultiUserAuth({
    appName: "Native client test",
    authorizeEmail: (email) => email === memberEmail,
    baseURL: origin,
    cookiePrefix,
    database: harness.database,
    // These tests sign the same address in repeatedly; the package defaults allow three codes per IP and five per
    // address.
    emailAddressRateLimit: { max: 100, window: 60 },
    emailOtpRateLimit: { max: 100, window: 60 },
    nativeClients,
    ...secretOptions,
    sendVerificationOTP: ({ email, otp }) => {
      codes.set(email, otp);
      return Promise.resolve();
    },
    waitUntil: (task) => {
      backgroundTasks.push(task);
    },
  });
}

before(async () => {
  harness = await createAuthD1TestHarness({ databaseName: "auth-native-client-test" });
  auth = createAuth(true, "native-test");
  browserOnlyAuth = createAuth(false, "browser-only-test");
});

after(async () => {
  await Promise.all(backgroundTasks);
  await harness?.dispose();
});

void describe("native email OTP clients", () => {
  void it("recognizes only requests without an Origin header that name themselves native", () => {
    const enabled = { nativeClients: true };
    assert.equal(isNativeAuthRequest(enabled, post("native", "/sign-out", {})), true);
    assert.equal(isNativeAuthRequest(enabled, post("native-with-origin", "/sign-out", {})), false);
    assert.equal(isNativeAuthRequest(enabled, post("no-origin", "/sign-out", {})), false);
    assert.equal(isNativeAuthRequest({ nativeClients: false }, post("native", "/sign-out", {})), false);
    assert.equal(isNativeAuthRequest({}, post("native", "/sign-out", {})), false);
  });

  void it("signs a native client in with a signed bearer token and no cookie", async () => {
    const signIn = await nativeSignIn(auth, memberEmail);
    assert.equal(signIn.status, 200, await signIn.clone().text());
    assert.equal(signIn.headers.get("Set-Cookie"), null);
    const token = signIn.headers.get(NATIVE_AUTH_TOKEN_HEADER);
    assert.ok(token);
    assert.match(token, /\./u);

    const identity = await auth.resolveSession(new Headers({ Authorization: `Bearer ${token}` }));
    assert.ok(identity);
    assert.equal(identity.email, memberEmail);

    const session = await auth.handler(
      new Request(`${origin}/api/auth/get-session`, {
        headers: headersFor("native", { Authorization: `Bearer ${token}` }),
      }),
    );
    assert.equal(session.status, 200);
    const body: unknown = await session.json();
    assert.ok(typeof body === "object" && body !== null && "user" in body);
  });

  void it("rejects the unsigned session token from the response body as a bearer credential", async () => {
    const signIn = await nativeSignIn(auth, memberEmail);
    const body: unknown = await signIn.json();
    assert.ok(typeof body === "object" && body !== null && "token" in body && typeof body.token === "string");
    assert.equal(await auth.resolveSession(new Headers({ Authorization: `Bearer ${body.token}` })), null);
  });

  void it("keeps native sessions valid while their original secret is retained", async () => {
    const previous = { value: secret, version: 1 };
    const current = { value: "rotated-native-client-test-secret-at-least-32-characters", version: 2 };
    const original = createAuth(true, "native-rotation-test", { secrets: [previous] });
    const retained = createAuth(true, "native-rotation-test", { secrets: [current, previous] });
    const legacy = createAuth(true, "native-rotation-test", { secrets: [current], legacySecret: previous.value });
    const retired = createAuth(true, "native-rotation-test", { secrets: [current] });

    const signIn = await nativeSignIn(original, memberEmail);
    assert.equal(signIn.status, 200, await signIn.clone().text());
    const token = signIn.headers.get(NATIVE_AUTH_TOKEN_HEADER);
    assert.ok(token);
    const bearer = { Authorization: `Bearer ${token}` };
    const identity = await original.resolveSession(new Headers(bearer));
    assert.ok(identity);
    assert.deepEqual(await retained.resolveSession(new Headers(bearer)), identity);
    assert.deepEqual(await legacy.resolveSession(new Headers(bearer)), identity);

    const getSession = (instance: MultiUserAuthInstance) =>
      instance.handler(new Request(`${origin}/api/auth/get-session`, { headers: headersFor("native", bearer) }));
    const session = await getSession(retained);
    assert.equal(session.status, 200);
    const body: unknown = await session.json();
    assert.ok(typeof body === "object" && body !== null && "session" in body);
    assert.equal(await retired.resolveSession(new Headers(bearer)), null);
    assert.equal(await (await getSession(retired)).json(), null);

    const renewedSignIn = await nativeSignIn(retained, memberEmail);
    assert.equal(renewedSignIn.status, 200, await renewedSignIn.clone().text());
    const renewedToken = renewedSignIn.headers.get(NATIVE_AUTH_TOKEN_HEADER);
    assert.ok(renewedToken);
    assert.ok(await retired.resolveSession(new Headers({ Authorization: `Bearer ${renewedToken}` })));
  });

  void it("revokes the bearer session on native sign-out", async () => {
    const signIn = await nativeSignIn(auth, memberEmail);
    const token = signIn.headers.get(NATIVE_AUTH_TOKEN_HEADER);
    assert.ok(token);
    const signOut = await auth.handler(post("native", "/sign-out", {}, { Authorization: `Bearer ${token}` }));
    assert.equal(signOut.status, 200, await signOut.clone().text());
    assert.equal(await auth.resolveSession(new Headers({ Authorization: `Bearer ${token}` })), null);
  });

  void it("keeps browser sign-in on cookies without exposing the bearer token", async () => {
    codes.delete(memberEmail);
    const send = await auth.handler(
      post("browser", "/email-otp/send-verification-otp", { email: memberEmail, type: "sign-in" }),
    );
    assert.equal(send.status, 200);
    const otp = await waitForCode(memberEmail);
    const signIn = await auth.handler(post("browser", "/sign-in/email-otp", { email: memberEmail, otp }));
    assert.equal(signIn.status, 200, await signIn.clone().text());
    assert.equal(signIn.headers.get(NATIVE_AUTH_TOKEN_HEADER), null);
    assert.doesNotMatch(signIn.headers.get("Access-Control-Expose-Headers") ?? "", /set-auth-token/iu);
    const cookie = readResponseCookies(signIn);
    const [cookieName, ...value] = cookie.split("=");
    assert.ok(cookieName);
    const browserValue = value.join("=");
    assert.ok(await auth.resolveSession(new Headers({ Cookie: cookie })));
    assert.ok(await auth.resolveSession(new Headers({ Authorization: "Bearer unrelated-token", Cookie: cookie })));
    assert.equal(await auth.resolveSession(new Headers({ Authorization: `Bearer ${browserValue}` })), null);
    const native = await nativeSignIn(auth, memberEmail);
    const credential = native.headers.get(NATIVE_AUTH_TOKEN_HEADER);
    assert.ok(credential);
    assert.equal(await auth.resolveSession(new Headers({ Cookie: `${cookieName}=${credential}` })), null);
    const cookieOnly = await auth.handler(
      new Request(`${origin}/api/auth/get-session`, {
        headers: headersFor("native", { Cookie: cookie }),
      }),
    );
    assert.equal(await cookieOnly.json(), null);
  });

  void it("rejects native-looking requests that carry a browser origin or omit the native header", async () => {
    const withOrigin = await auth.handler(
      post("native-with-origin", "/email-otp/send-verification-otp", { email: memberEmail, type: "sign-in" }),
    );
    assert.equal(withOrigin.status, 200, "the configured browser origin stays a browser request");
    assert.equal(withOrigin.headers.get(NATIVE_AUTH_TOKEN_HEADER), null);

    const withoutOrigin = await auth.handler(
      post("no-origin", "/email-otp/send-verification-otp", { email: memberEmail, type: "sign-in" }),
    );
    assert.equal(withoutOrigin.status, 403);

    const foreign = await auth.handler(
      post(
        "native",
        "/email-otp/send-verification-otp",
        { email: memberEmail, type: "sign-in" },
        {
          Origin: "https://attacker.example",
        },
      ),
    );
    assert.equal(foreign.status, 403);
  });

  void it("keeps passkey and other unsafe routes browser-only for native clients", async () => {
    const response = await auth.handler(post("native", "/passkey/verify-authentication", { response: {} }));
    assert.equal(response.status, 403);
    const revoke = await auth.handler(post("native", "/revoke-sessions", {}));
    assert.equal(revoke.status, 403);
  });

  void it("does not let a bearer token reach browser-only routes with a copied origin", async () => {
    const signIn = await nativeSignIn(auth, memberEmail);
    const token = signIn.headers.get(NATIVE_AUTH_TOKEN_HEADER);
    assert.ok(token, await signIn.clone().text());
    const bearer = { Authorization: `Bearer ${token}` };

    const sessions = await auth.handler(
      new Request(`${origin}/api/auth/list-sessions`, { headers: headersFor("browser", bearer) }),
    );
    assert.equal(sessions.status, 401);

    const revoke = await auth.handler(post("browser", "/revoke-sessions", {}, bearer));
    assert.equal(revoke.status, 401);
    assert.ok(await auth.resolveSession(new Headers(bearer)), "the session survives the forged request");

    const nativeList = await auth.handler(
      new Request(`${origin}/api/auth/list-sessions`, { headers: headersFor("native", bearer) }),
    );
    assert.equal(nativeList.status, 403);
  });

  void it("rejects a browser preflight that asks for the native header and a null origin", async () => {
    const preflight = await auth.handler(
      new Request(`${origin}/api/auth/sign-in/email-otp`, {
        headers: {
          "Access-Control-Request-Headers": `content-type, ${NATIVE_AUTH_CLIENT_HEADER.toLowerCase()}`,
          "Access-Control-Request-Method": "POST",
          Origin: origin,
        },
        method: "OPTIONS",
      }),
    );
    assert.equal(preflight.status, 403);

    const sandboxed = await auth.handler(
      post("native", "/email-otp/send-verification-otp", { email: memberEmail, type: "sign-in" }, { Origin: "null" }),
    );
    assert.equal(sandboxed.status, 403);
  });

  void it("ignores bearer tokens when native clients are off", async () => {
    const signIn = await nativeSignIn(auth, memberEmail);
    const token = signIn.headers.get(NATIVE_AUTH_TOKEN_HEADER);
    assert.ok(token);
    assert.equal(await browserOnlyAuth.resolveSession(new Headers({ Authorization: `Bearer ${token}` })), null);
  });

  void it("rejects Turnstile together with native clients", () => {
    assert.ok(harness);
    const database = harness.database;
    assert.throws(
      () =>
        createMultiUserAuth({
          appName: "Native and Turnstile",
          authorizeEmail: () => true,
          baseURL: origin,
          cookiePrefix: "native-turnstile",
          database,
          nativeClients: true,
          secret,
          sendVerificationOTP: () => Promise.resolve(),
          turnstile: { secretKey: "turnstile-secret-key-for-tests" },
          waitUntil: () => undefined,
        }),
      /auth_turnstile_native_clients_unsupported/u,
    );
  });

  void it("refuses native clients unless the consumer opts in", async () => {
    const response = await browserOnlyAuth.handler(
      post("native", "/email-otp/send-verification-otp", { email: memberEmail, type: "sign-in" }),
    );
    assert.equal(response.status, 403);
  });
});
