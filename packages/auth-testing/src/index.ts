import type { D1Database } from "@cloudflare/workers-types";
import { type AuthMigrationOptions, createAuthD1Migration } from "@santi020k/auth-migrations";
import { generateAuthAgentMigrationStatements } from "@santi020k/auth-migrations/agent";
import { Miniflare } from "miniflare";

export interface AuthD1TestHarness {
  database: D1Database;
  dispose(): Promise<void>;
}

export interface AuthD1TestHarnessOptions extends AuthMigrationOptions {
  /**
   * Preview: opt into the connector schema and session revocation trigger in the isolated test database.
   *
   * @experimental
   */
  agentAccess?: { actionApprovals?: boolean };
  compatibilityDate?: string;
  databaseName?: string;
  /**
   * Replaces the base schema. Pass a whole migration file as one string, or complete statements as an array. A string
   * is split on semicolons outside quoted text, comments and trigger bodies.
   */
  migration?: string | readonly string[];
}

const IDENTIFIER_CHARACTER = /[A-Za-z0-9_$]/u;
const CLOSING_QUOTES: Readonly<Record<string, string>> = { '"': '"', "'": "'", "[": "]", "`": "`" };

interface SkippedText {
  end: number;
  keep: boolean;
}

function commentEnd(sql: string, index: number): SkippedText | null {
  const opening = sql.slice(index, index + 2);
  if (opening === "--") {
    const end = sql.indexOf("\n", index);
    return { end: end === -1 ? sql.length : end, keep: false };
  }
  if (opening !== "/*") return null;
  const end = sql.indexOf("*/", index + 2);
  return { end: end === -1 ? sql.length : end + 2, keep: false };
}

function quotedEnd(sql: string, index: number): SkippedText | null {
  const quote = CLOSING_QUOTES[sql.charAt(index)];
  if (quote === undefined) return null;
  let end = index + 1;
  while (end < sql.length) {
    if (sql.charAt(end) !== quote) end += 1;
    // A doubled quote inside the literal is an escaped quote.
    else if (quote !== "]" && sql.charAt(end + 1) === quote) end += 2;
    else return { end: end + 1, keep: true };
  }
  return { end: sql.length, keep: true };
}

function wordEnd(sql: string, index: number): number {
  let end = index;
  while (end < sql.length && IDENTIFIER_CHARACTER.test(sql.charAt(end))) end += 1;
  return end;
}

/** Tracks `BEGIN`, `CASE` and `END` inside a `CREATE [TEMP] TRIGGER` statement, where semicolons do not end it. */
class StatementBlocks {
  private depth = 0;
  private readonly words: string[] = [];

  get open(): boolean {
    return this.depth > 0;
  }

  add(word: string): void {
    const upper = word.toUpperCase();
    this.words.push(upper);
    if (!this.isTrigger()) return;
    if (upper === "BEGIN" || upper === "CASE") this.depth += 1;
    else if (upper === "END") this.depth = Math.max(0, this.depth - 1);
  }

  private isTrigger(): boolean {
    const [first, second, third] = this.words;
    if (first !== "CREATE") return false;
    const temporary = second === "TEMP" || second === "TEMPORARY";
    return (temporary ? third : second) === "TRIGGER";
  }
}

/** Splits SQL into complete statements. Semicolons in quoted text, comments and trigger bodies stay in place. */
function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let blocks = new StatementBlocks();
  let index = 0;
  const finish = () => {
    if (current.trim()) statements.push(current.trim());
    current = "";
    blocks = new StatementBlocks();
  };
  while (index < sql.length) {
    const skipped = commentEnd(sql, index) ?? quotedEnd(sql, index);
    const end = skipped?.end ?? wordEnd(sql, index);
    if (skipped) {
      current += skipped.keep ? sql.slice(index, end) : " ";
    } else if (end > index) {
      blocks.add(sql.slice(index, end));
      current += sql.slice(index, end);
    } else if (sql.charAt(index) === ";" && !blocks.open) {
      finish();
    } else {
      current += sql.charAt(index);
    }
    index = Math.max(end, index + 1);
  }
  finish();
  return statements;
}

function harnessSchema(options: AuthD1TestHarnessOptions): string[] {
  const names = options.tablePrefix === undefined ? {} : { tablePrefix: options.tablePrefix };
  const migration = options.migration ?? createAuthD1Migration(names);
  const statements = typeof migration === "string" ? splitSqlStatements(migration) : [...migration];
  if (options.agentAccess) {
    // The revocation trigger contains semicolons. Pass the complete statement to D1.
    statements.push(...generateAuthAgentMigrationStatements({ ...names, component: "access" }));
    statements.push(...generateAuthAgentMigrationStatements({ ...names, component: "session-revocation" }));
    if (options.agentAccess.actionApprovals) {
      statements.push(...generateAuthAgentMigrationStatements({ ...names, component: "action-approvals" }));
    }
  }
  return statements;
}

// Miniflare types bindings with `@cloudflare/workers-types/experimental`, while the auth packages accept the stable
// entry point's `D1Database` class type. Narrow the binding at runtime instead of asserting across declarations.
function isD1Database(value: unknown): value is D1Database {
  return (
    typeof value === "object" &&
    value !== null &&
    "batch" in value &&
    typeof value.batch === "function" &&
    "exec" in value &&
    typeof value.exec === "function" &&
    "prepare" in value &&
    typeof value.prepare === "function"
  );
}

export async function createAuthD1TestHarness(options: AuthD1TestHarnessOptions = {}): Promise<AuthD1TestHarness> {
  const statements = harnessSchema(options);
  const databaseName = options.databaseName ?? `auth-test-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          compatibilityDate: options.compatibilityDate ?? "2026-09-24",
          env: { AUTH_DB: { name: databaseName, type: "d1" } },
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                contents: "export default { fetch() { return new Response('unused'); } };",
                type: "esm",
              },
            },
            modulesRoot: process.cwd(),
          },
          name: databaseName,
        },
      },
    ],
  });
  try {
    const database: unknown = await miniflare.getD1Database("AUTH_DB");
    if (!isD1Database(database)) throw new Error("auth_test_d1_binding_invalid");
    await database.batch(statements.map((statement) => database.prepare(statement)));
    return {
      database,
      dispose: () => miniflare.dispose(),
    };
  } catch (error) {
    await miniflare.dispose();
    throw error;
  }
}

export interface AuthJsonRequestOptions {
  basePath?: `/${string}`;
  body?: Record<string, unknown>;
  cookie?: string;
  method?: "DELETE" | "GET" | "PATCH" | "POST";
  origin: string;
  path: `/${string}`;
}

export function createAuthJsonRequest(options: AuthJsonRequestOptions): Request {
  const headers = new Headers({ Accept: "application/json", Origin: options.origin });
  if (options.cookie) headers.set("Cookie", options.cookie);
  if (options.body) headers.set("Content-Type", "application/json");
  return new Request(`${options.origin}${options.basePath ?? "/api/auth"}${options.path}`, {
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    headers,
    method: options.method ?? (options.body ? "POST" : "GET"),
  });
}

interface ResponseCookie {
  name: string;
  pair: string;
}

function isRemoval(attributes: readonly string[], value: string): boolean {
  if (value === "") return true;
  return attributes.some((attribute) => {
    const [name = "", setting = ""] = attribute.split("=", 2).map((part) => part.trim());
    const lowered = name.toLowerCase();
    if (lowered === "max-age") return Number(setting) <= 0;
    return lowered === "expires" && Date.parse(setting) <= Date.now();
  });
}

/**
 * Reads each `Set-Cookie` header separately with `getSetCookie()`: `get("Set-Cookie")` joins them with commas, which
 * a naive split parses incorrectly. Cookies the response deletes are left out.
 */
function responseCookies(response: Response): ResponseCookie[] {
  const cookies: ResponseCookie[] = [];
  for (const header of response.headers.getSetCookie()) {
    const [pair = "", ...attributes] = header.split(";").map((part) => part.trim());
    const separator = pair.indexOf("=");
    if (separator < 1) continue;
    const name = pair.slice(0, separator);
    if (isRemoval(attributes, pair.slice(separator + 1))) continue;
    cookies.push({ name, pair });
  }
  return cookies;
}

/** Returns the `name=value` pair of the named cookie the response sets. */
export function readResponseCookie(response: Response, name: string): string {
  const cookie = responseCookies(response).find((candidate) => candidate.name === name);
  if (!cookie) throw new Error("auth_test_cookie_missing");
  return cookie.pair;
}

/** Returns every cookie the response sets as one `Cookie` request header value, as a browser would send them back. */
export function readResponseCookies(response: Response): string {
  const cookies = responseCookies(response);
  if (cookies.length === 0) throw new Error("auth_test_cookie_missing");
  return cookies.map((cookie) => cookie.pair).join("; ");
}

export interface AuthContractFixtureOptions {
  allowedOrigin: string;
  basePath?: `/${string}`;
  disallowedOrigin?: string;
  protectedPath?: `/${string}`;
  rateLimitAttempts?: number;
  sessionCookie?: string;
}

export interface AuthContractRequestFixture {
  expectedStatus: number;
  kind: "expired-session" | "origin-allowed" | "origin-rejected" | "revoked-session";
  prerequisite: string;
  request: Request;
}

export interface AuthRateLimitContractFixture {
  expectedFinalStatus: number;
  kind: "rate-limit";
  prerequisite: string;
  requests: readonly Request[];
}

export interface AuthContractFixtures {
  expiredSession: AuthContractRequestFixture;
  originAllowed: AuthContractRequestFixture;
  originRejected: AuthContractRequestFixture;
  rateLimit: AuthRateLimitContractFixture;
  revokedSession: AuthContractRequestFixture;
}

function positiveAttempts(value: number | undefined): number {
  const attempts = value ?? 6;
  if (!Number.isSafeInteger(attempts) || attempts < 2) throw new Error("auth_test_rate_limit_attempts_invalid");
  return attempts;
}

/**
 * Canonical HTTP vectors for consumer contract suites. Prerequisites describe
 * the state a consumer must arrange in its own isolated harness before dispatch.
 */
export function createAuthContractFixtures(options: AuthContractFixtureOptions): AuthContractFixtures {
  const basePath = options.basePath ?? "/api/auth";
  const cookie = options.sessionCookie ?? "auth_fixture_session=fixture-token";
  const disallowedOrigin = options.disallowedOrigin ?? "https://not-allowed.invalid";
  const protectedPath = options.protectedPath ?? "/private";
  const sessionRequest = (origin: string) =>
    new Request(new URL(protectedPath, origin), { headers: { Cookie: cookie, Origin: origin } });
  const rateLimitRequest = () =>
    createAuthJsonRequest({
      basePath,
      body: { email: "fixture@example.com", type: "sign-in" },
      origin: options.allowedOrigin,
      path: "/email-otp/send-verification-otp",
    });
  return {
    expiredSession: {
      expectedStatus: 401,
      kind: "expired-session",
      prerequisite:
        "Insert an expired session, then dispatch this request to a consumer route protected by auth middleware.",
      request: sessionRequest(options.allowedOrigin),
    },
    originAllowed: {
      expectedStatus: 200,
      kind: "origin-allowed",
      prerequisite: "Configure allowedOrigin as the consumer browser origin.",
      request: createAuthJsonRequest({
        basePath,
        body: { email: "fixture@example.com", type: "sign-in" },
        origin: options.allowedOrigin,
        path: "/email-otp/send-verification-otp",
      }),
    },
    originRejected: {
      expectedStatus: 403,
      kind: "origin-rejected",
      prerequisite: "Do not add disallowedOrigin to the consumer origin allowlist.",
      request: createAuthJsonRequest({
        basePath,
        body: { email: "fixture@example.com", type: "sign-in" },
        origin: disallowedOrigin,
        path: "/email-otp/send-verification-otp",
      }),
    },
    rateLimit: {
      expectedFinalStatus: 200,
      kind: "rate-limit",
      prerequisite:
        "Enable the consumer's production-equivalent rate-limit policy in an isolated database. Confirm throttling through delivery counts, security events, or isolated database state; the public response stays generic HTTP 200 to prevent identity enumeration.",
      requests: Array.from({ length: positiveAttempts(options.rateLimitAttempts) }, rateLimitRequest),
    },
    revokedSession: {
      expectedStatus: 401,
      kind: "revoked-session",
      prerequisite:
        "Create and revoke this session, then dispatch this request to a consumer route protected by auth middleware.",
      request: sessionRequest(options.allowedOrigin),
    },
  };
}

export interface ConsumerIsolationFixture {
  cookiePrefix: string;
  tablePrefix: string;
}

export interface MachineAuthContractFixtureOptions {
  activationToken: string;
  digestMismatchToken: string;
  expiredToken: string;
  insufficientScopeToken: string;
  origin: string;
  path?: `/${string}`;
  revokedToken: string;
  unknownCredentialToken: string;
  validToken: string;
}

export interface MachineAuthContractRequestFixture {
  expectedStatus: 200 | 401 | 403;
  kind:
    | "active-at-boundary"
    | "digest-mismatch"
    | "expired-credential"
    | "insufficient-scope"
    | "malformed-token"
    | "missing-token"
    | "not-yet-active"
    | "oversized-token"
    | "revoked-credential"
    | "unknown-credential"
    | "valid-credential";
  prerequisite: string;
  request: Request;
}

export interface MachineAuthContractFixtures {
  activeAtBoundary: MachineAuthContractRequestFixture;
  digestMismatch: MachineAuthContractRequestFixture;
  expiredCredential: MachineAuthContractRequestFixture;
  insufficientScope: MachineAuthContractRequestFixture;
  malformedToken: MachineAuthContractRequestFixture;
  missingToken: MachineAuthContractRequestFixture;
  notYetActive: MachineAuthContractRequestFixture;
  oversizedToken: MachineAuthContractRequestFixture;
  revokedCredential: MachineAuthContractRequestFixture;
  unknownCredential: MachineAuthContractRequestFixture;
  validCredential: MachineAuthContractRequestFixture;
}

/** Canonical request vectors for a consumer route protected exclusively by machine credentials. */
export function createMachineAuthContractFixtures(
  options: MachineAuthContractFixtureOptions,
): MachineAuthContractFixtures {
  const url = new URL(options.path ?? "/machine", options.origin);
  const request = (token?: string) =>
    new Request(url, token === undefined ? undefined : { headers: { Authorization: `Bearer ${token}` } });
  return {
    activeAtBoundary: {
      expectedStatus: 200,
      kind: "active-at-boundary",
      prerequisite: "Store activationToken and set the authentication clock exactly to its notBefore timestamp.",
      request: request(options.activationToken),
    },
    digestMismatch: {
      expectedStatus: 401,
      kind: "digest-mismatch",
      prerequisite: "Store the credential identifier with a valid digest that does not match digestMismatchToken.",
      request: request(options.digestMismatchToken),
    },
    expiredCredential: {
      expectedStatus: 401,
      kind: "expired-credential",
      prerequisite: "Store expiredToken and set the authentication clock exactly to or after its expiresAt timestamp.",
      request: request(options.expiredToken),
    },
    insufficientScope: {
      expectedStatus: 403,
      kind: "insufficient-scope",
      prerequisite: "Store insufficientScopeToken without at least one scope required by the protected route.",
      request: request(options.insufficientScopeToken),
    },
    malformedToken: {
      expectedStatus: 401,
      kind: "malformed-token",
      prerequisite: "No credential state is required.",
      request: request("not-a-machine-token"),
    },
    missingToken: {
      expectedStatus: 401,
      kind: "missing-token",
      prerequisite: "No credential state is required.",
      request: request(),
    },
    notYetActive: {
      expectedStatus: 401,
      kind: "not-yet-active",
      prerequisite: "Store activationToken and set the authentication clock one millisecond before its notBefore.",
      request: request(options.activationToken),
    },
    oversizedToken: {
      expectedStatus: 401,
      kind: "oversized-token",
      prerequisite: "Assert that the consumer resolver and security events never receive the overlong identifier.",
      request: request(`sma_${"a".repeat(81)}_${"A".repeat(43)}`),
    },
    revokedCredential: {
      expectedStatus: 401,
      kind: "revoked-credential",
      prerequisite: "Store revokedToken with revokedAt equal to or earlier than the authentication clock.",
      request: request(options.revokedToken),
    },
    unknownCredential: {
      expectedStatus: 401,
      kind: "unknown-credential",
      prerequisite: "Return null from the consumer resolver for this validated identifier.",
      request: request(options.unknownCredentialToken),
    },
    validCredential: {
      expectedStatus: 200,
      kind: "valid-credential",
      prerequisite: "Store validToken as an active credential with every scope required by the route.",
      request: request(options.validToken),
    },
  };
}

/** Proves that an authentication failure is non-cacheable and does not echo supplied secrets. */
export async function assertMachineAuthFailureIsSafe(
  response: Response,
  sensitiveValues: readonly string[],
): Promise<void> {
  if (response.status !== 401 && response.status !== 403) {
    throw new Error("auth_test_machine_failure_status_invalid");
  }
  if (response.headers.get("Cache-Control") !== "no-store") {
    throw new Error("auth_test_machine_failure_cache_invalid");
  }
  const headerLines: string[] = [];
  response.headers.forEach((value, key) => {
    headerLines.push(`${key}:${value}`);
  });
  const evidence = `${headerLines.join("\n")}\n${await response.clone().text()}`;
  if (sensitiveValues.some((value) => value.length > 0 && evidence.includes(value))) {
    throw new Error("auth_test_machine_failure_secret_leaked");
  }
}

/** Distinct deterministic namespaces for proving that two consumers do not share auth state. */
export function createConsumerIsolationFixtures(
  seed = "fixture",
): readonly [ConsumerIsolationFixture, ConsumerIsolationFixture] {
  const normalized = seed.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,19}$/u.test(normalized)) throw new Error("auth_test_consumer_seed_invalid");
  return [
    { cookiePrefix: `${normalized}-a`, tablePrefix: `${normalized.replaceAll("-", "_")}_a` },
    { cookiePrefix: `${normalized}-b`, tablePrefix: `${normalized.replaceAll("-", "_")}_b` },
  ];
}

/**
 * A manual clock. `now()` returns epoch milliseconds, the shape every Auth package accepts: pass `clock.now()` to a
 * per-call `now` option, and `clock.now` itself to a middleware `now` option.
 */
export interface AuthTestClock {
  advance(milliseconds: number): void;
  now(): number;
}

export function createAuthTestClock(initial: Date | number = 0): AuthTestClock {
  let timestamp = initial instanceof Date ? initial.getTime() : initial;
  if (!Number.isSafeInteger(timestamp)) throw new Error("auth_test_clock_invalid");
  return {
    advance(milliseconds) {
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) throw new Error("auth_test_clock_advance_invalid");
      timestamp += milliseconds;
      if (!Number.isSafeInteger(timestamp)) throw new Error("auth_test_clock_invalid");
    },
    now: () => timestamp,
  };
}

function base64UrlEncode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export interface WebAuthnClientDataFixture {
  challenge: string;
  clientDataJSON: string;
  crossOrigin: boolean;
  origin: string;
  type: "webauthn.create" | "webauthn.get";
}

export interface WebAuthnBoundaryFixtures {
  crossOrigin: WebAuthnClientDataFixture;
  validAuthentication: WebAuthnClientDataFixture;
  validRegistration: WebAuthnClientDataFixture;
  wrongChallenge: WebAuthnClientDataFixture;
  wrongOrigin: WebAuthnClientDataFixture;
}

function webAuthnClientData(
  type: WebAuthnClientDataFixture["type"],
  challenge: string,
  origin: string,
  crossOrigin = false,
): WebAuthnClientDataFixture {
  return {
    challenge,
    clientDataJSON: base64UrlEncode(JSON.stringify({ challenge, crossOrigin, origin, type })),
    crossOrigin,
    origin,
    type,
  };
}

/** Browser-boundary clientDataJSON vectors; these are not fake cryptographic assertions. */
export function createWebAuthnBoundaryFixtures(
  origin: string,
  challenge = "fixture-challenge",
): WebAuthnBoundaryFixtures {
  const resolved = URL.canParse(origin) ? new URL(origin) : null;
  // Browsers accept WebAuthn over plain HTTP only on the local hosts the other Auth packages also accept.
  const local = resolved !== null && ["localhost", "127.0.0.1", "[::1]"].includes(resolved.hostname);
  if (resolved?.origin !== origin || (resolved.protocol !== "https:" && !(local && resolved.protocol === "http:"))) {
    throw new Error("auth_test_webauthn_origin_invalid");
  }
  return {
    crossOrigin: webAuthnClientData("webauthn.get", challenge, origin, true),
    validAuthentication: webAuthnClientData("webauthn.get", challenge, origin),
    validRegistration: webAuthnClientData("webauthn.create", challenge, origin),
    wrongChallenge: webAuthnClientData("webauthn.get", "wrong-challenge", origin),
    wrongOrigin: webAuthnClientData("webauthn.get", challenge, "https://wrong-origin.invalid"),
  };
}
