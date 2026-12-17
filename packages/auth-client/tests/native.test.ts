import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { setImmediate } from "node:timers/promises";

import {
  createNativeAuthClient,
  NATIVE_AUTH_CLIENT_HEADER,
  NATIVE_AUTH_CLIENT_VALUE,
  NATIVE_AUTH_TOKEN_HEADER,
  type NativeAuthTokenStore,
} from "../src/native.js";

const baseURL = "https://api.example.com";
const signedToken = "session-token-value.signature-value-for-tests";
const sessionBody = {
  session: { createdAt: "2026-11-01T00:00:00.000Z", expiresAt: "2026-12-01T00:00:00.000Z", id: "session-1" },
  user: { email: "guardian@example.com", id: "user-1" },
};

interface RecordedRequest {
  redirect: RequestRedirect | undefined;
  credentials: RequestCredentials | undefined;
  headers: Headers;
  method: string;
  url: string;
}

function memoryStore(initial: string | null = null): NativeAuthTokenStore & { value: string | null } {
  const store = {
    clear: () => {
      store.value = null;
      return Promise.resolve();
    },
    get: () => Promise.resolve(store.value),
    set: (token: string) => {
      store.value = token;
      return Promise.resolve();
    },
    value: initial,
  };
  return store;
}

function fakeServer(routes: Record<string, (request: RecordedRequest) => Response>) {
  const requests: RecordedRequest[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    const recorded: RecordedRequest = {
      credentials: init?.credentials,
      redirect: init?.redirect,
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
      url: input instanceof Request ? input.url : String(input),
    };
    requests.push(recorded);
    const route = routes[`${recorded.method} ${new URL(recorded.url).pathname}`];
    return Promise.resolve(route ? route(recorded) : Response.json({ code: "not_found" }, { status: 404 }));
  };
  return { fetchImpl, requests };
}

void describe("native auth client", () => {
  void it("requires a same-origin path before sending credentials", async () => {
    const server = fakeServer({});
    const client = createNativeAuthClient({ baseURL, tokenStore: memoryStore(signedToken), fetch: server.fetchImpl });
    for (const path of ["//other.example/resource", "invalid"] as const) {
      await assert.rejects(client.fetch(path as `/${string}`), /auth_client_path_invalid/u);
    }
    assert.equal(server.requests.length, 0);
  });

  void it("signs in, stores the signed token, and attaches it as a bearer credential", async () => {
    const store = memoryStore();
    const server = fakeServer({
      "GET /api/auth/get-session": (request) =>
        request.headers.get("Authorization") === `Bearer ${signedToken}`
          ? Response.json(sessionBody)
          : Response.json(null),
      "POST /api/auth/sign-in/email-otp": () =>
        Response.json({ token: "raw" }, { headers: { [NATIVE_AUTH_TOKEN_HEADER]: signedToken } }),
    });
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, tokenStore: store });

    const result = await client.signInWithEmailOtp("guardian@example.com", "123456");

    if (!result.ok) assert.fail(result.error.code);
    assert.equal(result.data.email, "guardian@example.com");
    assert.equal(store.value, signedToken);
    const signIn = server.requests[0];
    assert.ok(signIn);
    assert.equal(signIn.headers.get(NATIVE_AUTH_CLIENT_HEADER), NATIVE_AUTH_CLIENT_VALUE);
    assert.equal(signIn.credentials, "omit");
    assert.equal(signIn.headers.get("Origin"), null);
  });

  void it("fails closed when the server issues no native token", async () => {
    const store = memoryStore();
    const server = fakeServer({ "POST /api/auth/sign-in/email-otp": () => Response.json({ token: "raw" }) });
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, tokenStore: store });

    const result = await client.signInWithEmailOtp("guardian@example.com", "123456");

    if (result.ok) assert.fail("expected a failure");
    assert.equal(result.error.code, "auth_native_token_missing");
    assert.equal(store.value, null);
  });

  void it("reports server failures with their status and code", async () => {
    const server = fakeServer({
      "POST /api/auth/sign-in/email-otp": () =>
        Response.json({ code: "INVALID_OTP", message: "Invalid OTP" }, { status: 400 }),
    });
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, tokenStore: memoryStore() });

    const result = await client.signInWithEmailOtp("guardian@example.com", "000000");

    if (result.ok) assert.fail("expected a failure");
    assert.equal(result.error.code, "invalid_otp");
    assert.equal(result.error.status, 400);
  });

  void it("requests a code with the native header and no credentials", async () => {
    const server = fakeServer({
      "POST /api/auth/email-otp/send-verification-otp": () => Response.json({ success: true }),
    });
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, tokenStore: memoryStore() });

    assert.equal((await client.requestEmailOtp("guardian@example.com")).ok, true);
    const sent = server.requests[0];
    assert.ok(sent);
    assert.equal(sent.headers.get("Content-Type"), "application/json");
    assert.equal(sent.headers.get(NATIVE_AUTH_CLIENT_HEADER), NATIVE_AUTH_CLIENT_VALUE);
  });

  void it("drops a token the server no longer accepts", async () => {
    const store = memoryStore(signedToken);
    const server = fakeServer({ "GET /api/auth/get-session": () => Response.json(null) });
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, tokenStore: store });

    const result = await client.getSession();

    assert.deepEqual(result, { data: null, error: null, ok: true });
    assert.equal(store.value, null);
  });

  void it("keeps the token when the server cannot be reached", async () => {
    const store = memoryStore(signedToken);
    const client = createNativeAuthClient({
      baseURL,
      fetch: () => Promise.reject(new TypeError("Network request failed")),
      tokenStore: store,
    });

    const result = await client.getSession();

    assert.equal(result.ok, false);
    assert.equal(store.value, signedToken);
  });

  void it("always forgets the local token on sign-out, even offline", async () => {
    const store = memoryStore(signedToken);
    const client = createNativeAuthClient({
      baseURL,
      fetch: () => Promise.reject(new TypeError("Network request failed")),
      tokenStore: store,
    });

    const result = await client.signOut();

    assert.equal(result.ok, false);
    assert.equal(store.value, null);
  });

  void it("clears the token while a transport holds an unread clone of a redirected sign-out response", async () => {
    const store = memoryStore(signedToken);
    const response = new Response(new ReadableStream<Uint8Array>());
    Object.defineProperty(response, "redirected", { value: true });
    const clone = response.clone();
    const server = fakeServer({ "POST /api/auth/sign-out": () => response });
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, tokenStore: store });

    try {
      const result = await Promise.race([client.signOut(), setImmediate()]);
      assert.equal(result?.error?.diagnostic?.message, "auth_client_redirect_rejected");
      assert.equal(store.value, null);
      assert.equal(response.bodyUsed, true);
    } finally {
      await Promise.all([response.body?.cancel(), clone.body?.cancel()]);
    }
  });

  void it("signs out locally without a request when no token is stored", async () => {
    const server = fakeServer({});
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, tokenStore: memoryStore() });

    assert.deepEqual(await client.signOut(), { data: undefined, error: null, ok: true });
    assert.equal(server.requests.length, 0);
  });

  void it("reports sign-out as a result even when clearing the store fails", async () => {
    const store = memoryStore(signedToken);
    store.clear = () => Promise.reject(new Error("keychain unavailable"));
    const server = fakeServer({ "POST /api/auth/sign-out": () => Response.json({ success: true }) });
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, tokenStore: store });

    assert.equal((await client.signOut()).ok, true);
  });

  void it("uses credentialed cookies without the native header in browser mode", async () => {
    const server = fakeServer({
      "GET /api/auth/get-session": () => Response.json(sessionBody),
      "POST /api/auth/sign-in/email-otp": () => Response.json({ token: "raw" }),
    });
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, mode: "browser" });

    const result = await client.signInWithEmailOtp("guardian@example.com", "123456");

    assert.equal(result.ok, true);
    assert.equal(client.mode, "browser");
    for (const request of server.requests) {
      assert.equal(request.credentials, "include");
      assert.equal(request.headers.get(NATIVE_AUTH_CLIENT_HEADER), null);
      assert.equal(request.headers.get("Authorization"), null);
    }
  });

  void it("authorizes application requests to the same API", async () => {
    const server = fakeServer({ "GET /api/session": () => Response.json({ ok: true }) });
    const client = createNativeAuthClient({ baseURL, fetch: server.fetchImpl, tokenStore: memoryStore(signedToken) });

    const response = await client.fetch("/api/session");

    assert.equal(response.status, 200);
    const sent = server.requests[0];
    assert.ok(sent);
    assert.equal(sent.redirect, "error");
    assert.equal(sent.headers.get("Authorization"), `Bearer ${signedToken}`);
  });

  void it("rejects a redirected response from a transport that follows redirects", async () => {
    const requests: string[] = [];
    const server = createServer((request, response) => {
      requests.push(request.url ?? "");
      if (request.url === "/api/profile") response.writeHead(302, { Location: "/elsewhere" }).end();
      else response.writeHead(200, { "Content-Type": "application/json" }).end('{"leaked":true}');
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const { port } = server.address() as AddressInfo;
      const client = createNativeAuthClient({
        baseURL: `http://127.0.0.1:${String(port)}`,
        // Like React Native's XMLHttpRequest-based fetch, this transport ignores `redirect: "error"`.
        fetch: (input, init) => fetch(input, { ...init, redirect: "follow" }),
        tokenStore: memoryStore(signedToken),
      });

      await assert.rejects(client.fetch("/api/profile"), /auth_client_redirect_rejected/u);
      // The transport still sent the redirected request; the client only keeps its response from the application.
      assert.deepEqual(requests, ["/api/profile", "/elsewhere"]);
      assert.equal((await client.fetch("/elsewhere#section")).status, 200);
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  void it("rejects unsafe base URLs", () => {
    assert.throws(
      () => createNativeAuthClient({ baseURL: "http://api.example.com", tokenStore: memoryStore() }),
      /auth_client_base_url_invalid/u,
    );
  });

  void it("exchanges a provider ID token for a stored native session", async () => {
    const tokenStore = memoryStore();
    let body: unknown;
    const { fetchImpl } = fakeServer({
      "GET /api/auth/get-session": () => Response.json(sessionBody),
      "POST /api/auth/sign-in/social": () =>
        Response.json({ redirect: false }, { headers: { [NATIVE_AUTH_TOKEN_HEADER]: signedToken } }),
    });
    const client = createNativeAuthClient({
      baseURL,
      fetch: (input, init) => {
        if (typeof init?.body === "string") body = JSON.parse(init.body);
        return fetchImpl(input, init);
      },
      tokenStore,
    });
    const result = await client.signInWithIdToken("apple", { nonce: "nonce", token: "jwt" });
    assert.equal(result.data?.email, "guardian@example.com");
    assert.equal(tokenStore.value, signedToken);
    assert.deepEqual(body, { idToken: { nonce: "nonce", token: "jwt" }, provider: "apple" });
    assert.equal((await client.signInWithIdToken("Not Valid", { token: "jwt" })).ok, false);
  });
});
