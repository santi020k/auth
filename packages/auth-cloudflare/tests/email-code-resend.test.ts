import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { type AuthD1TestHarness, createAuthD1TestHarness } from "@santi020k/auth-testing";

import { type AuthEmail, type AuthSecurityEvent, createOwnerAuth, type OwnerAuthInstance } from "../src/index.js";

const origin = "http://127.0.0.1:8787";
const secret = "resend-test-secret-that-is-at-least-32-characters";
const roomyLimit = { max: 100, window: 60 };

let harness: AuthD1TestHarness;
let ipSuffix = 1;

function nextIp(): string {
  ipSuffix += 1;
  return `10.0.${Math.floor(ipSuffix / 250)}.${ipSuffix % 250}`;
}

function post(path: string, body: Record<string, unknown>, ip = nextIp()): Request {
  return new Request(`${origin}/api/auth${path}`, {
    body: JSON.stringify(body),
    headers: { "CF-Connecting-IP": ip, "Content-Type": "application/json", Origin: origin },
    method: "POST",
  });
}

interface Fixture {
  auth: OwnerAuthInstance;
  delivered: string[];
  email: string;
  events: AuthSecurityEvent[];
  request(ip?: string): Promise<void>;
  settle(): Promise<void>;
  signIn(otp: string): Promise<number>;
}

function createFixture(
  name: string,
  options: {
    emailOtpRateLimit?: { max: number; window: number };
    send?: (email: AuthEmail) => Promise<void>;
  } = {},
): Fixture {
  const email = `${name}@example.com`;
  const delivered: string[] = [];
  const events: AuthSecurityEvent[] = [];
  const tasks: Promise<void>[] = [];
  const auth = createOwnerAuth({
    appName: `Resend ${name}`,
    baseURL: origin,
    cookiePrefix: `resend-${name}`,
    database: harness.database,
    emailOtpRateLimit: options.emailOtpRateLimit ?? roomyLimit,
    onSecurityEvent: (event) => {
      events.push(event);
    },
    ownerEmail: email,
    secret,
    sendVerificationOTP: async (message) => {
      await options.send?.(message);
      delivered.push(message.otp);
    },
    waitUntil: (task) => {
      tasks.push(task);
    },
  });
  async function settle(): Promise<void> {
    while (tasks.length > 0) await Promise.all(tasks.splice(0));
  }
  return {
    auth,
    delivered,
    email,
    events,
    request: async (ip) => {
      const response = await auth.handler(post("/email-otp/send-verification-otp", { email, type: "sign-in" }, ip));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { success: true });
    },
    settle,
    signIn: async (otp) => {
      const response = await auth.handler(post("/sign-in/email-otp", { email, otp }));
      await response.body?.cancel();
      return response.status;
    },
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, resolve: release };
}

before(async () => {
  harness = await createAuthD1TestHarness({ databaseName: "auth-resend-test" });
});

after(async () => {
  await harness.dispose();
});

void describe("repeated email code requests", () => {
  void it("accepts only the most recent code after a resend", async () => {
    const fixture = createFixture("sequential");
    await fixture.request();
    await fixture.settle();
    await fixture.request();
    await fixture.settle();

    const [first, second] = fixture.delivered;
    assert.ok(first && second);
    assert.notEqual(first, second);
    assert.equal(await fixture.signIn(first), 400);
    assert.equal(await fixture.signIn(second), 200);
    assert.equal(await fixture.signIn(second), 400, "a code works once");
  });

  void it("counts attempts with a replaced code against the current one", async () => {
    const fixture = createFixture("stale-attempts");
    await fixture.request();
    await fixture.settle();
    await fixture.request();
    await fixture.settle();

    const [stale, current] = fixture.delivered;
    assert.ok(stale && current);
    for (let attempt = 0; attempt < 5; attempt += 1) assert.equal(await fixture.signIn(stale), 400);
    assert.equal(await fixture.signIn(current), 400, "five failed attempts exhaust the current code");

    await fixture.request();
    await fixture.settle();
    const fresh = fixture.delivered.at(-1);
    assert.ok(fresh);
    assert.equal(await fixture.signIn(fresh), 200, "a new request recovers from an exhausted code");
  });

  void it("leaves exactly one valid code when requests overlap", async () => {
    const fixture = createFixture("overlapping");
    await Promise.all([fixture.request(), fixture.request(), fixture.request()]);
    await fixture.settle();

    assert.equal(fixture.delivered.length, 3);
    const rows = await harness.database
      .prepare("SELECT COUNT(*) AS total FROM verification WHERE identifier = ?")
      .bind(`sign-in-otp-${fixture.email}`)
      .first<{ total: number }>();
    assert.deepEqual(rows, { total: 1 });

    let accepted = 0;
    for (const otp of new Set(fixture.delivered)) if ((await fixture.signIn(otp)) === 200) accepted += 1;
    assert.equal(accepted, 1);
  });

  void it("accepts the latest stored code even when emails arrive out of order", async () => {
    const releases = [deferred(), deferred()];
    let calls = 0;
    const fixture = createFixture("delayed", {
      send: () => releases[calls++]?.promise ?? Promise.resolve(),
    });
    // Issue the second code only after the first is stored, so the issue order is known.
    await fixture.request();
    while (calls < 1) await new Promise((resolve) => setTimeout(resolve, 5));
    await fixture.request();
    while (calls < 2) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(fixture.delivered.length, 0, "both deliveries are still pending");

    // The provider finishes the second email first, so the first email is the last one to arrive.
    releases[1]?.resolve();
    releases[0]?.resolve();
    await fixture.settle();
    assert.equal(fixture.delivered.length, 2);
    const [arrivedFirst, arrivedLast] = fixture.delivered;
    assert.ok(arrivedFirst && arrivedLast);
    assert.equal(await fixture.signIn(arrivedLast), 400, "the email that arrives last can hold the replaced code");
    assert.equal(await fixture.signIn(arrivedFirst), 200);
  });

  void it("lets a retry succeed after a failed delivery", async () => {
    let failNext = true;
    const fixture = createFixture("retry", {
      send: () => {
        if (!failNext) return Promise.resolve();
        failNext = false;
        return Promise.reject(new Error("provider unavailable"));
      },
    });
    await fixture.request();
    await fixture.settle();
    assert.deepEqual(fixture.delivered, []);
    assert.deepEqual(
      fixture.events.map((event) => event.type),
      ["email_otp_requested", "email_otp_delivery_failed"],
    );

    await fixture.request();
    await fixture.settle();
    const [otp] = fixture.delivered;
    assert.ok(otp);
    assert.equal(await fixture.signIn(otp), 200);
  });

  void it("reports a throttled resend without changing the response or the delivered code", async () => {
    const fixture = createFixture("throttled", { emailOtpRateLimit: { max: 2, window: 600 } });
    const ip = nextIp();
    for (let request = 0; request < 3; request += 1) {
      await fixture.request(ip);
      await fixture.settle();
    }

    assert.equal(fixture.delivered.length, 2, "the third request sends no email");
    assert.deepEqual(
      fixture.events.map((event) => event.type),
      ["email_otp_requested", "email_otp_requested", "email_otp_request_throttled"],
    );
    assert.deepEqual(fixture.events.at(-1), { email: fixture.email, type: "email_otp_request_throttled" });
    const latest = fixture.delivered.at(-1);
    assert.ok(latest);
    assert.equal(await fixture.signIn(latest), 200, "the last delivered code stays valid");
  });
});
