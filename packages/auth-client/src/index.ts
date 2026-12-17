import { passkeyClient } from "@better-auth/passkey/client";
import { type AuthClient, createAuthClient } from "better-auth/client";
import { emailOTPClient } from "better-auth/client/plugins";

import {
  type AuthClientOptions,
  type AuthClientResult,
  type AuthClientSessionIdentity,
  type AuthProviderIdToken,
  isoDate,
  isRecord,
  normalizeAuthClientError,
  normalizeBasePath,
  normalizeBaseURL,
  normalizeSocialProvider,
  nullableString,
  parseSessionIdentity,
  requiredString,
} from "./shared.js";

export type {
  AuthClientErrorDiagnostic,
  AuthClientFailure,
  AuthClientOptions,
  AuthClientResult,
  AuthClientSessionIdentity,
  AuthProviderIdToken,
} from "./shared.js";
export { normalizeAuthClientError, unwrapAuthResult } from "./shared.js";

export interface AuthClientSessionSummary {
  createdAt: string;
  expiresAt: string;
  id: string;
  ipAddress: string | null;
  updatedAt: string;
  userAgent: string | null;
}

export interface AuthClientPasskeySummary {
  backedUp: boolean;
  createdAt: string | null;
  deviceType: string;
  id: string;
  name: string | null;
}

/** One provider linked to the signed-in user. Provider tokens are never included. */
export interface AuthClientAccountSummary {
  createdAt: string | null;
  id: string;
  providerId: string;
}

export interface AddPasskeyOptions {
  authenticatorAttachment?: "cross-platform" | "platform";
  name?: string;
}

export interface SignInWithPasskeyOptions {
  autoFill?: boolean;
}

export interface RequestEmailOtpOptions {
  captchaResponse?: string;
}

export interface AuthSocialFlowOptions {
  /** A path resolves against the current page, so it also works when the auth API has its own origin. */
  callbackURL?: string;
  disableRedirect?: boolean;
  errorCallbackURL?: string;
  loginHint?: string;
  scopes?: readonly string[];
}

export interface AuthSocialFlowResult {
  redirect: boolean;
  url: string | null;
}

export interface SantiAuthHelpers {
  addPasskey(options?: AddPasskeyOptions): Promise<AuthClientResult<void>>;
  deletePasskey(passkeyId: string): Promise<AuthClientResult<void>>;
  getSession(): Promise<AuthClientResult<AuthClientSessionIdentity | null>>;
  listAccounts(): Promise<AuthClientResult<readonly AuthClientAccountSummary[]>>;
  listPasskeys(): Promise<AuthClientResult<readonly AuthClientPasskeySummary[]>>;
  listSessions(): Promise<AuthClientResult<readonly AuthClientSessionSummary[]>>;
  linkSocialAccount(provider: string, options?: AuthSocialFlowOptions): Promise<AuthClientResult<AuthSocialFlowResult>>;
  raw: SantiAuthClient;
  requestEmailOtp(email: string, options?: RequestEmailOtpOptions): Promise<AuthClientResult<void>>;
  /** Emails a sign-in link. The server must configure `magicLink`. */
  requestMagicLink(email: string, options?: RequestEmailOtpOptions): Promise<AuthClientResult<void>>;
  revokeAllSessions(): Promise<AuthClientResult<void>>;
  revokeOtherSessions(): Promise<AuthClientResult<void>>;
  revokeSession(sessionId: string): Promise<AuthClientResult<void>>;
  renamePasskey(passkeyId: string, name: string): Promise<AuthClientResult<void>>;
  signInWithEmailOtp(email: string, otp: string): Promise<AuthClientResult<void>>;
  /** Signs in with a token from the provider's SDK instead of a redirect. */
  signInWithIdToken(provider: string, idToken: AuthProviderIdToken): Promise<AuthClientResult<void>>;
  /** Uses a link token once. Call it from a user action, not while the confirmation page loads. */
  signInWithMagicLink(token: string): Promise<AuthClientResult<void>>;
  signInWithPasskey(options?: SignInWithPasskeyOptions): Promise<AuthClientResult<void>>;
  signInWithSocial(provider: string, options?: AuthSocialFlowOptions): Promise<AuthClientResult<AuthSocialFlowResult>>;
  signOut(): Promise<AuthClientResult<void>>;
  /** Unlinks one account from `listAccounts`. Requires a session created within the last day. */
  unlinkAccount(accountId: string): Promise<AuthClientResult<void>>;
}

interface SantiAuthClientConfiguration {
  basePath: string;
  baseURL: string;
  fetchOptions: { credentials: "include" };
  plugins: [ReturnType<typeof emailOTPClient>, ReturnType<typeof passkeyClient>];
}

export type SantiAuthClient = AuthClient<SantiAuthClientConfiguration>;

type LocatedError = { found: false } | { found: true; value: unknown };

function responseError(value: unknown): LocatedError {
  if (!isRecord(value) || value.error === null || value.error === undefined) return { found: false };
  return { found: true, value: value.error };
}

async function runVoidOperation(operation: () => Promise<unknown>): Promise<AuthClientResult<void>> {
  try {
    const response = await operation();
    const error = responseError(response);
    if (error.found) return { data: null, error: normalizeAuthClientError(error.value), ok: false };
    return { data: undefined, error: null, ok: true };
  } catch (error: unknown) {
    return { data: null, error: normalizeAuthClientError(error), ok: false };
  }
}

function pageURL(value: string | undefined): string | undefined {
  if (!value?.startsWith("/") || typeof window === "undefined") return value;
  return new URL(value, window.location.origin).href;
}

/** Reads the token from a sign-in link and removes it from the address bar and the history entry. */
export function takeMagicLinkToken(): string | null {
  if (typeof window === "undefined") return null;
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
  if (!token) return null;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  return token;
}

function socialFlowBody(provider: string, options: AuthSocialFlowOptions | undefined) {
  return {
    callbackURL: pageURL(options?.callbackURL),
    disableRedirect: options?.disableRedirect,
    errorCallbackURL: pageURL(options?.errorCallbackURL),
    loginHint: options?.loginHint,
    provider: normalizeSocialProvider(provider),
    scopes: options?.scopes ? [...options.scopes] : undefined,
  };
}

async function runSocialFlow(operation: () => Promise<unknown>): Promise<AuthClientResult<AuthSocialFlowResult>> {
  try {
    const response = await operation();
    const error = responseError(response);
    if (error.found) return { data: null, error: normalizeAuthClientError(error.value), ok: false };
    if (!isRecord(response) || !isRecord(response.data) || typeof response.data.redirect !== "boolean") {
      return { data: null, error: normalizeAuthClientError(null), ok: false };
    }
    const url = response.data.url;
    if (url !== undefined && url !== null && typeof url !== "string") {
      return { data: null, error: normalizeAuthClientError(null), ok: false };
    }
    return { data: { redirect: response.data.redirect, url: url ?? null }, error: null, ok: true };
  } catch (error: unknown) {
    return { data: null, error: normalizeAuthClientError(error), ok: false };
  }
}

async function runPasskeySignIn(
  raw: SantiAuthClient,
  options: SignInWithPasskeyOptions | undefined,
  clientOptions: Required<AuthClientOptions>,
): Promise<AuthClientResult<void>> {
  const operation = await runVoidOperation(() => raw.signIn.passkey(options));
  if (!operation.ok) return operation;
  try {
    const response = await fetch(
      `${clientOptions.baseURL}${clientOptions.basePath}/get-session?disableCookieCache=true`,
      {
        cache: "no-store",
        credentials: "include",
        headers: { Accept: "application/json" },
      },
    );
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        data: null,
        error: normalizeAuthClientError(
          isRecord(payload) ? { ...payload, status: response.status } : { status: response.status },
        ),
        ok: false,
      };
    }
    const identity = parseSessionIdentity(payload);
    if (identity !== null && identity !== undefined) return operation;
  } catch (error: unknown) {
    return { data: null, error: normalizeAuthClientError(error), ok: false };
  }
  return {
    data: null,
    error: {
      code: "auth_session_not_created",
      diagnostic: null,
      message: "Passkey verification did not create a session",
      status: 401,
    },
    ok: false,
  };
}

interface ParsedSessionSummary {
  summary: AuthClientSessionSummary;
  token: string;
}

function parseSessionSummary(value: unknown): ParsedSessionSummary | null {
  if (!isRecord(value)) return null;
  const id = requiredString(value, "id");
  const token = requiredString(value, "token");
  const createdAt = isoDate(value.createdAt);
  const updatedAt = isoDate(value.updatedAt);
  const expiresAt = isoDate(value.expiresAt);
  if (!id || !token || !createdAt || !updatedAt || !expiresAt) return null;
  return {
    summary: {
      createdAt,
      expiresAt,
      id,
      ipAddress: nullableString(value, "ipAddress"),
      updatedAt,
      userAgent: nullableString(value, "userAgent"),
    },
    token,
  };
}

async function getSession(raw: SantiAuthClient): Promise<AuthClientResult<AuthClientSessionIdentity | null>> {
  try {
    const response: unknown = await raw.getSession();
    const error = responseError(response);
    if (error.found) return { data: null, error: normalizeAuthClientError(error.value), ok: false };
    if (!isRecord(response)) return { data: null, error: normalizeAuthClientError(null), ok: false };
    const identity = parseSessionIdentity(response.data);
    if (identity === undefined) return { data: null, error: normalizeAuthClientError(null), ok: false };
    return { data: identity, error: null, ok: true };
  } catch (error: unknown) {
    return { data: null, error: normalizeAuthClientError(error), ok: false };
  }
}

async function listSessions(
  raw: SantiAuthClient,
  sessionTokens: Map<string, string>,
): Promise<AuthClientResult<readonly AuthClientSessionSummary[]>> {
  try {
    const response: unknown = await raw.listSessions();
    const error = responseError(response);
    if (error.found) return { data: null, error: normalizeAuthClientError(error.value), ok: false };
    if (!isRecord(response) || !Array.isArray(response.data)) {
      return { data: null, error: normalizeAuthClientError(null), ok: false };
    }
    const parsed = response.data.map(parseSessionSummary);
    if (parsed.some((value) => value === null)) {
      return { data: null, error: normalizeAuthClientError(null), ok: false };
    }
    sessionTokens.clear();
    const summaries: AuthClientSessionSummary[] = [];
    for (const value of parsed) {
      if (!value) continue;
      sessionTokens.set(value.summary.id, value.token);
      summaries.push(value.summary);
    }
    return { data: summaries, error: null, ok: true };
  } catch (error: unknown) {
    return { data: null, error: normalizeAuthClientError(error), ok: false };
  }
}

function parsePasskeySummary(value: unknown): AuthClientPasskeySummary | null {
  if (!isRecord(value)) return null;
  const id = requiredString(value, "id");
  const deviceType = requiredString(value, "deviceType");
  if (!id || !deviceType || typeof value.backedUp !== "boolean") return null;
  const createdAt = value.createdAt === null || value.createdAt === undefined ? null : isoDate(value.createdAt);
  if (value.createdAt !== null && value.createdAt !== undefined && !createdAt) return null;
  return {
    backedUp: value.backedUp,
    createdAt,
    deviceType,
    id,
    name: nullableString(value, "name"),
  };
}

function parseAccountSummary(value: unknown): AuthClientAccountSummary | null {
  if (!isRecord(value)) return null;
  const id = requiredString(value, "id");
  const providerId = requiredString(value, "providerId");
  return id && providerId ? { createdAt: isoDate(value.createdAt), id, providerId } : null;
}

async function listAccounts(raw: SantiAuthClient): Promise<AuthClientResult<readonly AuthClientAccountSummary[]>> {
  try {
    const response: unknown = await raw.listAccounts();
    const error = responseError(response);
    if (error.found) return { data: null, error: normalizeAuthClientError(error.value), ok: false };
    const accounts =
      isRecord(response) && Array.isArray(response.data) ? response.data.map(parseAccountSummary) : [null];
    if (accounts.some((value) => value === null)) {
      return { data: null, error: normalizeAuthClientError(null), ok: false };
    }
    return { data: accounts.filter((value) => value !== null), error: null, ok: true };
  } catch (error: unknown) {
    return { data: null, error: normalizeAuthClientError(error), ok: false };
  }
}

async function listPasskeys(raw: SantiAuthClient): Promise<AuthClientResult<readonly AuthClientPasskeySummary[]>> {
  try {
    const response: unknown = await raw.passkey.listUserPasskeys();
    const error = responseError(response);
    if (error.found) return { data: null, error: normalizeAuthClientError(error.value), ok: false };
    if (!isRecord(response) || !Array.isArray(response.data)) {
      return { data: null, error: normalizeAuthClientError(null), ok: false };
    }
    const passkeys = response.data.map(parsePasskeySummary);
    if (passkeys.some((value) => value === null)) {
      return { data: null, error: normalizeAuthClientError(null), ok: false };
    }
    return { data: passkeys.filter((value) => value !== null), error: null, ok: true };
  } catch (error: unknown) {
    return { data: null, error: normalizeAuthClientError(error), ok: false };
  }
}

export function resolveAuthClientOptions(options: Partial<AuthClientOptions> = {}): Required<AuthClientOptions> {
  const origin = options.baseURL ?? (typeof window === "undefined" ? undefined : window.location.origin);
  if (origin === undefined) throw new Error("auth_client_base_url_required");
  return {
    basePath: normalizeBasePath(options.basePath),
    baseURL: normalizeBaseURL(origin),
  };
}

function createResolvedClient(resolved: Required<AuthClientOptions>): SantiAuthClient {
  return createAuthClient({
    basePath: resolved.basePath,
    baseURL: resolved.baseURL,
    fetchOptions: { credentials: "include" },
    plugins: [emailOTPClient(), passkeyClient()],
  });
}

export function createSantiAuthClient(options: Partial<AuthClientOptions> = {}): SantiAuthClient {
  return createResolvedClient(resolveAuthClientOptions(options));
}

/**
 * Stable, result-based helpers for application UIs. Session tokens stay inside
 * this closure: callers revoke a session by its safe database ID after loading
 * the inventory, while Better Auth still receives its opaque token.
 */
export function createSantiAuthHelpers(options: Partial<AuthClientOptions> = {}): SantiAuthHelpers {
  const resolved = resolveAuthClientOptions(options);
  const raw = createResolvedClient(resolved);
  const sessionTokens = new Map<string, string>();
  const post = (path: string, body: Record<string, unknown>, captchaResponse?: string) => {
    const headers = new Headers(captchaResponse ? { "x-captcha-response": captchaResponse } : {});
    return runVoidOperation(() => raw.$fetch(path, { body, headers, method: "POST" }));
  };

  return {
    addPasskey: (passkeyOptions) => runVoidOperation(() => raw.passkey.addPasskey(passkeyOptions)),
    deletePasskey: (passkeyId) => runVoidOperation(() => raw.passkey.deletePasskey({ id: passkeyId })),
    getSession: () => getSession(raw),
    listAccounts: () => listAccounts(raw),
    listPasskeys: () => listPasskeys(raw),
    listSessions: () => listSessions(raw, sessionTokens),
    linkSocialAccount: (provider, socialOptions) =>
      runSocialFlow(() => raw.linkSocial(socialFlowBody(provider, socialOptions))),
    raw,
    requestEmailOtp: (email, requestOptions) => {
      const fetchOptions = requestOptions?.captchaResponse
        ? { headers: { "x-captcha-response": requestOptions.captchaResponse } }
        : undefined;
      return runVoidOperation(() => raw.emailOtp.sendVerificationOtp({ email, type: "sign-in" }, fetchOptions));
    },
    requestMagicLink: (email, requestOptions) =>
      post("/sign-in/magic-link", { email }, requestOptions?.captchaResponse),
    revokeAllSessions: async () => {
      const result = await runVoidOperation(() => raw.revokeSessions());
      if (result.ok) sessionTokens.clear();
      return result;
    },
    revokeOtherSessions: async () => {
      const result = await runVoidOperation(() => raw.revokeOtherSessions());
      if (result.ok) sessionTokens.clear();
      return result;
    },
    revokeSession: (sessionId) => {
      const token = sessionTokens.get(sessionId);
      if (!token) {
        return Promise.resolve({
          data: null,
          error: {
            code: "auth_session_not_loaded",
            diagnostic: null,
            message: "Load the session inventory before revoking a session",
            status: null,
          },
          ok: false,
        });
      }
      return runVoidOperation(() => raw.revokeSession({ token })).then((result) => {
        if (result.ok) sessionTokens.delete(sessionId);
        return result;
      });
    },
    renamePasskey: (passkeyId, name) => runVoidOperation(() => raw.passkey.updatePasskey({ id: passkeyId, name })),
    signInWithEmailOtp: (email, otp) => runVoidOperation(() => raw.signIn.emailOtp({ email, otp })),
    signInWithIdToken: (provider, { accessToken, nonce, token }) => {
      const idToken = { token, ...(accessToken ? { accessToken } : {}), ...(nonce ? { nonce } : {}) };
      return runVoidOperation(() => raw.signIn.social({ idToken, provider: normalizeSocialProvider(provider) }));
    },
    signInWithMagicLink: (token) => post("/magic-link/verify", { token }),
    signInWithPasskey: (passkeyOptions) => runPasskeySignIn(raw, passkeyOptions, resolved),
    signInWithSocial: (provider, socialOptions) =>
      runSocialFlow(() => raw.signIn.social(socialFlowBody(provider, socialOptions))),
    signOut: () => runVoidOperation(() => raw.signOut()),
    unlinkAccount: (accountId) => post("/unlink-account", { accountId }),
  };
}
