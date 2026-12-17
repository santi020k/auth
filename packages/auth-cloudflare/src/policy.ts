import { resolveAuthTableNames } from "./tables.js";
import type {
  AuthEmailOtpRateLimit,
  AuthPolicy,
  AuthSecretOptions,
  AuthTurnstileOptions,
  AuthVersionedSecret,
  BaseAuthPolicyOptions,
  MultiUserAuthPolicyOptions,
  OwnerAuthPolicy,
  OwnerAuthPolicyOptions,
} from "./types.js";

const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function normalizeBasePath(value: `/${string}` | undefined): string {
  const basePath = value ?? "/api/auth";
  if (!/^\/[A-Za-z0-9/_-]*[A-Za-z0-9_-]$/u.test(basePath) || basePath.includes("//")) {
    throw new Error("auth_base_path_invalid");
  }
  return basePath;
}

function normalizeCookiePrefix(value: string): string {
  const cookiePrefix = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,39}$/u.test(cookiePrefix)) {
    throw new Error("auth_cookie_prefix_invalid");
  }
  return cookiePrefix;
}

export function normalizeAuthEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) throw new Error("auth_email_invalid");
  return email;
}

export function positiveInteger(value: number | undefined, fallback: number, code: string): number {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result <= 0) throw new Error(code);
  return result;
}

export function resolveRateLimit(
  value: AuthEmailOtpRateLimit | undefined,
  fallback: AuthEmailOtpRateLimit,
  code: string,
): AuthEmailOtpRateLimit {
  return {
    max: positiveInteger(value?.max, fallback.max, code),
    window: positiveInteger(value?.window, fallback.window, code),
  };
}

function validateSecret(value: string | undefined): void {
  if (value === undefined || value.trim().length < 32) throw new Error("auth_secret_invalid");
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
    throw new Error("auth_secret_options_conflict");
  }
  if (options.secrets === undefined) {
    validateSecret(options.secret);
    return;
  }
  if (options.secrets.length === 0) throw new Error("auth_secrets_invalid");
  const versions = new Set<number>();
  for (const secret of options.secrets) {
    if (!Number.isSafeInteger(secret.version) || secret.version < 0 || versions.has(secret.version)) {
      throw new Error("auth_secrets_invalid");
    }
    validateSecret(secret.value);
    versions.add(secret.version);
  }
  if (options.legacySecret !== undefined) validateSecret(options.legacySecret);
}

export function requireDate(value: Date | number | string, code: string): string {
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

export function resolveTurnstileOptions(options: AuthTurnstileOptions, policy: AuthPolicy, defaultEndpoints: string[]) {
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

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** HTTPS, or HTTP on a local host; no credentials, path, query or fragment. */
function isAllowedOrigin(url: URL): boolean {
  const transport = url.protocol === "https:" || (LOCAL_HOSTS.has(url.hostname) && url.protocol === "http:");
  return transport && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
}

function resolveOrigin(value: unknown): URL {
  const url = typeof value === "string" && URL.canParse(value) ? new URL(value) : null;
  if (!url || !isAllowedOrigin(url)) throw new Error("auth_origin_invalid");
  return url;
}

function resolveConfiguredOrigins(options: { baseURL: string; browserOrigin?: string }): {
  baseURL: URL;
  browserOrigin: URL;
} {
  const baseURL = resolveOrigin(options.baseURL);
  return { baseURL, browserOrigin: resolveOrigin(options.browserOrigin ?? options.baseURL) };
}

export function resolveAuthPolicy(options: BaseAuthPolicyOptions): AuthPolicy {
  if (!options.appName.trim()) throw new Error("auth_app_name_invalid");
  // Native clients cannot produce a browser Turnstile token for the email-code endpoint.
  if (options.nativeClients === true && options.turnstile) throw new Error("auth_turnstile_native_clients_unsupported");
  validateSecrets(options);
  const { baseURL, browserOrigin } = resolveConfiguredOrigins(options);

  return {
    basePath: normalizeBasePath(options.basePath),
    baseURL: baseURL.origin,
    cookiePrefix: normalizeCookiePrefix(options.cookiePrefix),
    emailOtpRateLimit: resolveRateLimit(
      options.emailOtpRateLimit,
      { max: 3, window: 10 * 60 },
      "auth_email_otp_rate_limit_invalid",
    ),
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

export function resolveAuthSecrets(options: AuthSecretOptions): { currentSecret: string; retainedSecrets: string[] } {
  if (options.secret !== undefined) return { currentSecret: options.secret, retainedSecrets: [] };
  const [current, ...previous] = options.secrets;
  if (!current) throw new Error("auth_secret_invalid");
  const retainedSecrets = previous.map(({ value }) => value);
  if (options.legacySecret) retainedSecrets.push(options.legacySecret);
  return { currentSecret: current.value, retainedSecrets };
}
