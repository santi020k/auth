import type { D1Database } from "@cloudflare/workers-types";
import type { BetterAuthOptions } from "better-auth";

import type { AuthAgentAccess, AuthAgentOptions } from "./agent.js";
import type { AuthSecurityEventListener } from "./security-events.js";
import type { AuthMagicLinkOptions, AuthOidcProvider } from "./sign-in-methods.js";
import type { AuthTableNames } from "./tables.js";

export interface AuthEmail {
  email: string;
  otp: string;
}

export interface AuthEmailOtpRateLimit {
  max: number;
  window: number;
}

export type AuthVersionedSecret = NonNullable<BetterAuthOptions["secrets"]>[number];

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

export type AuthSecretOptions = AuthSimpleSecretOptions | AuthVersionedSecretOptions;

interface BaseAuthPolicyConfiguration {
  appName: string;
  basePath?: `/${string}`;
  /** Origin that serves the auth routes. HTTPS, or HTTP on `localhost`, `127.0.0.1` or `[::1]`. */
  baseURL: string;
  /** Origin of the pages that call the auth routes, when it differs from `baseURL`. Default: `baseURL`. */
  browserOrigin?: string;
  cookiePrefix: string;
  /**
   * Codes and sign-in links one address can receive in a window, however many IP addresses ask. Each new code
   * replaces the last one, so this also bounds how many codes an attacker can try. Default: 5 per hour.
   */
  emailAddressRateLimit?: AuthEmailOtpRateLimit;
  /**
   * Email codes one address can submit in a window. Later attempts fail without being checked. A successful sign-in
   * resets the count. Default: 10 per hour.
   */
  emailOtpAttemptLimit?: AuthEmailOtpRateLimit;
  /** Per-IP limit on code requests and code sign-ins. Default: 3 per 10 minutes. */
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

export type BaseAuthPolicyOptions = BaseAuthPolicyConfiguration & AuthSecretOptions;

export interface AuthTurnstileOptions {
  allowedHostnames?: readonly string[];
  endpoints?: readonly string[];
  expectedAction?: string;
  secretKey: string;
}

export interface AuthRuntimeOptions {
  /**
   * Preview: let users approve agent clients such as MCP connectors. Requires the agent migrations.
   *
   * @experimental
   */
  agentAccess?: AuthAgentOptions;
  database: D1Database;
  /** Email a single-use sign-in link as an alternative to the six-digit code. Off unless configured. */
  magicLink?: AuthMagicLinkOptions;
  onSecurityEvent?: AuthSecurityEventListener;
  sendVerificationOTP(email: AuthEmail): Promise<void>;
  sessionExpiresIn?: number;
  /**
   * Seconds since sign-in during which a session may add a passkey or unlink a provider. Older sessions must sign in
   * again first, so a stolen session cannot add a lasting credential. Default: 900.
   */
  sessionFreshAge?: number;
  sessionUpdateAge?: number;
  waitUntil(task: Promise<void>): void;
}

export interface AuthPolicy {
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

/** The signed-in user behind a request. Dates are ISO 8601 strings. */
export interface AuthSessionIdentity {
  /** When this session was created by a sign-in. */
  authenticatedAt: string;
  email: string;
  expiresAt: string;
  sessionId: string;
  userId: string;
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

export interface StoredAuthSessionSummary {
  createdAt: number;
  expiresAt: number;
  id: string;
  ipAddress: string | null;
  updatedAt: number;
  userAgent: string | null;
}

export interface AuthInstance<TPolicy extends AuthPolicy> {
  /**
   * Preview: present when `agentAccess` is configured.
   *
   * @experimental
   */
  agentAccess?: AuthAgentAccess;
  /**
   * Revokes sessions and enabled agent grants and removes passkeys and provider links in one batch, so only a new
   * email sign-in gets back in. Reports `emergency_lockout` with each count and returns the session count.
   */
  emergencyLockout(userId: string): Promise<number>;
  handler(request: Request): Promise<Response>;
  /** Lists `userId`'s active sessions, newest first. */
  listSessions(userId: string): Promise<AuthSessionSummary[]>;
  policy: TPolicy;
  /** Deletes expired rate-limit counters. Call from consumer-owned scheduled maintenance. */
  pruneRateLimits(options?: { now?: number; retentionSeconds?: number }): Promise<number>;
  resolveSession(headers: Headers): Promise<AuthSessionIdentity | null>;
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

export type OwnerAuthInstance = AuthInstance<OwnerAuthPolicy>;
