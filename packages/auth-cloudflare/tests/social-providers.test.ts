import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createAuthD1TestHarness, readResponseCookies } from "@santi020k/auth-testing";

import { type AuthSecurityEvent, createMultiUserAuth } from "../src/index.js";

const origin = "http://127.0.0.1:8787";
const approvedEmail = "approved@example.com";

/** An unsigned token: the test replaces signature verification and keeps Better Auth's own claim mapping. */
function googleIdToken(emailVerified: boolean): string {
  const encode = (value: object): string =>
    btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const claims = {
    aud: "test-client",
    email: approvedEmail,
    email_verified: emailVerified,
    iss: "https://accounts.google.com",
    name: "Provider user",
    sub: "provider-subject",
  };
  return `${encode({ alg: "none" })}.${encode(claims)}.signature`;
}

void describe("social provider admission", () => {
  void it("admits an approved address only when the provider verified it", async () => {
    const harness = await createAuthD1TestHarness();
    const events: AuthSecurityEvent[] = [];
    const tasks: Promise<void>[] = [];
    let emailVerified = false;
    let otp = "";
    try {
      const auth = createMultiUserAuth({
        appName: "Social provider integration test",
        authorizeEmail: (email) => email === approvedEmail,
        baseURL: origin,
        cookiePrefix: "integration-social",
        database: harness.database,
        onSecurityEvent: (event) => {
          events.push(event);
        },
        secret: "integration-test-secret-that-is-at-least-32-characters",
        sendVerificationOTP: (delivery) => {
          otp = delivery.otp;
          return Promise.resolve();
        },
        socialProviders: {
          google: {
            clientId: "test-client",
            clientSecret: "test-client-secret",
            verifyIdToken: () => Promise.resolve(true),
          },
        },
        waitUntil: (task) => {
          tasks.push(task);
        },
      });
      const post = (path: string, body: Record<string, unknown>): Promise<Response> =>
        auth.handler(
          new Request(`${origin}/api/auth${path}`, {
            body: JSON.stringify(body),
            headers: { "CF-Connecting-IP": "127.0.0.1", "Content-Type": "application/json", Origin: origin },
            method: "POST",
          }),
        );
      const signInWithProvider = () =>
        post("/sign-in/social", { idToken: { token: googleIdToken(emailVerified) }, provider: "google" });
      const countRows = async (): Promise<unknown> =>
        harness.database
          .prepare(
            "SELECT (SELECT COUNT(*) FROM user) AS users, (SELECT COUNT(*) FROM account) AS accounts, (SELECT COUNT(*) FROM session) AS sessions",
          )
          .first();

      const unverified = await signInWithProvider();
      assert.deepEqual(await countRows(), { accounts: 0, sessions: 0, users: 0 });
      assert.equal(unverified.status, 403);
      assert.equal(unverified.headers.get("Set-Cookie"), null);
      assert.deepEqual(await unverified.json(), {
        code: "provider_email_not_verified",
        message: "provider_email_not_verified",
      });
      assert.deepEqual(events, [{ email: approvedEmail, path: "oauth", type: "credentials_rejected" }]);

      emailVerified = true;
      const verified = await signInWithProvider();
      assert.equal(verified.status, 200, await verified.clone().text());
      const session = await auth.resolveSession(new Headers({ Cookie: readResponseCookies(verified) }));
      assert.equal(session?.email, approvedEmail);
      assert.deepEqual(await countRows(), { accounts: 1, sessions: 1, users: 1 });

      // A linked account is checked again on every sign-in.
      emailVerified = false;
      assert.equal((await signInWithProvider()).status, 403);
      assert.deepEqual(await countRows(), { accounts: 1, sessions: 1, users: 1 });

      // Email codes prove control of the address themselves and do not depend on the provider.
      const send = await post("/email-otp/send-verification-otp", { email: approvedEmail, type: "sign-in" });
      assert.equal(send.status, 200);
      await Promise.all(tasks);
      const emailCode = await post("/sign-in/email-otp", { email: approvedEmail, otp });
      assert.equal(emailCode.status, 200, await emailCode.clone().text());
    } finally {
      await harness.dispose();
    }
  });
});
