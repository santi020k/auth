/** Runtime-neutral helpers shared by the browser and native clients. Keep this module free of Better Auth and DOM imports. */

export interface AuthClientOptions {
  basePath?: `/${string}`;
  baseURL: string;
}

export interface AuthClientFailure {
  code: string;
  /** Developer-only details. Do not render this object as product copy. */
  diagnostic: AuthClientErrorDiagnostic | null;
  message: string;
  status: number | null;
}

export interface AuthClientErrorDiagnostic {
  code: string | null;
  message: string;
  name: string | null;
}

export type AuthClientResult<T> =
  { data: T; error: null; ok: true } | { data: null; error: AuthClientFailure; ok: false };

/** An ID token the provider's own SDK issued to this application, such as Google One Tap or Sign in with Apple. */
export interface AuthProviderIdToken {
  accessToken?: string;
  /** The nonce the application passed to the SDK. Use a new random value for each sign-in. */
  nonce?: string;
  token: string;
}

const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,63}$/u;

export function normalizeSocialProvider(provider: string): string {
  const normalizedProvider = provider.trim();
  if (!PROVIDER_ID_PATTERN.test(normalizedProvider)) throw new Error("auth_social_provider_invalid");
  return normalizedProvider;
}

/** Return successful data or throw the displayable message for a shared UI error handler. */
export function unwrapAuthResult<T>(result: AuthClientResult<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

export interface AuthClientSessionIdentity {
  authenticatedAt: string;
  email: string;
  expiresAt: string;
  sessionId: string;
  userId: string;
}

/** The base path rule `@santi020k/auth-cloudflare` enforces, so a client cannot target a path the server rejects. */
const BASE_PATH_PATTERN = /^\/[A-Za-z0-9/_-]*[A-Za-z0-9_-]$/u;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function normalizeBasePath(value: string | undefined): `/${string}` {
  const path = value ?? "/api/auth";
  if (!BASE_PATH_PATTERN.test(path) || path.includes("//")) throw new Error("auth_client_base_path_invalid");
  return path as `/${string}`;
}

/** HTTPS, or HTTP on `localhost`, `127.0.0.1` or `[::1]`; no credentials, path, query or fragment. */
function isAllowedOrigin(url: URL): boolean {
  const transport = url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname));
  return transport && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
}

export function normalizeBaseURL(value: string): string {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !isAllowedOrigin(url)) throw new Error("auth_client_base_url_invalid");
  return url.origin;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizedErrorCode(value: string): string {
  const sanitized = value
    .slice(0, 256)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "_");
  const start = sanitized.startsWith("_") ? 1 : 0;
  const end = sanitized.endsWith("_") ? sanitized.length - 1 : sanitized.length;
  const code = sanitized.slice(start, Math.max(start, end));
  return code || "auth_request_failed";
}

const DEFAULT_FAILURE_MESSAGE = "Authentication request failed";
const RECENT_AUTHENTICATION_MESSAGE = "For your security, sign in again before making this change.";
const DEFAULT_CLIENT_FAILURE_MESSAGE =
  "We couldn't complete the authentication request. Check your connection and try again.";

function nestedError(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return value.error ?? value;
}

function recordErrorCode(value: Record<string, unknown>): string {
  if (typeof value.code === "string") return value.code;
  if (typeof value.statusText === "string") return value.statusText;
  return "auth_request_failed";
}

function errorString(value: unknown, key: "code" | "message" | "name"): string | null {
  if (!isRecord(value)) return null;
  const text = value[key];
  return typeof text === "string" && text.trim() ? text : null;
}

function errorCause(value: unknown): unknown {
  return isRecord(value) ? value.cause : undefined;
}

function diagnosticFor(source: unknown): AuthClientErrorDiagnostic | null {
  const cause = errorCause(source);
  const message = errorString(cause, "message") ?? errorString(source, "message");
  const code = errorString(source, "code") ?? errorString(cause, "code");
  const name = errorString(cause, "name") ?? errorString(source, "name");
  return message || code || name ? { code, message: message ?? DEFAULT_FAILURE_MESSAGE, name } : null;
}

function matchesDiagnostic(
  diagnostic: AuthClientErrorDiagnostic | null,
  names: readonly string[],
  codes: readonly string[],
): boolean {
  return names.includes(diagnostic?.name ?? "") || codes.includes(diagnostic?.code ?? "");
}

function unknownBrowserFailure(
  source: unknown,
  diagnostic: AuthClientErrorDiagnostic | null,
): AuthClientFailure | null {
  // The passkey plugin flattens some browser failures and drops their name and cause.
  // Without that evidence, offer recovery guidance without claiming the user cancelled.
  if (
    matchesDiagnostic(
      diagnostic,
      [],
      ["ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", "ERROR_AUTO_REGISTER_USER_VERIFICATION_FAILURE", "UNKNOWN_ERROR"],
    )
  ) {
    const isPasskeyFailure = diagnostic?.code !== "UNKNOWN_ERROR";
    return {
      code: isPasskeyFailure ? "passkey_request_failed" : "auth_request_failed",
      diagnostic,
      message: isPasskeyFailure
        ? "We couldn't complete the passkey request. Try again or use another sign-in method."
        : "We couldn't complete the authentication request. Try again or use another sign-in method.",
      status: null,
    };
  }
  if (source instanceof Error) {
    return {
      code: "auth_request_failed",
      diagnostic,
      message: DEFAULT_CLIENT_FAILURE_MESSAGE,
      status: null,
    };
  }
  return null;
}

function browserFailure(source: unknown, diagnostic: AuthClientErrorDiagnostic | null): AuthClientFailure | null {
  if (matchesDiagnostic(diagnostic, ["AbortError"], ["ERROR_CEREMONY_ABORTED"])) {
    return {
      code: "request_cancelled",
      diagnostic,
      message: "The authentication request was cancelled. Please try again.",
      status: null,
    };
  }
  if (matchesDiagnostic(diagnostic, ["NotAllowedError"], [])) {
    return {
      code: "passkey_cancelled_or_timed_out",
      diagnostic,
      message:
        "The passkey prompt was cancelled or timed out. Try again and approve the prompt, or use another sign-in method.",
      status: null,
    };
  }
  if (matchesDiagnostic(diagnostic, ["SecurityError"], ["ERROR_INVALID_DOMAIN", "ERROR_INVALID_RP_ID"])) {
    return {
      code: "passkey_site_mismatch",
      diagnostic,
      message:
        "Passkeys aren't available for this site's current address. Use another sign-in method and contact support.",
      status: null,
    };
  }
  if (
    matchesDiagnostic(
      diagnostic,
      ["ConstraintError", "NotSupportedError"],
      [
        "ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT",
        "ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT",
        "ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG",
      ],
    )
  ) {
    return {
      code: "passkey_not_supported",
      diagnostic,
      message:
        "This device can't use the passkey settings required by this site. Try another device or sign-in method.",
      status: null,
    };
  }
  if (matchesDiagnostic(diagnostic, ["UnknownError"], ["ERROR_AUTHENTICATOR_GENERAL_ERROR"])) {
    return {
      code: "passkey_authenticator_failed",
      diagnostic,
      message: "Your device couldn't complete the passkey request. Try again or use another sign-in method.",
      status: null,
    };
  }
  if (matchesDiagnostic(diagnostic, [], ["ERROR_INVALID_USER_ID_LENGTH", "ERROR_MALFORMED_PUBKEYCREDPARAMS"])) {
    return {
      code: "passkey_configuration_error",
      diagnostic,
      message: "Passkeys aren't available right now. Use another sign-in method and contact support.",
      status: null,
    };
  }
  return unknownBrowserFailure(source, diagnostic);
}

/** Converts thrown values and Better Fetch error payloads into one UI-safe error contract. */
export function normalizeAuthClientError(value: unknown): AuthClientFailure {
  const source = nestedError(value);
  const diagnostic = diagnosticFor(source);
  const clientFailure = browserFailure(source, diagnostic);
  if (clientFailure) return clientFailure;
  if (isRecord(source)) {
    const status = typeof source.status === "number" && Number.isFinite(source.status) ? source.status : null;
    const code = normalizedErrorCode(recordErrorCode(source));
    // Adding a passkey or unlinking a provider needs a recent sign-in; say what to do instead of the server's text.
    if (code === "session_not_fresh") {
      return { code: "recent_authentication_required", diagnostic, message: RECENT_AUTHENTICATION_MESSAGE, status };
    }
    const message =
      typeof source.message === "string" && source.message.trim() ? source.message : DEFAULT_FAILURE_MESSAGE;
    return { code, diagnostic, message, status };
  }
  return { code: "auth_request_failed", diagnostic: null, message: DEFAULT_FAILURE_MESSAGE, status: null };
}

export function requiredString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value ? value : null;
}

export function nullableString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

export function isoDate(value: unknown): string | null {
  let date: Date;
  if (value instanceof Date) date = value;
  else if (typeof value === "number" || typeof value === "string") date = new Date(value);
  else return null;
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function parseSessionIdentity(value: unknown): AuthClientSessionIdentity | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !isRecord(value.session) || !isRecord(value.user)) return undefined;
  const email = requiredString(value.user, "email");
  const sessionId = requiredString(value.session, "id");
  const userId = requiredString(value.user, "id");
  const authenticatedAt = isoDate(value.session.createdAt);
  const expiresAt = isoDate(value.session.expiresAt);
  if (!email || !sessionId || !userId || !authenticatedAt || !expiresAt) return undefined;
  return { authenticatedAt, email, expiresAt, sessionId, userId };
}
