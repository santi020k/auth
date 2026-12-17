import type { GenericOAuthConfig } from "better-auth/plugins";

export const MAGIC_LINK_SEND_PATH = "/sign-in/magic-link";
export const MAGIC_LINK_VERIFY_PATH = "/magic-link/verify";
export const SOCIAL_SIGN_IN_PATH = "/sign-in/social";
export const PROVIDER_CALLBACK_PREFIX = "/callback/";

const DEFAULT_MAGIC_LINK_LIFETIME_SECONDS = 10 * 60;
const MAX_MAGIC_LINK_LIFETIME_SECONDS = 60 * 60;
/** Must stay in step with the provider check in `@santi020k/auth-client`. */
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,63}$/u;
const MAGIC_LINK_TOKEN_PATTERN = /^[A-Za-z]{32}$/u;
/** Routes other than sign-in and linking that may need an OIDC provider's endpoints, for example to refresh a token. */
const PROVIDER_TOKEN_PATHS = new Set(["/account-info", "/get-access-token", "/refresh-token"]);
const PROVIDER_START_PATHS = new Set([SOCIAL_SIGN_IN_PATH, "/link-social"]);

export interface AuthMagicLinkEmail {
  email: string;
  expiresInMinutes: number;
  /** Link to the application's confirmation page. The single-use token is in the fragment. Never log it. */
  url: string;
}

export interface AuthMagicLinkOptions {
  /**
   * Path on the browser origin that the email link opens, such as `/sign-in/link`. The page must ask the
   * user to continue before it calls `signInWithMagicLink`, so a mail scanner that opens the link
   * cannot use it up.
   */
  confirmationPath: `/${string}`;
  /** Link lifetime in seconds, up to one hour. Default: 600. */
  expiresIn?: number;
  sendMagicLink(email: AuthMagicLinkEmail): Promise<void>;
}

/** An OpenID Connect identity provider, discovered from its issuer. */
export interface AuthOidcProvider {
  clientId: string;
  /** Omit only for a client the provider registered as public. PKCE is always used. */
  clientSecret?: string;
  /** Stable identifier stored with linked accounts and used in the callback URL: `<basePath>/callback/<id>`. */
  id: string;
  /** Exact HTTPS issuer URL, without `/.well-known/openid-configuration`. */
  issuer: string;
  /** Default: `openid`, `email`, and `profile`. */
  scopes?: readonly string[];
  /**
   * Accept the provider's email claim without `email_verified: true`. Enable it only for a directory whose
   * administrators control every address, such as a single-tenant workforce directory. Default: false.
   */
  trustEmail?: boolean;
}

export interface ResolvedMagicLink {
  confirmationURL: URL;
  expiresIn: number;
  send(email: AuthMagicLinkEmail): Promise<void>;
}

export function resolveMagicLink(options: AuthMagicLinkOptions, browserOrigin: string): ResolvedMagicLink {
  const path: string = options.confirmationPath;
  const confirmationURL = URL.canParse(path, browserOrigin) ? new URL(path, browserOrigin) : null;
  if (!path.startsWith("/") || confirmationURL?.origin !== browserOrigin || path.includes("#")) {
    throw new Error("auth_magic_link_confirmation_path_invalid");
  }
  const expiresIn = options.expiresIn ?? DEFAULT_MAGIC_LINK_LIFETIME_SECONDS;
  if (!Number.isSafeInteger(expiresIn) || expiresIn < 60 || expiresIn > MAX_MAGIC_LINK_LIFETIME_SECONDS) {
    throw new Error("auth_magic_link_lifetime_invalid");
  }
  return { confirmationURL, expiresIn, send: (email) => options.sendMagicLink(email) };
}

/** The fragment stays in the browser, so the token does not reach server logs or the `Referer` header. */
export function magicLinkEmail(magicLink: ResolvedMagicLink, email: string, token: string): AuthMagicLinkEmail {
  const url = new URL(magicLink.confirmationURL);
  url.hash = new URLSearchParams({ token }).toString();
  return { email, expiresInMinutes: Math.floor(magicLink.expiresIn / 60), url: url.href };
}

function resolveIssuer(value: string): URL {
  const issuer = URL.canParse(value) ? new URL(value) : null;
  if (issuer?.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash) {
    throw new Error("auth_oidc_issuer_invalid");
  }
  return issuer;
}

export function resolveOidcProviders(
  providers: readonly AuthOidcProvider[] = [],
  socialProviderIds: readonly string[] = [],
): GenericOAuthConfig[] {
  const ids = new Set(socialProviderIds);
  return providers.map((provider) => {
    if (!PROVIDER_ID_PATTERN.test(provider.id) || ids.has(provider.id))
      throw new Error("auth_oidc_provider_id_invalid");
    ids.add(provider.id);
    if (!provider.clientId.trim()) throw new Error("auth_oidc_client_id_invalid");
    const clientSecret = provider.clientSecret?.trim();
    // A missing environment variable must not silently turn a confidential client into a public one.
    if (clientSecret === "") throw new Error("auth_oidc_client_secret_invalid");
    const issuer = resolveIssuer(provider.issuer);
    return {
      clientId: provider.clientId,
      ...(clientSecret ? { clientSecret } : { tokenEndpointAuth: { method: "none" as const } }),
      discoveryUrl: `${issuer.href.replace(/\/$/u, "")}/.well-known/openid-configuration`,
      pkce: true,
      providerId: provider.id,
      requireIdTokenVerification: true,
      scopes: [...new Set(["openid", ...(provider.scopes ?? ["email", "profile"])])],
      ...(provider.trustEmail === true ? { mapProfileToUser: () => ({ emailVerified: true }) } : {}),
    };
  });
}

async function jsonRecord(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request
    .clone()
    .json()
    .catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

/** Whether the request needs an OIDC provider, so every other route stays independent of its availability. */
export async function usesOidcProvider(request: Request, path: string, ids: ReadonlySet<string>): Promise<boolean> {
  if (ids.size === 0) return false;
  if (PROVIDER_TOKEN_PATHS.has(path)) return true;
  if (path.startsWith(PROVIDER_CALLBACK_PREFIX)) return ids.has(path.slice(PROVIDER_CALLBACK_PREFIX.length));
  if (!PROVIDER_START_PATHS.has(path)) return false;
  const { provider } = await jsonRecord(request);
  return typeof provider === "string" && ids.has(provider);
}

/**
 * Providers such as Apple return with a cross-origin form post. Better Auth only turns that post into a
 * redirect to the same callback as a GET, which is where the state cookie is checked. Remove the ambient credentials so
 * the post itself can never act on a session.
 */
export function providerFormPost(request: Request, path: string, providerIds: ReadonlySet<string>): Request | null {
  const contentType = request.headers.get("Content-Type")?.toLowerCase() ?? "";
  if (
    request.method.toUpperCase() !== "POST" ||
    !path.startsWith(PROVIDER_CALLBACK_PREFIX) ||
    !providerIds.has(path.slice(PROVIDER_CALLBACK_PREFIX.length)) ||
    !contentType.startsWith("application/x-www-form-urlencoded")
  ) {
    return null;
  }
  const headers = new Headers(request.headers);
  for (const name of ["Authorization", "Cookie", "Origin", "Referer"]) headers.delete(name);
  return new Request(request, { headers });
}

/** Native apps get tokens from the platform SDK. A redirect flow would finish in a browser without their session. */
export async function hasIdToken(request: Request): Promise<boolean> {
  const { idToken } = await jsonRecord(request);
  return typeof idToken === "object" && idToken !== null;
}

/** Only the address reaches Better Auth: callers cannot choose a redirect, a display name, or template metadata. */
export function magicLinkSendRequest(request: Request, email: string): Request {
  const headers = new Headers(request.headers);
  headers.delete("Content-Length");
  return new Request(request.url, { body: JSON.stringify({ email }), headers, method: "POST" });
}

/** Better Auth verifies links with a GET. The public route is a same-origin POST, so opening a URL never signs in. */
export async function magicLinkVerifyRequest(request: Request): Promise<Request | null> {
  const { token } = await jsonRecord(request);
  if (typeof token !== "string" || !MAGIC_LINK_TOKEN_PATTERN.test(token)) return null;
  const url = new URL(request.url);
  url.search = new URLSearchParams({ token }).toString();
  const headers = new Headers(request.headers);
  headers.delete("Content-Length");
  headers.delete("Content-Type");
  return new Request(url, { headers });
}
