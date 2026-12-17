import {
  type MachineAuthEventListener,
  type MachineCredentialRecord,
  machineHasScopes,
  type MachinePrincipal,
  resolveMachineBearer,
} from "@santi020k/auth-machine";
import type { Context, Env, Handler, MiddlewareHandler } from "hono";

const DEFAULT_CORS_HEADERS = ["Content-Type"] as const;
const DEFAULT_CORS_METHODS = ["DELETE", "GET", "OPTIONS", "PATCH", "POST"] as const;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Every response this package writes uses the same body as `@santi020k/auth-cloudflare` and is never cached. */
function errorResponse(code: string, status: 401 | 403): Response {
  return Response.json({ code, message: code }, { headers: { "Cache-Control": "no-store" }, status });
}

export interface AuthSessionIdentity {
  email: string;
  userId: string;
}

export interface RecentAuthSessionIdentity extends AuthSessionIdentity {
  authenticatedAt: string;
}

export interface HonoAuthInstance<TIdentity extends AuthSessionIdentity = AuthSessionIdentity> {
  handler(request: Request): Promise<Response>;
  resolveSession(headers: Headers): Promise<TIdentity | null>;
}

export type HonoAuthFactory<E extends Env, TIdentity extends AuthSessionIdentity = AuthSessionIdentity> = (
  context: Context<E>,
) => HonoAuthInstance<TIdentity> | Promise<HonoAuthInstance<TIdentity>>;

export function createHonoAuthHandler<E extends Env, TIdentity extends AuthSessionIdentity = AuthSessionIdentity>(
  createAuth: HonoAuthFactory<E, TIdentity>,
): Handler<E> {
  return async (context) => (await createAuth(context)).handler(context.req.raw);
}

export async function resolveHonoAuthSession<
  E extends Env,
  TIdentity extends AuthSessionIdentity = AuthSessionIdentity,
>(context: Context<E>, createAuth: HonoAuthFactory<E, TIdentity>): Promise<TIdentity | null> {
  return (await createAuth(context)).resolveSession(context.req.raw.headers);
}

/**
 * Origins allowed to make state-changing requests with the session cookie. Session cookies are `SameSite=Lax`, which a
 * sibling subdomain still counts as same-site, so list every origin your own pages use. A `DELETE`, `PATCH`, `POST`, or
 * `PUT` that carries any other `Origin` is refused with 403 before the session is read. Requests without an `Origin`
 * header, such as native and server clients, pass to the session check.
 */
export interface HonoAuthOriginOptions {
  allowedOrigins?: readonly string[];
}

function isCredentialedCorsOrigin(url: URL): boolean {
  const secure = url.protocol === "https:" || (LOCAL_HOSTS.has(url.hostname) && url.protocol === "http:");
  return secure && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
}

function normalizeCorsOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("auth_hono_cors_origin_invalid");
  }
  if (value === "*") throw new Error("auth_hono_cors_origin_invalid");
  if (!isCredentialedCorsOrigin(url)) throw new Error("auth_hono_cors_origin_invalid");
  return url.origin;
}

const STATE_CHANGING_METHODS = new Set(["DELETE", "PATCH", "POST", "PUT"]);

function requestOriginGuard(allowedOrigins: readonly string[] | undefined): (request: Request) => Response | null {
  if (allowedOrigins === undefined) return () => null;
  if (allowedOrigins.length === 0) throw new Error("auth_hono_request_origins_required");
  const permitted = new Set(allowedOrigins.map(normalizeCorsOrigin));
  return (request) => {
    const origin = request.headers.get("Origin");
    if (origin === null || !STATE_CHANGING_METHODS.has(request.method.toUpperCase())) return null;
    return permitted.has(origin) ? null : errorResponse("request_origin_not_allowed", 403);
  };
}

export interface RequireHonoAuthOptions<
  E extends Env,
  TIdentity extends AuthSessionIdentity = AuthSessionIdentity,
> extends HonoAuthOriginOptions {
  createAuth: HonoAuthFactory<E, TIdentity>;
  onAuthenticated?(context: Context<E>, identity: TIdentity): void | Promise<void>;
  onUnauthorized?(context: Context<E>): Response | Promise<Response>;
}

export function createRequireHonoAuth<E extends Env, TIdentity extends AuthSessionIdentity = AuthSessionIdentity>(
  options: RequireHonoAuthOptions<E, TIdentity>,
): MiddlewareHandler<E> {
  const rejectOrigin = requestOriginGuard(options.allowedOrigins);
  return async (context, next) => {
    const rejected = rejectOrigin(context.req.raw);
    if (rejected) return rejected;
    const identity = await resolveHonoAuthSession(context, options.createAuth);
    if (!identity) {
      if (options.onUnauthorized) return options.onUnauthorized(context);
      return errorResponse("authentication_required", 401);
    }
    await options.onAuthenticated?.(context, identity);
    await next();
  };
}

type JsonPrimitive = boolean | null | number | string;
/** A custom machine error body. `code` is required so clients can read every failure the same way. */
export interface HonoMachineAuthErrorBody extends Readonly<Record<string, JsonPrimitive | readonly JsonPrimitive[]>> {
  readonly code: string;
}

export type HonoMachineAuthenticationFailureReason = "machine_authentication_required";
export type HonoMachineAuthorizationFailureReason = "machine_scope_required";

export interface RequireHonoMachineAuthOptions<E extends Env> {
  insufficientScopeBody?: (
    reason: HonoMachineAuthorizationFailureReason,
    principal: MachinePrincipal,
  ) => HonoMachineAuthErrorBody;
  now?: () => number;
  onAuthenticated?(context: Context<E>, principal: MachinePrincipal): void | Promise<void>;
  onSecurityEvent?: MachineAuthEventListener;
  requiredScopes: readonly string[];
  resolveCredential(
    context: Context<E>,
    credentialId: string,
  ): MachineCredentialRecord | null | Promise<MachineCredentialRecord | null>;
  unauthorizedBody?: (reason: HonoMachineAuthenticationFailureReason) => HonoMachineAuthErrorBody;
}

const MACHINE_SCOPE_PATTERN = /^[a-z][a-z0-9_-]*(?::[a-z][a-z0-9_-]*)+$/u;
const MAXIMUM_MACHINE_SCOPES = 50;
const MAXIMUM_MACHINE_SCOPE_LENGTH = 120;

function machineAuthJsonResponse(body: HonoMachineAuthErrorBody, status: 401 | 403): Response {
  const code = status === 401 ? "machine_authentication_required" : "machine_scope_required";
  const fallback = { code, message: code };
  let payload: string;
  try {
    const encoded = JSON.stringify(body);
    payload = typeof encoded === "string" ? encoded : JSON.stringify(fallback);
  } catch {
    payload = JSON.stringify(fallback);
  }
  return new Response(payload, {
    headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=UTF-8" },
    status,
  });
}

function machineAuthenticationTime(now: (() => number) | undefined): number | undefined {
  if (!now) return undefined;
  try {
    return now();
  } catch {
    return Number.NaN;
  }
}

function unauthorizedMachineBody(
  mapper: RequireHonoMachineAuthOptions<Env>["unauthorizedBody"],
): HonoMachineAuthErrorBody {
  const fallback = { code: "machine_authentication_required", message: "machine_authentication_required" } as const;
  try {
    return mapper?.("machine_authentication_required") ?? fallback;
  } catch {
    return fallback;
  }
}

function insufficientMachineScopeBody(
  mapper: RequireHonoMachineAuthOptions<Env>["insufficientScopeBody"],
  principal: MachinePrincipal,
): HonoMachineAuthErrorBody {
  const fallback = { code: "machine_scope_required", message: "machine_scope_required" } as const;
  try {
    return mapper?.("machine_scope_required", principal) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Requires a separately resolved machine credential and never falls back to a browser session. */
export function createRequireHonoMachineAuth<E extends Env>(
  options: RequireHonoMachineAuthOptions<E>,
): MiddlewareHandler<E> {
  if (
    options.requiredScopes.length === 0 ||
    options.requiredScopes.length > MAXIMUM_MACHINE_SCOPES ||
    options.requiredScopes.some(
      (scope) => scope.length > MAXIMUM_MACHINE_SCOPE_LENGTH || !MACHINE_SCOPE_PATTERN.test(scope),
    ) ||
    new Set(options.requiredScopes).size !== options.requiredScopes.length
  ) {
    throw new Error("auth_hono_machine_scopes_invalid");
  }
  return async (context, next) => {
    const now = machineAuthenticationTime(options.now);
    const principal = await resolveMachineBearer(
      context.req.raw,
      (credentialId) => options.resolveCredential(context, credentialId),
      {
        ...(now === undefined ? {} : { now }),
        ...(options.onSecurityEvent ? { onSecurityEvent: options.onSecurityEvent } : {}),
      },
    );
    if (!principal) {
      return machineAuthJsonResponse(unauthorizedMachineBody(options.unauthorizedBody), 401);
    }
    if (!machineHasScopes(principal, options.requiredScopes)) {
      return machineAuthJsonResponse(insufficientMachineScopeBody(options.insufficientScopeBody, principal), 403);
    }
    await options.onAuthenticated?.(context, principal);
    await next();
  };
}

export interface RequireRecentHonoAuthOptions<
  E extends Env,
  TIdentity extends RecentAuthSessionIdentity = RecentAuthSessionIdentity,
> extends HonoAuthOriginOptions {
  createAuth: HonoAuthFactory<E, TIdentity>;
  maxAgeSeconds: number;
  now?: () => number;
  onAuthenticated?(context: Context<E>, identity: TIdentity): void | Promise<void>;
  onStepUpRequired?(context: Context<E>, identity: TIdentity): Response | Promise<Response>;
  onUnauthorized?(context: Context<E>): Response | Promise<Response>;
}

/** Checks session freshness without deciding which authentication method a consumer must use for step-up. */
export function isRecentHonoAuthentication(
  identity: Pick<RecentAuthSessionIdentity, "authenticatedAt">,
  maxAgeSeconds: number,
  now: number = Date.now(),
): boolean {
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds <= 0) {
    throw new Error("auth_hono_step_up_max_age_invalid");
  }
  if (!Number.isFinite(now)) throw new Error("auth_hono_step_up_now_invalid");
  const authenticatedAt = new Date(identity.authenticatedAt).getTime();
  return Number.isFinite(authenticatedAt) && authenticatedAt <= now && now - authenticatedAt <= maxAgeSeconds * 1000;
}

/** Requires both a valid session and consumer-defined recent authentication for sensitive routes. */
export function createRequireRecentHonoAuth<
  E extends Env,
  TIdentity extends RecentAuthSessionIdentity = RecentAuthSessionIdentity,
>(options: RequireRecentHonoAuthOptions<E, TIdentity>): MiddlewareHandler<E> {
  if (!Number.isSafeInteger(options.maxAgeSeconds) || options.maxAgeSeconds <= 0) {
    throw new Error("auth_hono_step_up_max_age_invalid");
  }
  const rejectOrigin = requestOriginGuard(options.allowedOrigins);
  return async (context, next) => {
    const rejected = rejectOrigin(context.req.raw);
    if (rejected) return rejected;
    const identity = await resolveHonoAuthSession(context, options.createAuth);
    if (!identity) {
      if (options.onUnauthorized) return options.onUnauthorized(context);
      return errorResponse("authentication_required", 401);
    }
    if (!isRecentHonoAuthentication(identity, options.maxAgeSeconds, options.now?.() ?? Date.now())) {
      if (options.onStepUpRequired) return options.onStepUpRequired(context, identity);
      return errorResponse("recent_authentication_required", 403);
    }
    await options.onAuthenticated?.(context, identity);
    await next();
  };
}

export function honoWaitUntil<E extends Env>(context: Context<E>): (task: Promise<void>) => void {
  return (task) => {
    context.executionCtx.waitUntil(task);
  };
}

export interface HonoAuthCorsOptions {
  allowHeaders?: readonly string[];
  allowMethods?: readonly string[];
  allowedOrigins: readonly string[];
  exposeHeaders?: readonly string[];
  maxAgeSeconds?: number;
}

function normalizeCorsTokens(values: readonly string[], code: string): string[] {
  const normalized = values.map((value) => value.trim()).filter(Boolean);
  if (
    normalized.length !== values.length ||
    normalized.some((value) => !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u.test(value))
  ) {
    throw new Error(code);
  }
  return normalized;
}

function appendVary(headers: Headers, value: string): void {
  const existing = headers.get("Vary");
  const values = new Set((existing ? existing.split(",") : []).map((item) => item.trim()).filter(Boolean));
  values.add(value);
  headers.set("Vary", [...values].join(", "));
}

interface ResolvedCorsOptions {
  allowHeaders: readonly string[];
  allowMethods: readonly string[];
  maxAge: number | undefined;
}

function preflightResponse(request: Request, headers: Headers, options: ResolvedCorsOptions): Response | null {
  const requestedMethod = request.headers.get("Access-Control-Request-Method")?.toUpperCase();
  if (request.method !== "OPTIONS" || !requestedMethod) return null;
  if (!options.allowMethods.includes(requestedMethod)) {
    return errorResponse("cors_method_not_allowed", 403);
  }
  const requestedHeaders = (request.headers.get("Access-Control-Request-Headers") ?? "")
    .split(",")
    .map((header) => header.trim())
    .filter(Boolean);
  const permittedHeaders = new Set(options.allowHeaders.map((header) => header.toLowerCase()));
  if (requestedHeaders.some((header) => !permittedHeaders.has(header.toLowerCase()))) {
    return errorResponse("cors_header_not_allowed", 403);
  }
  headers.set("Access-Control-Allow-Headers", options.allowHeaders.join(", "));
  headers.set("Access-Control-Allow-Methods", options.allowMethods.join(", "));
  if (options.maxAge !== undefined) headers.set("Access-Control-Max-Age", String(options.maxAge));
  appendVary(headers, "Access-Control-Request-Headers");
  appendVary(headers, "Access-Control-Request-Method");
  return new Response(null, { headers, status: 204 });
}

/**
 * Credentialed CORS for an explicit set of browser origins. Wildcards and
 * origin patterns are deliberately unsupported because they are unsafe with
 * cookie-backed authentication.
 */
export function createHonoAuthCors<E extends Env>(options: HonoAuthCorsOptions): MiddlewareHandler<E> {
  if (options.allowedOrigins.length === 0) throw new Error("auth_hono_cors_origins_required");
  const allowedOrigins = new Set(options.allowedOrigins.map(normalizeCorsOrigin));
  if (allowedOrigins.size !== options.allowedOrigins.length) throw new Error("auth_hono_cors_origin_duplicate");
  const allowHeaders = normalizeCorsTokens(
    options.allowHeaders ?? DEFAULT_CORS_HEADERS,
    "auth_hono_cors_header_invalid",
  );
  const allowMethods = normalizeCorsTokens(
    options.allowMethods ?? DEFAULT_CORS_METHODS,
    "auth_hono_cors_method_invalid",
  ).map((method) => method.toUpperCase());
  const exposeHeaders = normalizeCorsTokens(options.exposeHeaders ?? [], "auth_hono_cors_header_invalid");
  const maxAge = options.maxAgeSeconds;
  if (maxAge !== undefined && (!Number.isSafeInteger(maxAge) || maxAge < 0)) {
    throw new Error("auth_hono_cors_max_age_invalid");
  }

  return async (context, next) => {
    const origin = context.req.raw.headers.get("Origin");
    if (!origin) {
      await next();
      return;
    }
    if (!allowedOrigins.has(origin)) return errorResponse("request_origin_not_allowed", 403);

    const headers = new Headers();
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Access-Control-Allow-Origin", origin);
    appendVary(headers, "Origin");

    const preflight = preflightResponse(context.req.raw, headers, { allowHeaders, allowMethods, maxAge });
    if (preflight) return preflight;

    await next();
    // Set directly on the post-`next()` response headers instead of copying the pre-built
    // `headers` object wholesale: the downstream handler may have already set its own `Vary`
    // (or other) headers, and overwriting them would silently discard that signal.
    context.res.headers.set("Access-Control-Allow-Credentials", "true");
    context.res.headers.set("Access-Control-Allow-Origin", origin);
    appendVary(context.res.headers, "Origin");
    if (exposeHeaders.length > 0) context.res.headers.set("Access-Control-Expose-Headers", exposeHeaders.join(", "));
  };
}
