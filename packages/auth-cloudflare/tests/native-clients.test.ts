import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { type AuthD1TestHarness, createAuthD1TestHarness, readResponseCookie } from "@santi020k/auth-testing";

import {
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
  codes.delete(email);
  const send = await instance.handler(post("native", "/email-otp/send-verification-otp", { email, type: "sign-in" }));
  assert.equal(send.status, 200, await send.clone().text());
  const otp = await waitForCode(email);
  return instance.handler(post("native", "/sign-in/email-otp", { email, otp }));
}

function createAuth(nativeClients: boolean, cookiePrefix: string): MultiUserAuthInstance {
  assert.ok(harness);
  return createMultiUserAuth({
    appName: "Native client test",
    authorizeEmail: (email) => email === memberEmail,
    baseURL: origin,
    cookiePrefix,
    database: harness.database,
    nativeClients,
    secret,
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
    assert.ok(readResponseCookie(signIn));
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

  void it("refuses native clients unless the consumer opts in", async () => {
    const response = await browserOnlyAuth.handler(
      post("native", "/email-otp/send-verification-otp", { email: memberEmail, type: "sign-in" }),
    );
    assert.equal(response.status, 403);
  });
});
