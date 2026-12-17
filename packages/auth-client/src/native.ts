/**
 * Email OTP and provider ID token client for React Native, Expo, and other runtimes without a browser cookie jar. It has
 * no Better Auth or DOM dependency so it stays small in mobile bundles.
 *
 * In `native` mode it sends the `X-Santi-Auth-Client: native` header, keeps the signed bearer
 * token from `set-auth-token` in the consumer's secure store, and adds `Authorization: Bearer` to
 * later requests. The token never enters application state. In `browser` mode (for example an
 * Expo web build) it uses the same calls with credentialed cookies instead.
 */
import {
  type AuthClientFailure,
  type AuthClientResult,
  type AuthClientSessionIdentity,
  type AuthProviderIdToken,
  isRecord,
  normalizeAuthClientError,
  normalizeBasePath,
  normalizeBaseURL,
  normalizeSocialProvider,
  parseSessionIdentity,
} from "./shared.js";

export {
  type AuthClientFailure,
  type AuthClientResult,
  type AuthClientSessionIdentity,
  type AuthProviderIdToken,
  unwrapAuthResult,
} from "./shared.js";

/** Must match `NATIVE_AUTH_CLIENT_HEADER` and `NATIVE_AUTH_CLIENT_VALUE` in `@santi020k/auth-cloudflare`. */
export const NATIVE_AUTH_CLIENT_HEADER = "X-Santi-Auth-Client";
export const NATIVE_AUTH_CLIENT_VALUE = "native";
/** Must match `NATIVE_AUTH_TOKEN_HEADER` in `@santi020k/auth-cloudflare`. */
export const NATIVE_AUTH_TOKEN_HEADER = "set-auth-token";

/** Platform secure storage, such as `expo-secure-store`. Never back it with plain local storage. */
export interface NativeAuthTokenStore {
  clear(): Promise<void>;
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
}

interface NativeAuthClientBaseOptions {
  basePath?: `/${string}`;
  baseURL: string;
  /** Replaces the global fetch, for tests or instrumented transports. */
  fetch?: typeof fetch;
}

export type NativeAuthClientOptions =
  | (NativeAuthClientBaseOptions & { mode?: "native"; tokenStore: NativeAuthTokenStore })
  | (NativeAuthClientBaseOptions & { mode: "browser"; tokenStore?: never });

export interface NativeAuthClient {
  /** Sends a request to the same API with the current session attached. */
  fetch(path: `/${string}`, init?: RequestInit): Promise<Response>;
  getSession(): Promise<AuthClientResult<AuthClientSessionIdentity | null>>;
  readonly mode: "browser" | "native";
  requestEmailOtp(email: string): Promise<AuthClientResult<void>>;
  signInWithEmailOtp(email: string, otp: string): Promise<AuthClientResult<AuthClientSessionIdentity>>;
  /** Signs in with a token from the platform's Google, Apple, or OpenID Connect SDK. */
  signInWithIdToken(
    provider: string,
    idToken: AuthProviderIdToken,
  ): Promise<AuthClientResult<AuthClientSessionIdentity>>;
  /** Revokes the session on the server when reachable and always forgets the local token. */
  signOut(): Promise<AuthClientResult<void>>;
}

const TOKEN_PATTERN = /^[A-Za-z0-9._~%+/=-]{16,2048}$/u;

function failure(code: string, message: string, status: number | null): AuthClientFailure {
  return { code, diagnostic: null, message, status };
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function failureFrom(response: Response): Promise<AuthClientFailure> {
  const body = await readJson(response);
  const source = isRecord(body) ? body : {};
  return normalizeAuthClientError({
    code: typeof source.code === "string" ? source.code : `http_${String(response.status)}`,
    message: typeof source.message === "string" ? source.message : "Authentication request failed",
    status: response.status,
  });
}

/**
 * Standard fetch stops at a redirect. React Native's fetch is built on XMLHttpRequest and ignores `redirect`, so it still
 * sends the redirected request; reject that response so the application never reads it.
 */
function rejectRedirected(response: Response, destination: URL): Response {
  const expected = new URL(destination);
  expected.hash = "";
  if (!response.redirected && (response.url === "" || response.url === expected.href)) return response;
  // Cancellation can stay pending while the transport holds an unread clone.
  void response.body?.cancel().catch(() => undefined);
  throw new Error("auth_client_redirect_rejected");
}

export function createNativeAuthClient(options: NativeAuthClientOptions): NativeAuthClient {
  const baseURL = normalizeBaseURL(options.baseURL);
  const basePath = normalizeBasePath(options.basePath);
  const request = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const mode = options.mode ?? "native";
  const store = options.mode === "browser" ? null : options.tokenStore;

  async function send(path: `/${string}`, init: RequestInit = {}): Promise<Response> {
    if (typeof path !== "string" || !path.startsWith("/")) throw new Error("auth_client_path_invalid");
    const destination = new URL(path, baseURL);
    if (destination.origin !== baseURL || destination.username || destination.password) {
      throw new Error("auth_client_path_invalid");
    }
    const headers = new Headers(init.headers);
    if (store) {
      headers.set(NATIVE_AUTH_CLIENT_HEADER, NATIVE_AUTH_CLIENT_VALUE);
      const token = await store.get();
      if (token) headers.set("Authorization", `Bearer ${token}`);
    }
    const response = await request(destination.href, {
      ...init,
      credentials: store ? "omit" : "include",
      redirect: "error",
      headers,
    });
    return rejectRedirected(response, destination);
  }

  async function postAuth(path: string, body: Record<string, unknown>): Promise<Response> {
    return send(`${basePath}${path}` as `/${string}`, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
  }

  async function getSession(): Promise<AuthClientResult<AuthClientSessionIdentity | null>> {
    try {
      const response = await send(`${basePath}/get-session`, { method: "GET" });
      if (response.status === 401) {
        await store?.clear();
        return { data: null, error: null, ok: true };
      }
      if (!response.ok) return { data: null, error: await failureFrom(response), ok: false };
      const identity = parseSessionIdentity(await readJson(response));
      if (identity === undefined) {
        return {
          data: null,
          error: failure("auth_session_invalid", "Invalid session response", response.status),
          ok: false,
        };
      }
      // A token the server no longer accepts is useless; drop it so the app starts signed out.
      if (identity === null) await store?.clear();
      return { data: identity, error: null, ok: true };
    } catch (error: unknown) {
      return { data: null, error: normalizeAuthClientError(error), ok: false };
    }
  }

  async function signIn(
    path: string,
    body: () => Record<string, unknown>,
  ): Promise<AuthClientResult<AuthClientSessionIdentity>> {
    try {
      const response = await postAuth(path, body());
      if (!response.ok) return { data: null, error: await failureFrom(response), ok: false };
      if (store) {
        const token = response.headers.get(NATIVE_AUTH_TOKEN_HEADER);
        if (!token || !TOKEN_PATTERN.test(token)) {
          return {
            data: null,
            error: failure("auth_native_token_missing", "The server did not issue a native session", response.status),
            ok: false,
          };
        }
        await store.set(token);
      }
      const session = await getSession();
      if (!session.ok) return session;
      if (session.data === null) {
        return {
          data: null,
          error: failure("auth_session_missing", "Sign-in did not create a session", null),
          ok: false,
        };
      }
      return { data: session.data, error: null, ok: true };
    } catch (error: unknown) {
      return { data: null, error: normalizeAuthClientError(error), ok: false };
    }
  }

  return {
    fetch: send,
    getSession,
    mode,
    requestEmailOtp: async (email) => {
      try {
        const response = await postAuth("/email-otp/send-verification-otp", { email, type: "sign-in" });
        if (!response.ok) return { data: null, error: await failureFrom(response), ok: false };
        return { data: undefined, error: null, ok: true };
      } catch (error: unknown) {
        return { data: null, error: normalizeAuthClientError(error), ok: false };
      }
    },
    signInWithEmailOtp: (email, otp) => signIn("/sign-in/email-otp", () => ({ email, otp })),
    signInWithIdToken: (provider, { accessToken, nonce, token }) =>
      signIn("/sign-in/social", () => ({
        idToken: { token, ...(accessToken ? { accessToken } : {}), ...(nonce ? { nonce } : {}) },
        provider: normalizeSocialProvider(provider),
      })),
    signOut: async () => {
      try {
        // A native device without a token has nothing to revoke on the server.
        if (store && !(await store.get())) return { data: undefined, error: null, ok: true };
        const response = await postAuth("/sign-out", {});
        if (!response.ok) return { data: null, error: await failureFrom(response), ok: false };
        return { data: undefined, error: null, ok: true };
      } catch (error: unknown) {
        return { data: null, error: normalizeAuthClientError(error), ok: false };
      } finally {
        await store?.clear().catch(() => undefined);
      }
    },
  };
}
