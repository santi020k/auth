import type { D1Database } from "@cloudflare/workers-types";

import { type createNativeSessionTransport } from "./native-session.js";
import { normalizeAuthEmail } from "./policy.js";
import { enforcePreAuthRateLimit } from "./rate-limit.js";
import { errorResponse, genericEmailResponse, invalidSignInCodeResponse } from "./responses.js";
import { type AuthSecurityEvent, type AuthSecurityEventListener, emitSecurityEvent } from "./security-events.js";
import { MAGIC_LINK_SEND_PATH, SOCIAL_SIGN_IN_PATH } from "./sign-in-methods.js";
import type { AuthPolicy } from "./types.js";

/** Authentication requests are small JSON or form bodies; anything larger is refused before it is read in full. */
const MAX_AUTH_BODY_BYTES = 64 * 1024;

export const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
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

export const EMAIL_OTP_SEND_PATH = "/email-otp/send-verification-otp";
export const EMAIL_OTP_SIGN_IN_PATH = "/sign-in/email-otp";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function requestEmail(request: Request): Promise<string | null> {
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

export async function requestField(request: Request, field: string): Promise<string | null> {
  const body: unknown = await request
    .clone()
    .json()
    .catch(() => null);
  const value = isRecord(body) ? body[field] : null;
  return typeof value === "string" ? value : null;
}

function corsHeaders(policy: AuthPolicy): Headers {
  return new Headers({
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Origin": policy.origin,
    Vary: "Origin",
  });
}

export function withCors(policy: AuthPolicy, request: Request, response: Response): Response {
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
export async function sessionRequest(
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
export async function shapeSessionTransport(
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

/**
 * Reads at most `MAX_AUTH_BODY_BYTES` and returns a copy whose body is already in memory, so every later read and
 * clone is bounded. Returns null when the body is larger, whatever `Content-Length` claims.
 */
export async function boundedRequest(request: Request): Promise<Request | null> {
  if (request.body === null) return request;
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > MAX_AUTH_BODY_BYTES) {
    await request.body.cancel().catch(() => undefined);
    return null;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_AUTH_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Request(request.url, { body, headers: request.headers, method: request.method });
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

export async function enforceAuthRequest(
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

export function isPostTo(policy: AuthPolicy, request: Request, path: string): boolean {
  return request.method.toUpperCase() === "POST" && new URL(request.url).pathname === policy.basePath + path;
}

/** Copies the body so the request stays readable after the response has been returned. */
export async function bufferedRequest(request: Request): Promise<Request> {
  return new Request(request.url, {
    body: await request.arrayBuffer(),
    headers: request.headers,
    method: request.method,
  });
}
