import { passkey } from "@better-auth/passkey";
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { APIError, betterAuth, type BetterAuthOptions } from "better-auth";
import { makeSignature } from "better-auth/crypto";
import { bearer, captcha, emailOTP, genericOAuth, magicLink as magicLinkPlugin } from "better-auth/plugins";

import { type AuthAgentAccess, type AuthAgentOptions, configureAgentAccess, prepareAgentRequest } from "./agent.js";
import { createNativeSessionTransport } from "./native-session.js";
import { isPasskeyAuthenticationUserVerified, isPasskeyRegistrationUserVerified } from "./passkey-verification.js";
import {
  type AuthMagicLinkOptions,
  type AuthOidcProvider,
  hasIdToken,
  MAGIC_LINK_SEND_PATH,
  MAGIC_LINK_VERIFY_PATH,
  magicLinkEmail,
  magicLinkSendRequest,
  magicLinkVerifyRequest,
  PROVIDER_CALLBACK_PREFIX,
  providerFormPost,
  resolveMagicLink,
  resolveOidcProviders,
  SOCIAL_SIGN_IN_PATH,
  usesOidcProvider,
} from "./sign-in-methods.js";
import { type AuthTableNames, resolveAuthTableNames } from "./tables.js";

export type { AuthAgentAccess, AuthAgentConsent, AuthAgentOptions, AuthAgentPrincipal } from "./agent.js";
export type { AuthAgentAction, AuthAgentActionApprovals } from "./agent-approvals.js";
export type { AuthMagicLinkEmail, AuthMagicLinkOptions, AuthOidcProvider } from "./sign-in-methods.js";
export { type AuthTableNames, resolveAuthTableNames } from "./tables.js";

const DEFAULT_SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_SESSION_UPDATE_AGE_SECONDS = 24 * 60 * 60;
const DEFAULT_RATE_LIMIT_RETENTION_SECONDS = 24 * 60 * 60;
const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const CORS_METHODS = new Set(["GET", "HEAD", "POST"]);

/**
 * Header a native (iOS, Android, desktop) client sends to opt into bearer sessions. Browsers cannot
 * attach it cross-origin without a preflight, and the preflight here only allows `Content-Type`, so a
 * hostile page cannot forge a native request. Native requests must also omit `Origin`.
 */
export const NATIVE_AUTH_CLIENT_HEADER = "X-Santi-Auth-Client";
export const NATIVE_AUTH_CLIENT_VALUE = "native";
/** Response header that carries the signed bearer session token to a native client. */
export const NATIVE_AUTH_TOKEN_HEADER = "set-auth-token";
const NATIVE_UNSAFE_PATHS = [
  "/email-otp/send-verification-otp",
  "/sign-in/email-otp",
  SOCIAL_SIGN_IN_PATH,
  "/sign-out",
] as const;
const NATIVE_SAFE_PATHS = ["/get-session"] as const;

/**
 * Better Auth's own rate limiter never runs for a request this package rejects before
 * calling `auth.handler` (an unauthorized address never reaches the send route, so no code is
 * stored for an address that will never receive one). Without an independent limit here,
 * that rejection path — which still calls the consumer's `authorizeEmail`, a D1 lookup for
 * multi-user consumers — would accept unlimited requests per IP. This backstop is deliberately
 * more generous than Better Auth's own tight per-path special rules (window 60s, max 3): those
 * still apply on top of this for any request that turns out to be authorized, so this only
 * needs to turn "unlimited" into "bounded" without constraining legitimate retry bursts.
 */
const PRE_AUTH_RATE_LIMIT_WINDOW_SECONDS = 60;
const PRE_AUTH_RATE_LIMIT_MAX = 20;
const NO_TRUSTED_IP_KEY = "no-trusted-ip";
const EMAIL_OTP_SEND_PATH = "/email-otp/send-verification-otp";
const EMAIL_OTP_SIGN_IN_PATH = "/sign-in/email-otp";
/**
 * Email-OTP routes this policy never uses: passwords are disabled and email changes are not offered. Each
 * one would otherwise answer an approved address from Better Auth and an unapproved one from the
 * pre-check, which tells a caller which addresses have accounts.
 */
const UNUSED_EMAIL_OTP_PATHS = [
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/email-otp/reset-password",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
] as const;

export interface AuthEmail {
  email: string;
  otp: string;
}

export interface AuthEmailOtpRateLimit {
  max: number;
  window: number;
}

export type AuthVersionedSecret = NonNullable<BetterAuthOptions["secrets"]>[number];
export type OwnerAuthEmailOtpRateLimit = AuthEmailOtpRateLimit;
export type OwnerAuthVersionedSecret = AuthVersionedSecret;

interface AuthSimpleSecretOptions {
  legacySecret?: never;
  secret: string;
  secrets?: never;
}

interface AuthVersionedSecretOptions {
  legacySecret?: string;
  secret?: never;
  secrets: AuthVersionedSecret[];
}

type AuthSecretOptions = AuthSimpleSecretOptions | AuthVersionedSecretOptions;

/**
 * Observability hook for security-relevant occurrences. Consumers own
 * storage and alerting; this package only reports what happened. A listener
 * that throws never breaks the authentication flow — the failure is
 * swallowed after the listener runs.
 */
export type AuthSecurityEvent =
  | { email: string; path: string; type: "credentials_rejected" }
  | { email: string; type: "email_otp_delivery_failed" }
  | { email: string; type: "email_otp_delivery_suppressed" }
  | { type: "email_otp_issuance_failed" }
  | { email: string; type: "email_otp_request_throttled" }
  | { email: string; type: "email_otp_requested" }
  | { type: "email_otp_verification_error" }
  | { email: string; type: "magic_link_delivery_failed" }
  | { email: string; type: "magic_link_delivery_suppressed" }
  | { type: "magic_link_issuance_failed" }
  | { email: string; type: "magic_link_request_throttled" }
  | { email: string; type: "magic_link_requested" }
  | { type: "magic_link_verification_error" }
  | { providerId: string; type: "provider_account_linked"; userId: string }
  | { providerId: string; type: "provider_account_unlinked"; userId: string }
  | { revokedSessions: number; type: "emergency_lockout"; userId: string }
  | { origin: string | null; path: string; type: "request_origin_rejected" }
  | { path: string; type: "request_rate_limited" }
  | { sessionId: string; type: "session_created"; userId: string }
  | { sessionId: string; type: "session_revoked"; userId: string }
  | { revokedSessions: number; type: "sessions_revoked_all"; userId: string };

export type AuthSecurityEventListener = (event: AuthSecurityEvent) => Promise<void> | void;

interface BaseAuthPolicyConfiguration {
  appName: string;
  /** @deprecated Use `browserOrigin`. */
  applicationOrigin?: string;
  basePath?: `/${string}`;
  baseURL?: string;
  browserOrigin?: string;
  cookiePrefix: string;
  /** @deprecated Use `baseURL`. */
  authServerURL?: string;
  emailOtpRateLimit?: AuthEmailOtpRateLimit;
  /**
   * Accept email OTP sign-in and sign-out from native apps that send no `Origin` header and carry
   * the `X-Santi-Auth-Client: native` header. Their sessions travel as a signed bearer token
   * (`Authorization: Bearer <token>`) instead of a cookie. Passkeys stay browser-only. Default: false.
   */
  nativeClients?: boolean;
  /**
   * OpenID Connect identity providers such as Okta, Auth0, Keycloak, or a single-tenant Microsoft Entra
   * directory. They use the same client calls and callback routes as `socialProviders`.
   */
  oidcProviders?: readonly AuthOidcProvider[];
  /**
   * Optional Better Auth social providers. Credentials remain consumer-owned secrets. The provider must
   * report the email as verified, or the sign-in is rejected.
   */
  socialProviders?: BetterAuthOptions["socialProviders"];
  tablePrefix?: string;
  /** Optional Cloudflare Turnstile protection for authentication endpoints. */
  turnstile?: AuthTurnstileOptions;
}

type BaseAuthPolicyOptions = BaseAuthPolicyConfiguration & AuthSecretOptions;

export interface AuthTurnstileOptions {
  allowedHostnames?: readonly string[];
  endpoints?: readonly string[];
  expectedAction?: string;
  secretKey: string;
}

interface AuthRuntimeOptions {
  agentAccess?: AuthAgentOptions;
  database: D1Database;
  /** Email a single-use sign-in link as an alternative to the six-digit code. Off unless configured. */
  magicLink?: AuthMagicLinkOptions;
  onSecurityEvent?: AuthSecurityEventListener;
  sendVerificationOTP(email: AuthEmail): Promise<void>;
  sessionExpiresIn?: number;
  sessionUpdateAge?: number;
  waitUntil(task: Promise<void>): void;
}

export interface AuthPolicy {
  /** Compatibility alias for `origin`. */
  applicationOrigin: string;
  /** Compatibility alias for `baseURL`. */
  authServerOrigin: string;
  basePath: string;
  baseURL: string;
  cookiePrefix: string;
  emailOtpRateLimit: AuthEmailOtpRateLimit;
  /** Whether native bearer-session clients are accepted. Absent means false. */
  nativeClients?: boolean;
  turnstileEnabled?: boolean;
  origin: string;
  relyingPartyId: string;
  secureCookies: boolean;
  tableNames: AuthTableNames;
}

export interface AuthSessionIdentity {
  authenticatedAt?: string;
  email: string;
  expiresAt?: string;
  sessionId?: string;
  userId: string;
}

export interface ResolvedAuthSessionIdentity extends AuthSessionIdentity {
  authenticatedAt: string;
  expiresAt: string;
  sessionId: string;
}

/** One stored session row, safe to render in a "your devices" UI. Never includes the session token. */
export interface AuthSessionSummary {
  createdAt: string;
  expiresAt: string;
  id: string;
  ipAddress: string | null;
  updatedAt: string;
  userAgent: string | null;
}

interface StoredAuthSessionSummary {
  createdAt: number;
  expiresAt: number;
  id: string;
  ipAddress: string | null;
  updatedAt: number;
  userAgent: string | null;
}

interface AuthInstance<TPolicy extends AuthPolicy> {
  agentAccess?: AuthAgentAccess;
  /** Revokes sessions and enabled agent grants together, reports `emergency_lockout`, and returns the session count. */
  emergencyLockout(userId: string): Promise<number>;
  handler(request: Request): Promise<Response>;
  /** Lists `userId`'s active sessions, newest first. */
  listSessions(userId: string): Promise<AuthSessionSummary[]>;
  policy: TPolicy;
  /** Deletes expired rate-limit counters. Call from consumer-owned scheduled maintenance. */
  pruneRateLimits(options?: { now?: number; retentionSeconds?: number }): Promise<number>;
  resolveSession(headers: Headers): Promise<ResolvedAuthSessionIdentity | null>;
  /** Revokes every session for `userId`. Returns the count revoked. */
  revokeAllSessions(userId: string): Promise<number>;
  /** Revokes one session owned by `userId`. Returns `false` if no matching session existed. */
  revokeSession(userId: string, sessionId: string): Promise<boolean>;
}

export type MultiUserAuthPolicyOptions = BaseAuthPolicyOptions;
export type MultiUserAuthOptions = BaseAuthPolicyOptions &
  AuthRuntimeOptions & { authorizeEmail(email: string): boolean | Promise<boolean> };

export type MultiUserAuthInstance = AuthInstance<AuthPolicy>;

export type OwnerAuthPolicyOptions = BaseAuthPolicyOptions & { ownerEmail: string };

export type OwnerAuthOptions = OwnerAuthPolicyOptions & AuthRuntimeOptions;

export interface OwnerAuthPolicy extends AuthPolicy {
  ownerEmail: string;
}

export type OwnerAuthEmail = AuthEmail;
export type OwnerAuthInstance = AuthInstance<OwnerAuthPolicy>;
export type OwnerAuthSessionIdentity = AuthSessionIdentity;

function errorResponse(status: 401 | 403, code: string): Response {
  return Response.json(
    { code, message: code },
    {
      headers: { "Cache-Control": "no-store" },
      status,
    },
  );
}

function genericEmailResponse(): Response {
  return Response.json(
    { success: true },
    {
      headers: { "Cache-Control": "no-store" },
      status: 200,
    },
  );
}

/**
 * Better Auth's own answer to a wrong email code. Every failed email-code sign-in returns it, so an
 * unapproved address, a wrong, expired, or exhausted code, and Better Auth's own sign-in limit look the same.
 * The per-IP pre-authentication limit runs before the address is read and keeps its 429.
 */
function invalidSignInCodeResponse(): Response {
  return Response.json(
    { code: "INVALID_OTP", message: "Invalid OTP" },
    {
      headers: { "Cache-Control": "no-store" },
      status: 400,
    },
  );
}

function invalidMagicLinkResponse(): Response {
  return Response.json(
    { code: "INVALID_MAGIC_LINK", message: "This sign-in link is invalid or has expired" },
    { headers: { "Cache-Control": "no-store" }, status: 400 },
  );
}

function deferLifecycleTask(task: () => Promise<void>): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  }).then(task);
}

function rateLimitedResponse(): Response {
  return Response.json(
    { code: "request_rate_limited", message: "request_rate_limited" },
    {
      headers: { "Cache-Control": "no-store", "Retry-After": String(PRE_AUTH_RATE_LIMIT_WINDOW_SECONDS) },
      status: 429,
    },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeBasePath(value: `/${string}` | undefined): string {
  const basePath = value ?? "/api/auth";
  if (!/^\/[A-Za-z0-9/_-]*[A-Za-z0-9_-]$/u.test(basePath) || basePath.includes("//")) {
    throw new Error("owner_auth_base_path_invalid");
  }
  return basePath;
}

function normalizeCookiePrefix(value: string): string {
  const cookiePrefix = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,39}$/u.test(cookiePrefix)) {
    throw new Error("owner_auth_cookie_prefix_invalid");
  }
  return cookiePrefix;
}

export function normalizeAuthEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) throw new Error("owner_auth_email_invalid");
  return email;
}

export function normalizeOwnerEmail(value: string): string {
  return normalizeAuthEmail(value);
}

function positiveInteger(value: number | undefined, fallback: number, code: string): number {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result <= 0) throw new Error(code);
  return result;
}

function resolveEmailOtpRateLimit(value: AuthEmailOtpRateLimit | undefined): AuthEmailOtpRateLimit {
  return {
    max: positiveInteger(value?.max, 3, "owner_auth_email_otp_rate_limit_invalid"),
    window: positiveInteger(value?.window, 10 * 60, "owner_auth_email_otp_rate_limit_invalid"),
  };
}

function validateSecret(value: string | undefined): void {
  if (value === undefined || value.trim().length < 32) throw new Error("owner_auth_secret_invalid");
}

interface RuntimeSecretOptions {
  legacySecret?: string;
  secret?: string;
  secrets?: AuthVersionedSecret[];
}

function hasConflictingSecretOptions(options: RuntimeSecretOptions): boolean {
  const usesVersionedSecrets = options.secrets !== undefined;
  return (
    (usesVersionedSecrets && options.secret !== undefined) ||
    (!usesVersionedSecrets && options.legacySecret !== undefined)
  );
}

function validateSecrets(options: RuntimeSecretOptions): void {
  if (hasConflictingSecretOptions(options)) {
    throw new Error("owner_auth_secret_options_conflict");
  }
  if (options.secrets === undefined) {
    validateSecret(options.secret);
    return;
  }
  if (options.secrets.length === 0) throw new Error("owner_auth_secrets_invalid");
  const versions = new Set<number>();
  for (const secret of options.secrets) {
    if (!Number.isSafeInteger(secret.version) || secret.version < 0 || versions.has(secret.version)) {
      throw new Error("owner_auth_secrets_invalid");
    }
    validateSecret(secret.value);
    versions.add(secret.version);
  }
  if (options.legacySecret !== undefined) validateSecret(options.legacySecret);
}

function requireDate(value: Date | number | string, code: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(code);
  return date.toISOString();
}

/** Returns whether a session is recent enough for a consumer-defined step-up boundary. */
export function isRecentAuthentication(
  identity: { authenticatedAt: string },
  maxAgeSeconds: number,
  now: number = Date.now(),
): boolean {
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds <= 0) {
    throw new Error("auth_step_up_max_age_invalid");
  }
  if (!Number.isFinite(now)) throw new Error("auth_step_up_now_invalid");
  const authenticatedAt = new Date(identity.authenticatedAt).getTime();
  return Number.isFinite(authenticatedAt) && authenticatedAt <= now && now - authenticatedAt <= maxAgeSeconds * 1000;
}

function resolveTurnstileOptions(options: AuthTurnstileOptions, policy: AuthPolicy, defaultEndpoints: string[]) {
  const secretKey = options.secretKey.trim();
  if (secretKey.length < 20) throw new Error("auth_turnstile_secret_invalid");
  const endpoints = [...(options.endpoints ?? defaultEndpoints)];
  if (endpoints.length === 0 || endpoints.some((endpoint) => !/^\/[A-Za-z0-9/*_-]+$/u.test(endpoint))) {
    throw new Error("auth_turnstile_endpoint_invalid");
  }
  const allowedHostnames = [...(options.allowedHostnames ?? [new URL(policy.origin).hostname])];
  if (allowedHostnames.length === 0 || allowedHostnames.some((hostname) => hostname !== hostname.toLowerCase())) {
    throw new Error("auth_turnstile_hostname_invalid");
  }
  return {
    allowedHostnames,
    endpoints,
    ...(options.expectedAction ? { expectedAction: options.expectedAction } : {}),
    provider: "cloudflare-turnstile" as const,
    secretKey,
  };
}

function resolveOrigin(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("owner_auth_origin_invalid");
  }

  const localHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  const allowedProtocol = url.protocol === "https:" || (localHost && url.protocol === "http:");
  if (!allowedProtocol || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("owner_auth_origin_invalid");
  }
  return url;
}

function resolveOriginAlias(preferred: string | undefined, legacy: string | undefined): string | undefined {
  if (preferred && legacy && preferred !== legacy) throw new Error("owner_auth_origin_alias_conflict");
  return preferred ?? legacy;
}

function resolveConfiguredOrigins(options: {
  applicationOrigin?: string;
  authServerURL?: string;
  baseURL?: string;
  browserOrigin?: string;
}): { baseURL: URL; browserOrigin: URL } {
  const baseURLValue = resolveOriginAlias(options.baseURL, options.authServerURL);
  if (!baseURLValue) throw new Error("owner_auth_origin_invalid");
  const browserOriginValue = resolveOriginAlias(options.browserOrigin, options.applicationOrigin) ?? baseURLValue;
  return {
    baseURL: resolveOrigin(baseURLValue),
    browserOrigin: resolveOrigin(browserOriginValue),
  };
}

function resolveAuthPolicy(options: BaseAuthPolicyOptions): AuthPolicy {
  if (!options.appName.trim()) throw new Error("owner_auth_app_name_invalid");
  // Native clients cannot produce a browser Turnstile token for the email-code endpoint.
  if (options.nativeClients === true && options.turnstile) throw new Error("auth_turnstile_native_clients_unsupported");
  validateSecrets(options);
  const { baseURL, browserOrigin } = resolveConfiguredOrigins(options);

  return {
    applicationOrigin: browserOrigin.origin,
    authServerOrigin: baseURL.origin,
    basePath: normalizeBasePath(options.basePath),
    baseURL: baseURL.origin,
    cookiePrefix: normalizeCookiePrefix(options.cookiePrefix),
    emailOtpRateLimit: resolveEmailOtpRateLimit(options.emailOtpRateLimit),
    nativeClients: options.nativeClients === true,
    ...(options.turnstile ? { turnstileEnabled: true } : {}),
    origin: browserOrigin.origin,
    relyingPartyId: browserOrigin.hostname,
    secureCookies: baseURL.protocol === "https:",
    tableNames: resolveAuthTableNames(options.tablePrefix),
  };
}

export function resolveMultiUserAuthPolicy(options: MultiUserAuthPolicyOptions): AuthPolicy {
  return resolveAuthPolicy(options);
}

export function resolveOwnerAuthPolicy(options: OwnerAuthPolicyOptions): OwnerAuthPolicy {
  return {
    ...resolveAuthPolicy(options),
    ownerEmail: normalizeAuthEmail(options.ownerEmail),
  };
}

async function requestEmail(request: Request): Promise<string | null> {
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) return null;
  const body: unknown = await request
    .clone()
    .json()
    .catch(() => null);
  if (!isRecord(body) || typeof body.email !== "string") return null;
  try {
    return normalizeAuthEmail(body.email);
  } catch {
    return "";
  }
}

async function emitSecurityEvent(
  listener: AuthSecurityEventListener | undefined,
  event: AuthSecurityEvent,
): Promise<void> {
  if (!listener) return;
  try {
    await listener(event);
  } catch {
    // Consumer observability hooks must never break the authentication flow.
  }
}

function corsHeaders(policy: AuthPolicy): Headers {
  return new Headers({
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Origin": policy.origin,
    Vary: "Origin",
  });
}

function withCors(policy: AuthPolicy, request: Request, response: Response): Response {
  if (request.headers.get("Origin") !== policy.origin) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Credentials", "true");
  headers.set("Access-Control-Allow-Origin", policy.origin);
  const vary = headers.get("Vary");
  if (vary === null) headers.set("Vary", "Origin");
  else if (
    !vary
      .toLowerCase()
      .split(",")
      .some((value) => value.trim() === "origin")
  ) {
    headers.set("Vary", `${vary}, Origin`);
  }
  return new Response(response.body, { headers, status: response.status, statusText: response.statusText });
}

/**
 * Whether a request comes from an opted-in native client: native support is enabled, the request
 * names itself native, and it carries no `Origin` (every browser sends one on unsafe requests).
 */
export function isNativeAuthRequest(policy: Pick<AuthPolicy, "nativeClients">, request: Request): boolean {
  return (
    policy.nativeClients === true &&
    request.headers.get("Origin") === null &&
    request.headers.get(NATIVE_AUTH_CLIENT_HEADER)?.trim().toLowerCase() === NATIVE_AUTH_CLIENT_VALUE
  );
}

function isNativePath(policy: AuthPolicy, method: string, path: string): boolean {
  const paths: readonly string[] = SAFE_METHODS.has(method) ? NATIVE_SAFE_PATHS : NATIVE_UNSAFE_PATHS;
  return paths.some((suffix) => path === `${policy.basePath}${suffix}`);
}

/**
 * Bearer tokens belong to native clients only. Every other request loses its `Authorization`
 * header before Better Auth sees it, so a token cannot reach browser-only routes (passkeys,
 * session inventory, profile changes) by pairing itself with a copied `Origin` header.
 */
async function sessionRequest(
  policy: AuthPolicy,
  request: Request,
  transport: ReturnType<typeof createNativeSessionTransport>,
): Promise<Request> {
  if (!policy.nativeClients) return request;
  if (isNativeAuthRequest(policy, request))
    return new Request(request, { headers: await transport.headers(request.headers) });
  if (!request.headers.has("Authorization")) return request;
  const headers = new Headers(request.headers);
  headers.delete("Authorization");
  return new Request(request, { headers });
}

/**
 * Keeps each session transport on its own client: native responses lose cookies, and browser
 * responses never expose the bearer token header.
 */
async function shapeSessionTransport(
  policy: AuthPolicy,
  request: Request,
  response: Response,
  transport: ReturnType<typeof createNativeSessionTransport>,
): Promise<Response> {
  if (!policy.nativeClients) return response;
  const native = isNativeAuthRequest(policy, request);
  const headers = new Headers(response.headers);
  if (native) {
    headers.delete("Set-Cookie");
    const token = headers.get(NATIVE_AUTH_TOKEN_HEADER);
    if (token) headers.set(NATIVE_AUTH_TOKEN_HEADER, await transport.seal(token));
  } else {
    headers.delete(NATIVE_AUTH_TOKEN_HEADER);
    const exposed = (headers.get("Access-Control-Expose-Headers") ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value && value.toLowerCase() !== NATIVE_AUTH_TOKEN_HEADER);
    if (exposed.length > 0) headers.set("Access-Control-Expose-Headers", exposed.join(", "));
    else headers.delete("Access-Control-Expose-Headers");
  }
  return new Response(response.body, { headers, status: response.status, statusText: response.statusText });
}

function preflightResponse(policy: AuthPolicy, request: Request): Response {
  const allowedHeaders = policy.turnstileEnabled ? ["content-type", "x-captcha-response"] : ["content-type"];
  const requestedMethod = request.headers.get("Access-Control-Request-Method")?.toUpperCase();
  const requestedHeaders = (request.headers.get("Access-Control-Request-Headers") ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (
    !requestedMethod ||
    !CORS_METHODS.has(requestedMethod) ||
    requestedHeaders.some((name) => !allowedHeaders.includes(name))
  ) {
    return errorResponse(403, "request_origin_not_allowed");
  }
  const headers = corsHeaders(policy);
  headers.set("Access-Control-Allow-Headers", allowedHeaders.join(", "));
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, POST");
  headers.set("Access-Control-Max-Age", "600");
  return new Response(null, { headers, status: 204 });
}

function isRejectedBoundary(
  policy: AuthPolicy,
  request: Request,
  url: URL,
  path: string,
  allowMissingOrigin?: boolean,
): boolean {
  const origin = request.headers.get("Origin");
  if (url.origin !== policy.baseURL || (origin !== null && origin !== policy.origin)) return true;
  const method = request.method.toUpperCase();
  if (isNativeAuthRequest(policy, request)) return !isNativePath(policy, method, path);
  return !SAFE_METHODS.has(method) && origin !== policy.origin && !(allowMissingOrigin && origin === null);
}

async function enforceRequestBoundary(
  policy: AuthPolicy,
  request: Request,
  path: string,
  emit: AuthSecurityEventListener | undefined,
  allowMissingOrigin?: boolean,
): Promise<Response | null> {
  const method = request.method.toUpperCase();
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const rejected = isRejectedBoundary(policy, request, url, path, allowMissingOrigin);
  if (!rejected && method === "OPTIONS") {
    if (origin === policy.origin) return preflightResponse(policy, request);
  } else if (!rejected) return null;
  await emitSecurityEvent(emit, {
    origin,
    path,
    type: "request_origin_rejected",
  });
  return errorResponse(403, "request_origin_not_allowed");
}

interface AuthRequestEnforcement {
  allowMissingOrigin?: boolean | undefined;
  /** The full handler buffers every code request after the IP check and admits addresses in the background. */
  codeRequest?: (request: Request) => Promise<Response>;
  database?: D1Database | undefined;
  /** Runs security events for unapproved addresses after the response, so they cost no response time. */
  defer?: ((task: Promise<void>) => void) | undefined;
  emit?: AuthSecurityEventListener | undefined;
  /**
   * Lets an email-code sign-in for an unapproved address continue to Better Auth. No code is ever stored
   * for such an address, so Better Auth rejects it the same way, with the same work, as a wrong code.
   */
  signInReachesProtocol?: boolean | undefined;
}

async function reportSecurityEvent(enforcement: AuthRequestEnforcement, event: AuthSecurityEvent): Promise<void> {
  const task = emitSecurityEvent(enforcement.emit, event);
  if (enforcement.defer) enforcement.defer(task);
  else await task;
}

async function rejectUnauthorizedEmail(
  policy: AuthPolicy,
  path: string,
  email: string,
  invalidCredentialsCode: string,
  enforcement: AuthRequestEnforcement,
): Promise<Response | null> {
  if (path === policy.basePath + EMAIL_OTP_SEND_PATH) {
    if (email) await reportSecurityEvent(enforcement, { email, type: "email_otp_delivery_suppressed" });
    return genericEmailResponse();
  }
  if (path === policy.basePath + MAGIC_LINK_SEND_PATH) {
    if (email) await reportSecurityEvent(enforcement, { email, type: "magic_link_delivery_suppressed" });
    return genericEmailResponse();
  }
  if (path === policy.basePath + EMAIL_OTP_SIGN_IN_PATH) {
    if (email) await reportSecurityEvent(enforcement, { email, path, type: "credentials_rejected" });
    return enforcement.signInReachesProtocol ? null : invalidSignInCodeResponse();
  }
  if (email) await emitSecurityEvent(enforcement.emit, { email, path, type: "credentials_rejected" });
  return errorResponse(401, invalidCredentialsCode);
}

function clientIp(request: Request): string {
  return request.headers.get("cf-connecting-ip")?.trim() || NO_TRUSTED_IP_KEY;
}

/**
 * Atomically increments (or starts) a fixed-window counter in one statement: SQLite evaluates
 * the `ON CONFLICT` update as part of the same atomic operation as the insert attempt, so
 * concurrent callers for the same key are serialized by the database rather than racing on a
 * separate read-then-write pair. Returns the resulting count for this window.
 */
async function consumePreAuthRateLimitCount(
  database: D1Database,
  rateLimitTable: string,
  key: string,
): Promise<number> {
  const now = Date.now();
  const windowStart = now - PRE_AUTH_RATE_LIMIT_WINDOW_SECONDS * 1000;
  const row = await database
    .prepare(
      `INSERT INTO "${rateLimitTable}" ("id", "key", "count", "lastRequest")
       VALUES (?1, ?2, 1, ?3)
       ON CONFLICT("key") DO UPDATE SET
         "count" = CASE WHEN "lastRequest" <= ?4 THEN 1 ELSE "count" + 1 END,
         "lastRequest" = CASE WHEN "lastRequest" <= ?4 THEN ?3 ELSE "lastRequest" END
       RETURNING "count"`,
    )
    .bind(crypto.randomUUID(), key, now, windowStart)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

async function enforcePreAuthRateLimit(
  policy: AuthPolicy,
  database: D1Database,
  request: Request,
  path: string,
  emit: AuthSecurityEventListener | undefined,
): Promise<Response | null> {
  const key = `pre-auth:${clientIp(request)}:${path}`;
  const count = await consumePreAuthRateLimitCount(database, policy.tableNames.rateLimit, key);
  if (count <= PRE_AUTH_RATE_LIMIT_MAX) return null;
  await emitSecurityEvent(emit, { path, type: "request_rate_limited" });
  return rateLimitedResponse();
}

function isAuthPath(policy: AuthPolicy, pathname: string): boolean {
  return pathname === policy.basePath || pathname.startsWith(`${policy.basePath}/`);
}

async function enforceEmailAdmission(
  policy: AuthPolicy,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
  invalidCredentialsCode: string,
  request: Request,
  path: string,
  enforcement: AuthRequestEnforcement,
): Promise<Response | null> {
  const sendsEmail = [EMAIL_OTP_SEND_PATH, MAGIC_LINK_SEND_PATH].some((suffix) => path === policy.basePath + suffix);
  if (enforcement.codeRequest && sendsEmail) {
    return enforcement.codeRequest(request);
  }
  const email = await requestEmail(request);
  if (email === null || (email !== "" && (await authorizeEmail(email)))) return null;
  return rejectUnauthorizedEmail(policy, path, email, invalidCredentialsCode, enforcement);
}

async function enforceAuthRequest(
  policy: AuthPolicy,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
  invalidCredentialsCode: string,
  request: Request,
  enforcement: AuthRequestEnforcement = {},
): Promise<Response | null> {
  const { allowMissingOrigin, database, emit } = enforcement;
  const url = new URL(request.url);
  if (!isAuthPath(policy, url.pathname)) return null;

  const originRejection = await enforceRequestBoundary(policy, request, url.pathname, emit, allowMissingOrigin);
  if (originRejection) return originRejection;

  if (request.method.toUpperCase() !== "POST") return null;

  // Better Auth's own rate limiter lives inside auth.handler and never runs for a request
  // rejected here, so a request that will be rejected below for an unauthorized email must
  // still be bounded — otherwise authorizeEmail (a D1 lookup for multi-user consumers) could
  // be invoked without limit. Requests that pass through to auth.handler remain additionally
  // bounded by Better Auth's own configured rate limit.
  if (database) {
    const rateLimitRejection = await enforcePreAuthRateLimit(policy, database, request, url.pathname, emit);
    if (rateLimitRejection) return rateLimitRejection;
  }

  return enforceEmailAdmission(policy, authorizeEmail, invalidCredentialsCode, request, url.pathname, enforcement);
}

export function enforceOwnerAuthRequest(policy: OwnerAuthPolicy, request: Request): Promise<Response | null> {
  return enforceAuthRequest(policy, (email) => email === policy.ownerEmail, "invalid_owner_credentials", request);
}

function isPostTo(policy: AuthPolicy, request: Request, path: string): boolean {
  return request.method.toUpperCase() === "POST" && new URL(request.url).pathname === policy.basePath + path;
}

/** Copies the body so the request stays readable after the response has been returned. */
async function bufferedRequest(request: Request): Promise<Request> {
  return new Request(request.url, {
    body: await request.arrayBuffer(),
    headers: request.headers,
    method: request.method,
  });
}

const SESSION_INDEPENDENT_POST_PATHS: readonly string[] = [
  EMAIL_OTP_SEND_PATH,
  EMAIL_OTP_SIGN_IN_PATH,
  MAGIC_LINK_SEND_PATH,
  MAGIC_LINK_VERIFY_PATH,
  "/passkey/verify-authentication",
  SOCIAL_SIGN_IN_PATH,
];

function isSessionIndependentRequest(policy: AuthPolicy, request: Request): boolean {
  const method = request.method.toUpperCase();
  const path = new URL(request.url).pathname.slice(policy.basePath.length);
  if (path === "/sign-out" || path.startsWith(PROVIDER_CALLBACK_PREFIX)) return true;
  return method === "POST"
    ? SESSION_INDEPENDENT_POST_PATHS.includes(path)
    : method === "GET" && path === "/passkey/generate-authenticate-options";
}

/** A session whose email the application no longer authorizes may only sign out or start a new sign-in. */
async function isUnauthorizedSessionRequest(
  policy: AuthPolicy,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
  request: Request,
  session: { user: { email: string } } | null,
): Promise<boolean> {
  return (
    session !== null &&
    !(await authorizeEmail(normalizeAuthEmail(session.user.email))) &&
    !isSessionIndependentRequest(policy, request)
  );
}

async function authorizeUserId(
  database: D1Database,
  userTable: string,
  userId: string,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
): Promise<boolean> {
  const user = await database
    .prepare(`SELECT "email" FROM "${userTable}" WHERE "id" = ?`)
    .bind(userId)
    .first<{ email: string }>();
  return user !== null && authorizeEmail(normalizeAuthEmail(user.email));
}

async function authorizePasskeyCredential(
  database: D1Database,
  passkeyTable: string,
  userTable: string,
  credentialId: string,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
): Promise<boolean> {
  const user = await database
    .prepare(
      `SELECT u."email" AS "email" FROM "${passkeyTable}" p INNER JOIN "${userTable}" u ON u."id" = p."userId" WHERE p."credentialID" = ?`,
    )
    .bind(credentialId)
    .first<{ email: string }>();
  return user !== null && authorizeEmail(normalizeAuthEmail(user.email));
}

async function listAuthSessionsForUser(
  database: D1Database,
  sessionTable: string,
  userId: string,
): Promise<AuthSessionSummary[]> {
  const result = await database
    .prepare(
      `SELECT "id", "createdAt", "updatedAt", "expiresAt", "ipAddress", "userAgent" FROM "${sessionTable}" WHERE "userId" = ? AND "expiresAt" > ? ORDER BY "createdAt" DESC`,
    )
    .bind(userId, Date.now())
    .all<StoredAuthSessionSummary>();
  return result.results.map((session) => ({
    createdAt: new Date(session.createdAt).toISOString(),
    expiresAt: new Date(session.expiresAt).toISOString(),
    id: session.id,
    ipAddress: session.ipAddress,
    updatedAt: new Date(session.updatedAt).toISOString(),
    userAgent: session.userAgent,
  }));
}

async function revokeAuthSessionForUser(
  database: D1Database,
  sessionTable: string,
  userId: string,
  sessionId: string,
): Promise<boolean> {
  const result = await database
    .prepare(`DELETE FROM "${sessionTable}" WHERE "userId" = ? AND "id" = ?`)
    .bind(userId, sessionId)
    .run();
  return result.meta.changes > 0;
}

async function revokeAllAuthSessionsForUser(
  database: D1Database,
  sessionTable: string,
  userId: string,
  disconnectStatements?: D1PreparedStatement[],
): Promise<number> {
  const removeSessions = database.prepare(`DELETE FROM "${sessionTable}" WHERE "userId" = ?`).bind(userId);
  // One D1 batch prevents a new login between revocations. Remove grants first so the session
  // trigger has no grants left to delete and only sessions count toward the lockout event.
  const result = disconnectStatements
    ? (await database.batch([...disconnectStatements, removeSessions])).at(-1)
    : await removeSessions.run();
  if (!result) throw new Error("auth_session_revocation_failed");
  return result.meta.changes;
}

async function pruneAuthRateLimits(
  database: D1Database,
  rateLimitTable: string,
  options: { now?: number; retentionSeconds?: number } = {},
): Promise<number> {
  const now = options.now ?? Date.now();
  const retentionSeconds = options.retentionSeconds ?? DEFAULT_RATE_LIMIT_RETENTION_SECONDS;
  if (!Number.isFinite(now) || !Number.isSafeInteger(retentionSeconds) || retentionSeconds <= 0) {
    throw new Error("auth_rate_limit_retention_invalid");
  }
  const result = await database
    .prepare(`DELETE FROM "${rateLimitTable}" WHERE "lastRequest" <= ?`)
    .bind(now - retentionSeconds * 1000)
    .run();
  return result.meta.changes;
}

function resolveAuthSecrets(options: AuthSecretOptions): { currentSecret: string; retainedSecrets: string[] } {
  if (options.secret !== undefined) return { currentSecret: options.secret, retainedSecrets: [] };
  const [current, ...previous] = options.secrets;
  if (!current) throw new Error("owner_auth_secret_invalid");
  const retainedSecrets = previous.map(({ value }) => value);
  if (options.legacySecret) retainedSecrets.push(options.legacySecret);
  return { currentSecret: current.value, retainedSecrets };
}

// Only registered routes the policy uses can reach either database-backed rate limiter.
function registeredAuthPaths(
  basePath: string,
  endpoints: { path?: string | undefined }[],
  providerIds: ReadonlySet<string>,
): Set<string> {
  const unused = new Set<string>(UNUSED_EMAIL_OTP_PATHS);
  const paths = new Set<string>();
  for (const { path } of endpoints) {
    if (path && !path.includes(":") && !unused.has(path)) paths.add(basePath + path);
  }
  for (const provider of providerIds) paths.add(basePath + PROVIDER_CALLBACK_PREFIX + provider);
  return paths;
}

function createConfiguredAuth<TPolicy extends AuthPolicy>(
  options: BaseAuthPolicyOptions & AuthRuntimeOptions,
  policy: TPolicy,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
  invalidCredentialsCode: string,
): AuthInstance<TPolicy> {
  const sessionExpiresIn = positiveInteger(
    options.sessionExpiresIn,
    DEFAULT_SESSION_LIFETIME_SECONDS,
    "owner_auth_session_lifetime_invalid",
  );
  const sessionUpdateAge = positiveInteger(
    options.sessionUpdateAge,
    DEFAULT_SESSION_UPDATE_AGE_SECONDS,
    "owner_auth_session_update_age_invalid",
  );

  const magicLink = options.magicLink ? resolveMagicLink(options.magicLink, policy.origin) : null;
  const emailEndpoints = [EMAIL_OTP_SEND_PATH, ...(magicLink ? [MAGIC_LINK_SEND_PATH] : [])];
  const turnstile = options.turnstile ? resolveTurnstileOptions(options.turnstile, policy, emailEndpoints) : null;
  const socialProviderIds = Object.keys(options.socialProviders ?? {});
  const oidcProviders = resolveOidcProviders(options.oidcProviders, socialProviderIds);
  const oidcProviderIds = new Set(oidcProviders.map(({ providerId }) => providerId));
  const providerIds = new Set([...socialProviderIds, ...oidcProviderIds]);

  const { currentSecret, retainedSecrets } = resolveAuthSecrets(options);
  const nativeTransport = createNativeSessionTransport(currentSecret, retainedSecrets);
  const agentApp = { ...policy, database: options.database, userTable: policy.tableNames.user };
  const agent = options.agentAccess
    ? configureAgentAccess(options.agentAccess, agentApp, (email) => authorizeEmail(normalizeAuthEmail(email)))
    : undefined;

  const createMagicLinkPlugin = (link: ReturnType<typeof resolveMagicLink>) =>
    magicLinkPlugin({
      expiresIn: link.expiresIn,
      rateLimit: policy.emailOtpRateLimit,
      sendMagicLink: async ({ email, token }) => {
        const normalizedEmail = normalizeAuthEmail(email);
        const event = { email: normalizedEmail, type: "magic_link_requested" } as const;
        await emitSecurityEvent(options.onSecurityEvent, event);
        try {
          await link.send(magicLinkEmail(link, normalizedEmail, token));
        } catch {
          await emitSecurityEvent(options.onSecurityEvent, { ...event, type: "magic_link_delivery_failed" });
        }
      },
      storeToken: {
        hash: (token) => makeSignature(`santi-auth/magic-link/v1\0${token}`, currentSecret),
        type: "custom-hasher",
      },
    });

  const createInstance = (withOidc: boolean) =>
    betterAuth({
      advanced: {
        cookiePrefix: policy.cookiePrefix,
        ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
        useSecureCookies: policy.secureCookies,
      },
      appName: options.appName.trim(),
      basePath: policy.basePath,
      baseURL: policy.baseURL,
      database: options.database,
      databaseHooks: {
        account: {
          create: {
            after: async ({ providerId, userId }) => {
              await emitSecurityEvent(options.onSecurityEvent, { providerId, type: "provider_account_linked", userId });
            },
          },
          delete: {
            after: async ({ providerId, userId }) => {
              await emitSecurityEvent(options.onSecurityEvent, {
                providerId,
                type: "provider_account_unlinked",
                userId,
              });
            },
          },
        },
        session: {
          create: {
            before: async (session) => {
              if (!(await authorizeUserId(options.database, policy.tableNames.user, session.userId, authorizeEmail))) {
                throw new APIError("UNAUTHORIZED", { message: invalidCredentialsCode });
              }
            },
            after: async (session) => {
              await emitSecurityEvent(options.onSecurityEvent, {
                sessionId: session.id,
                type: "session_created",
                userId: session.userId,
              });
            },
          },
        },
        user: {
          create: {
            before: async (user) => authorizeEmail(normalizeAuthEmail(user.email)),
          },
          update: {
            before: async (user) => typeof user.email !== "string" || authorizeEmail(normalizeAuthEmail(user.email)),
          },
        },
      },
      account: {
        // The email code always remains available, so removing the last provider cannot lock the user out.
        accountLinking: { allowUnlinkingAll: true },
        modelName: policy.tableNames.account,
      },
      emailAndPassword: { enabled: false },
      plugins: [
        emailOTP({
          allowedAttempts: 5,
          disableSignUp: false,
          expiresIn: 10 * 60,
          otpLength: 6,
          rateLimit: policy.emailOtpRateLimit,
          // Only the send route reaches delivery, and the handler runs that route after responding,
          // so delivery finishes inside the same background task.
          sendVerificationOTP: async ({ email, otp, type }) => {
            const normalizedEmail = normalizeAuthEmail(email);
            if (type !== "sign-in" || !(await authorizeEmail(normalizedEmail))) return;
            await emitSecurityEvent(options.onSecurityEvent, { email: normalizedEmail, type: "email_otp_requested" });
            try {
              await options.sendVerificationOTP({ email: normalizedEmail, otp });
            } catch {
              await emitSecurityEvent(options.onSecurityEvent, {
                email: normalizedEmail,
                type: "email_otp_delivery_failed",
              });
            }
          },
          storeOTP: { hash: (otp) => makeSignature(`santi-auth/email-otp/v1\0${otp}`, currentSecret) },
        }),
        passkey({
          advanced: { webAuthnChallengeCookie: `${policy.cookiePrefix}-passkey` },
          authentication: {
            afterVerification: async ({ clientData, verification }) => {
              if (!isPasskeyAuthenticationUserVerified(verification)) {
                throw new APIError("UNAUTHORIZED", { message: invalidCredentialsCode });
              }
              if (
                !(await authorizePasskeyCredential(
                  options.database,
                  policy.tableNames.passkey,
                  policy.tableNames.user,
                  clientData.id,
                  authorizeEmail,
                ))
              ) {
                throw new APIError("UNAUTHORIZED", { message: invalidCredentialsCode });
              }
            },
          },
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
          origin: policy.origin,
          registration: {
            afterVerification: ({ verification }) => {
              if (!isPasskeyRegistrationUserVerified(verification)) {
                throw new APIError("UNAUTHORIZED", { message: invalidCredentialsCode });
              }
            },
          },
          rpID: policy.relyingPartyId,
          rpName: options.appName.trim(),
          schema: { passkey: { modelName: policy.tableNames.passkey } },
        }),
        ...(magicLink ? [createMagicLinkPlugin(magicLink)] : []),
        ...(withOidc ? [genericOAuth({ config: oidcProviders })] : []),
        ...(agent ? [agent.plugin] : []),
        ...(turnstile ? [captcha(turnstile)] : []),
        ...(policy.nativeClients ? [bearer({ requireSignature: true })] : []),
      ],
      rateLimit: {
        enabled: true,
        max: 100,
        modelName: policy.tableNames.rateLimit,
        storage: "database",
        window: 60,
      },
      secret: options.secrets === undefined ? options.secret : options.legacySecret,
      secrets: options.secrets,
      ...(options.socialProviders ? { socialProviders: options.socialProviders } : {}),
      session: {
        expiresIn: sessionExpiresIn,
        modelName: policy.tableNames.session,
        updateAge: sessionUpdateAge,
      },
      trustedOrigins: [policy.origin],
      user: {
        modelName: policy.tableNames.user,
        validateUserInfo: async ({ source, user }) => {
          if (typeof user.email !== "string") return { error: invalidCredentialsCode };
          const email = normalizeAuthEmail(user.email);
          // An address the provider has not verified proves nothing about who owns it.
          const unverified = source.method === "oauth" && user.emailVerified !== true;
          if (!unverified && (await authorizeEmail(email))) return;
          await emitSecurityEvent(options.onSecurityEvent, {
            email,
            path: source.method,
            type: "credentials_rejected",
          });
          return { error: unverified ? "provider_email_not_verified" : invalidCredentialsCode };
        },
      },
      verification: { modelName: policy.tableNames.verification },
    });

  const auth = createInstance(false);
  // Better Auth runs OIDC discovery while it starts. A separate instance, started by the first request for one of these
  // providers, keeps every other sign-in method working when an identity provider is slow or down.
  let oidcAuth: ReturnType<typeof createInstance> | undefined;
  async function protocolHandler(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.slice(policy.basePath.length);
    if (!(await usesOidcProvider(request, path, oidcProviderIds))) return auth.handler(request);
    oidcAuth ??= createInstance(true);
    return oidcAuth.handler(request);
  }

  const knownPaths = registeredAuthPaths(policy.basePath, Object.values(auth.api), providerIds);
  const agentAccess = agent?.access(auth);

  function failedVerification(response: Response): Response {
    if (response.status >= 500) {
      const event: AuthSecurityEvent = { type: "email_otp_verification_error" };
      options.waitUntil(deferLifecycleTask(() => emitSecurityEvent(options.onSecurityEvent, event)));
    }
    void response.body?.cancel().catch(() => undefined);
    return invalidSignInCodeResponse();
  }

  async function verifyMagicLink(request: Request): Promise<Response> {
    const verification = await magicLinkVerifyRequest(request);
    if (!verification) return invalidMagicLinkResponse();
    const response = await auth.handler(verification);
    void response.body?.cancel().catch(() => undefined);
    if (response.ok) {
      const headers = new Headers({ "Cache-Control": "no-store" });
      for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
      return Response.json({ success: true }, { headers });
    }
    if (response.status >= 500) {
      const event: AuthSecurityEvent = { type: "magic_link_verification_error" };
      options.waitUntil(deferLifecycleTask(() => emitSecurityEvent(options.onSecurityEvent, event)));
    }
    return invalidMagicLinkResponse();
  }

  // Throws when the code or link could not be issued, so the caller reports it without any detail.
  async function issueEmailCredential(request: Request, sendsLink: boolean): Promise<void> {
    const email = await requestEmail(request);
    if (!email) return;
    if (!(await authorizeEmail(email))) {
      await emitSecurityEvent(options.onSecurityEvent, {
        email,
        type: sendsLink ? "magic_link_delivery_suppressed" : "email_otp_delivery_suppressed",
      });
      return;
    }
    const response = await auth.handler(
      await sessionRequest(policy, sendsLink ? magicLinkSendRequest(request, email) : request, nativeTransport),
    );
    void response.body?.cancel().catch(() => undefined);
    // The public answer stays the same, so only this event shows that no email was sent.
    if (response.status === 429) {
      await emitSecurityEvent(options.onSecurityEvent, {
        email,
        type: sendsLink ? "magic_link_request_throttled" : "email_otp_request_throttled",
      });
      return;
    }
    if (response.status >= 500) throw new Error("auth_email_credential_issuance_failed");
  }

  async function codeRequest(incoming: Request): Promise<Response> {
    const sendsLink = isPostTo(policy, incoming, MAGIC_LINK_SEND_PATH);
    // Finish reading the body while the Worker still owns it. Both admission paths do the same
    // work before the response, even when the consumer checks membership in a remote database.
    const request = await bufferedRequest(incoming);
    options.waitUntil(
      deferLifecycleTask(async () => {
        try {
          await issueEmailCredential(request, sendsLink);
          return;
        } catch {
          // Never forward a provider error, request body, or code to the listener.
        }
        await emitSecurityEvent(options.onSecurityEvent, {
          type: sendsLink ? "magic_link_issuance_failed" : "email_otp_issuance_failed",
        });
      }),
    );
    return genericEmailResponse();
  }
  function prepareRequest(incoming: Request): ReturnType<typeof prepareAgentRequest> {
    const { pathname } = new URL(incoming.url);
    const formPost = providerFormPost(incoming, pathname.slice(policy.basePath.length), providerIds);
    let prepared: ReturnType<typeof prepareAgentRequest> = {
      allowMissingOrigin: formPost !== null,
      request: formPost ?? incoming,
    };
    if (agent && !formPost) prepared = prepareAgentRequest(incoming, policy.basePath);
    if (prepared instanceof Response) return prepared;
    // Opening a URL must never use up a link, so only the confirmation page's POST can verify one.
    const method = incoming.method.toUpperCase();
    const opensLink =
      pathname === policy.basePath + MAGIC_LINK_VERIFY_PATH && method !== "OPTIONS" && SAFE_METHODS.has(method);
    return opensLink || !knownPaths.has(pathname) ? new Response(null, { status: 404 }) : prepared;
  }

  async function admittedResponse(request: Request): Promise<Response> {
    if (
      isNativeAuthRequest(policy, request) &&
      isPostTo(policy, request, SOCIAL_SIGN_IN_PATH) &&
      !(await hasIdToken(request))
    ) {
      return errorResponse(403, "native_id_token_required");
    }
    const currentSession = await auth.api.getSession({
      headers: request.headers,
      query: { disableCookieCache: true, disableRefresh: true },
    });
    if (await isUnauthorizedSessionRequest(policy, authorizeEmail, request, currentSession)) {
      return withCors(policy, request, errorResponse(401, invalidCredentialsCode));
    }
    if (isPostTo(policy, request, MAGIC_LINK_VERIFY_PATH)) {
      return withCors(policy, request, await verifyMagicLink(request));
    }
    const response = await protocolHandler(request);
    if (!response.ok && isPostTo(policy, request, EMAIL_OTP_SIGN_IN_PATH)) {
      return withCors(policy, request, failedVerification(response));
    }
    const shaped = await shapeSessionTransport(policy, request, response, nativeTransport);
    return withCors(policy, request, shaped);
  }

  return {
    ...(agentAccess ? { agentAccess } : {}),
    emergencyLockout: async (userId: string): Promise<number> => {
      const revokedSessions = await revokeAllAuthSessionsForUser(
        options.database,
        policy.tableNames.session,
        userId,
        agent?.disconnectStatements(userId),
      );
      await emitSecurityEvent(options.onSecurityEvent, { revokedSessions, type: "emergency_lockout", userId });
      return revokedSessions;
    },
    handler: async (incoming: Request): Promise<Response> => {
      const prepared = prepareRequest(incoming);
      if (prepared instanceof Response) return prepared;
      const incomingRequest = prepared.request;
      const rejection = await enforceAuthRequest(policy, authorizeEmail, invalidCredentialsCode, incomingRequest, {
        allowMissingOrigin: prepared.allowMissingOrigin,
        codeRequest,
        database: options.database,
        defer: (task) => {
          options.waitUntil(task);
        },
        emit: options.onSecurityEvent,
        signInReachesProtocol: true,
      });
      if (rejection) return withCors(policy, incomingRequest, rejection);
      const request = prepared.allowMissingOrigin
        ? incomingRequest
        : await sessionRequest(policy, incomingRequest, nativeTransport);
      return admittedResponse(request);
    },
    listSessions: (userId: string): Promise<AuthSessionSummary[]> =>
      listAuthSessionsForUser(options.database, policy.tableNames.session, userId),
    policy,
    pruneRateLimits: (pruneOptions) => pruneAuthRateLimits(options.database, policy.tableNames.rateLimit, pruneOptions),
    resolveSession: async (incoming: Headers): Promise<ResolvedAuthSessionIdentity | null> => {
      const headers =
        policy.nativeClients && incoming.has("Authorization")
          ? await nativeTransport.headers(incoming, "preserve")
          : incoming;
      const session = await auth.api.getSession({
        headers,
        query: { disableCookieCache: true, disableRefresh: true },
      });
      if (!session) return null;
      const email = normalizeAuthEmail(session.user.email);
      if (!(await authorizeEmail(email))) return null;
      return {
        authenticatedAt: requireDate(session.session.createdAt, "auth_session_created_at_invalid"),
        email,
        expiresAt: requireDate(session.session.expiresAt, "auth_session_expires_at_invalid"),
        sessionId: session.session.id,
        userId: session.user.id,
      };
    },
    revokeAllSessions: async (userId: string): Promise<number> => {
      const revokedSessions = await revokeAllAuthSessionsForUser(options.database, policy.tableNames.session, userId);
      if (revokedSessions > 0) {
        await emitSecurityEvent(options.onSecurityEvent, { revokedSessions, type: "sessions_revoked_all", userId });
      }
      return revokedSessions;
    },
    revokeSession: async (userId: string, sessionId: string): Promise<boolean> => {
      const revoked = await revokeAuthSessionForUser(options.database, policy.tableNames.session, userId, sessionId);
      if (revoked) {
        await emitSecurityEvent(options.onSecurityEvent, { sessionId, type: "session_revoked", userId });
      }
      return revoked;
    },
  };
}

export function createMultiUserAuth(options: MultiUserAuthOptions): MultiUserAuthInstance {
  const policy = resolveAuthPolicy(options);
  return createConfiguredAuth(options, policy, (email) => options.authorizeEmail(email), "invalid_credentials");
}

export function createOwnerAuth(options: OwnerAuthOptions): OwnerAuthInstance {
  const policy = resolveOwnerAuthPolicy(options);
  return createConfiguredAuth(options, policy, (email) => email === policy.ownerEmail, "invalid_owner_credentials");
}
