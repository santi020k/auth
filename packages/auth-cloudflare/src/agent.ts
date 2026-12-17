import {
  type ActiveAccessTokenPayload,
  getOAuthProviderApi,
  type OAuthOptions,
  oauthProvider,
  type Scope,
  verifyOAuthQueryParams,
} from "@better-auth/oauth-provider";
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { APIError, type AuthContext, type betterAuth, type GenericEndpointContext } from "better-auth";
import { isAPIError } from "better-auth/api";

import { type AuthAgentActionApprovals, createAgentActionApprovals } from "./agent-approvals.js";
import { type AuthAgentConnection, createAgentConnectionStore } from "./agent-connections.js";
import { type AgentEventReporter, createAgentEventHook } from "./agent-events.js";

/**
 * Preview: part of agent access, which can change in a minor release.
 *
 * @experimental
 */
export interface AuthAgentOptions {
  /** Enable per-action browser approval after applying its app-owned migration. */
  actionApprovals?: boolean;
  /** Same-origin path of the HTTP MCP resource. */
  resourcePath: `/${string}`;
  loginPage: `/${string}`;
  consentPage: `/${string}`;
  /** Application-defined permissions. The integration adds offline_access for renewal. */
  scopes: readonly string[];
  /** Defaults to false. When enabled, clients may register without a browser session. */
  allowPublicRegistration?: boolean;
}

/**
 * Preview: part of agent access, which can change in a minor release.
 *
 * @experimental
 */
export interface AuthAgentPrincipal {
  clientId: string;
  userId: string;
  scopes: readonly string[];
}

/**
 * Preview: part of agent access, which can change in a minor release.
 *
 * @experimental
 */
export interface AuthAgentConsent {
  clientName: string;
  /**
   * Where the authorization code goes, for display: a web callback's origin, or a native app's private-use callback
   * (such as `com.example.app:/oauth/callback`) without its query.
   */
  callback: string;
  /**
   * CSP source a consent page adds to `form-action` so the approval can redirect to the callback: the web origin, or
   * the native app's scheme (such as `com.example.app:`). Use `callback`, not this value, in the page text.
   */
  callbackSource: string;
  scopes: readonly string[];
  /**
   * True when the client registered itself without a signed-in user, which only `allowPublicRegistration` permits.
   * Anyone can pick such a client's name and callback, so a consent page should say the name is unverified and ask the
   * user to check the callback before approving.
   */
  selfRegistered: boolean;
}

/**
 * Preview: part of agent access, which can change in a minor release.
 *
 * @experimental
 */
export interface AuthAgentAccess {
  actionApprovals?: AuthAgentActionApprovals;
  authorizationMetadata(request: Request): Promise<Response>;
  /** Provision a public OAuth client from an application-authorized server operation. */
  registerClient(
    headers: Headers,
    client: { name: string; redirectURIs: string[]; native?: boolean },
  ): Promise<{ clientId: string }>;
  resourceMetadata(): Response;
  /** Verify a browser consent screen's signed query before displaying client details. */
  resolveConsent(query: string): Promise<AuthAgentConsent | null>;
  /** Validate an MCP request and enforce all required scopes, or return an HTTP challenge. */
  authorize(request: Request, requiredScopes: readonly string[]): Promise<AuthAgentPrincipal | Response>;
  /** Disconnect all agents belonging to an application-authorized user ID. */
  disconnect(userId: string): Promise<void>;
  /**
   * Disconnect one agent and leave the user's other agents connected. Pass an application-authorized user ID.
   * False means that client had no grant to remove. Authorizations still in progress must start again.
   */
  disconnectClient(userId: string, clientId: string): Promise<boolean>;
  /** List the agents an application-authorized user ID has approved, oldest first. */
  listConnections(userId: string): Promise<AuthAgentConnection[]>;
}

const AGENT_CLIENT_POST_PATHS: readonly string[] = ["/oauth2/register", "/oauth2/token", "/oauth2/revoke"];
const AGENT_BROWSER_PATHS: readonly string[] = ["/oauth2/authorize", "/oauth2/consent"];

const SCOPE = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,79}$/u;
const PATH = /^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?$/u;
const ACCESS_PREFIX = "saa_";
const CLIENT_AUTH_METHODS = ["none", "client_secret_basic", "client_secret_post"];

function oauthFailure(status: 400 | 403 | 404, error: string): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export function prepareAgentRequest(
  request: Request,
  basePath: string,
): { request: Request; allowMissingOrigin: boolean } | Response {
  const pathname = new URL(request.url).pathname;
  const prefix = `${basePath}/oauth2`;
  if (pathname !== prefix && !pathname.startsWith(prefix + "/")) return { request, allowMissingOrigin: false };

  const path = pathname.slice(basePath.length);
  const headers = new Headers(request.headers);
  if (AGENT_BROWSER_PATHS.includes(path)) {
    headers.delete("Authorization");
    return { request: new Request(request, { headers }), allowMissingOrigin: false };
  }
  if (!AGENT_CLIENT_POST_PATHS.includes(path) || request.method !== "POST" || headers.has("DPoP")) {
    return oauthFailure(404, "not_found");
  }
  headers.delete("Cookie");
  if (!/^Basic /iu.test(headers.get("Authorization") ?? "")) headers.delete("Authorization");
  return { request: new Request(request, { headers }), allowMissingOrigin: true };
}

function isSupportedRegistration(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object") return false;
  if ("jwks" in metadata || "jwks_uri" in metadata) return false;
  if ("dpop_bound_access_tokens" in metadata && metadata.dpop_bound_access_tokens !== false) return false;
  return (
    !("token_endpoint_auth_method" in metadata) ||
    (typeof metadata.token_endpoint_auth_method === "string" &&
      CLIENT_AUTH_METHODS.includes(metadata.token_endpoint_auth_method))
  );
}

/** Better Auth validated the callback at registration and signed it into the consent query. */
function describeCallback(callback: URL): Pick<AuthAgentConsent, "callback" | "callbackSource"> {
  if (callback.protocol === "https:" || callback.protocol === "http:") {
    return { callback: callback.origin, callbackSource: callback.origin };
  }
  // A private-use callback has no web origin (`URL.origin` is "null"), so show the scheme, host, and path that identify
  // the receiving app.
  const host = callback.host ? `//${callback.host}` : "";
  return { callback: callback.protocol + host + callback.pathname, callbackSource: callback.protocol };
}

function isAgentResource(request: Request, resource: string, origin: string): boolean {
  const url = new URL(request.url);
  const requestOrigin = request.headers.get("Origin");
  return url.origin + url.pathname === resource && (requestOrigin === null || requestOrigin === origin);
}

function opaqueBearerToken(authorization: string | null): string | undefined {
  return /^Bearer (saa_[A-Za-z0-9]{32})$/iu.exec(authorization ?? "")?.[1];
}

function tokenAudienceMatches(audience: unknown, resource: string): boolean {
  return audience === resource || (Array.isArray(audience) && audience.includes(resource));
}

function resolveAgentPrincipal(claims: ActiveAccessTokenPayload | null, resource: string, issuer: string) {
  if (
    claims?.iss !== issuer ||
    !tokenAudienceMatches(claims.aud, resource) ||
    typeof claims.sub !== "string" ||
    typeof claims.client_id !== "string" ||
    claims.cnf !== undefined
  )
    return null;
  return {
    clientId: claims.client_id,
    scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
    userId: claims.sub,
  } satisfies AuthAgentPrincipal;
}

interface AgentAuthRuntime {
  $context: Promise<unknown>;
  api: Pick<
    ReturnType<typeof betterAuth<{ plugins: [AgentConfiguration["plugin"]] }>>["api"],
    "adminCreateOAuthClient" | "getOAuthServerConfig" | "getSession"
  >;
}

interface AgentConfiguration {
  access(auth: AgentAuthRuntime): AuthAgentAccess;
  disconnectStatements(userId: string): D1PreparedStatement[];
  plugin: ReturnType<typeof oauthProvider<OAuthOptions<Scope[]>>>;
}

export function configureAgentAccess(
  options: AuthAgentOptions,
  app: {
    baseURL: string;
    origin: string;
    basePath: string;
    userTable: string;
    database: D1Database;
    report: AgentEventReporter;
  },
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
): AgentConfiguration {
  if (
    app.baseURL !== app.origin ||
    options.resourcePath === "/" ||
    options.resourcePath === app.basePath ||
    options.resourcePath.startsWith(app.basePath + "/") ||
    ![options.resourcePath, options.consentPage, options.loginPage].every((path) => PATH.test(path))
  ) {
    throw new Error("auth_agent_paths_invalid");
  }
  const scopes = [...new Set(options.scopes)];
  if (
    scopes.length === 0 ||
    scopes.some((scope) => !SCOPE.test(scope) || scope === "offline_access" || scope === "openid")
  ) {
    throw new Error("auth_agent_scopes_invalid");
  }

  const resource = app.origin + options.resourcePath;
  const issuer = app.origin + app.basePath;
  const metadata = `${app.origin}/.well-known/oauth-protected-resource${options.resourcePath}`;
  const prefix = app.userTable.slice(0, -"user".length);
  const clientTable = prefix + "oauthClient";
  const resourceTable = prefix + "oauthResource";
  const clientResourceTable = prefix + "oauthClientResource";
  const refreshTable = prefix + "oauthRefreshToken";
  const accessTable = prefix + "oauthAccessToken";
  const consentTable = prefix + "oauthConsent";
  const { report } = app;
  const connections = createAgentConnectionStore(app.database, prefix);

  const oauthOptions: OAuthOptions<Scope[]> = {
    accessTokenExpiresIn: 3600,
    allowDynamicClientRegistration: options.allowPublicRegistration === true,
    allowUnauthenticatedClientRegistration: options.allowPublicRegistration === true,
    clientRegistrationAllowedScopes: [...scopes, "offline_access"],
    clientRegistrationDefaultApplicationType: "infer",
    clientRegistrationDefaultResources: [resource],
    clientRegistrationDefaultScopes: [...scopes, "offline_access"],
    consentPage: options.consentPage,
    customAccessTokenClaims: async ({ user, referenceId }) => {
      if (!user || !(await authorizeEmail(user.email)) || referenceId !== (await connections.generation(user.id))) {
        throw new APIError("BAD_REQUEST", { error: "invalid_grant" });
      }
      return {};
    },
    // The provider applies opaque access token claims at validation. Check policy before issuance too.
    customTokenResponseFields: async ({ grantType, user, verificationValue }) => {
      if (
        !user ||
        !(await authorizeEmail(user.email)) ||
        (grantType === "authorization_code" &&
          verificationValue?.referenceId !== (await connections.generation(user.id)))
      ) {
        throw new APIError("BAD_REQUEST", { error: "invalid_grant" });
      }
      return {};
    },
    disableJwtPlugin: true,
    grantTypes: ["authorization_code", "refresh_token"],
    loginPage: options.loginPage,
    postLogin: {
      page: options.consentPage,
      consentReferenceId: ({ user }) => connections.generation(user.id),
      shouldRedirect: () => false,
    },
    prefix: { opaqueAccessToken: ACCESS_PREFIX },
    refreshTokenReuseInterval: 0,
    resources: [resource],
    schema: {
      oauthAccessToken: { modelName: accessTable },
      oauthClient: { modelName: clientTable },
      oauthClientAssertion: { modelName: prefix + "oauthClientAssertion" },
      oauthClientResource: { modelName: clientResourceTable },
      oauthConsent: { modelName: consentTable },
      oauthRefreshToken: { modelName: refreshTable },
      oauthResource: { modelName: resourceTable },
    },
    scopes: [...scopes, "offline_access"],
    storeClientSecret: "encrypted",
    storeTokens: "hashed",
  };
  const providerPlugin = oauthProvider(oauthOptions);
  const plugin: AgentConfiguration["plugin"] = {
    ...providerPlugin,
    hooks: {
      ...providerPlugin.hooks,
      after: [
        ...providerPlugin.hooks.after,
        createAgentEventHook({ accessTable, database: app.database, report, tokenPrefix: ACCESS_PREFIX }),
      ],
    },
    onRequest: async (request, context) => {
      if (new URL(request.url).pathname === `${app.basePath}/oauth2/register`) {
        const metadata: unknown = await request
          .clone()
          .json()
          .catch(() => null);
        if (!isSupportedRegistration(metadata)) return { response: oauthFailure(400, "invalid_client_metadata") };
      }
      return providerPlugin.onRequest(request, context);
    },
  };

  return {
    disconnectStatements: connections.disconnectAllStatements,
    plugin,
    access(auth): AuthAgentAccess {
      // The provider accepts the common context, independent of the auth instance's plugin tuple.
      const authContext = async () => (await auth.$context) as AuthContext;
      // Only the provider's read methods run here. They use the auth context and no endpoint input.
      const provider = async () =>
        getOAuthProviderApi({ context: await authContext() } as GenericEndpointContext, oauthOptions);
      function challenge(status: 401 | 403, requiredScopes: readonly string[], error?: string): Response {
        const details = [
          `resource_metadata="${metadata}"`,
          // Renewal is not a resource requirement. Clients find offline_access in the authorization server metadata.
          `scope="${requiredScopes.join(" ")}"`,
        ];
        if (error) details.push(`error="${error}"`);
        return Response.json(
          { error: error ?? "unauthorized" },
          { status, headers: { "Cache-Control": "no-store", "WWW-Authenticate": `Bearer ${details.join(", ")}` } },
        );
      }

      async function authenticate(request: Request, requiredScopes: readonly string[]) {
        if (requiredScopes.length === 0 || requiredScopes.some((scope) => !scopes.includes(scope))) {
          throw new Error("auth_agent_required_scopes_invalid");
        }
        if (!isAgentResource(request, resource, app.origin)) return oauthFailure(403, "forbidden");
        const authorization = request.headers.get("Authorization");
        const token = opaqueBearerToken(authorization);
        // Clients discover the authorization server with a request that has no credentials. That is not a rejection.
        if (authorization === null) return challenge(401, requiredScopes);
        const invalidToken = async () => {
          await report({ reason: "token_invalid", type: "agent_request_rejected" });
          return challenge(401, requiredScopes, "invalid_token");
        };
        if (!token) return invalidToken();

        const lookup = (await provider()).requireActiveAccessToken(token);
        const claims = await Promise.resolve(lookup).catch((error: unknown) => {
          if (!isAPIError(error)) throw error;
          return null;
        });
        const principal = resolveAgentPrincipal(claims, resource, issuer);
        if (!principal) return invalidToken();
        if (!requiredScopes.every((scope) => principal.scopes.includes(scope))) {
          const { clientId, userId } = principal;
          await report({ clientId, reason: "insufficient_scope", type: "agent_request_rejected", userId });
          return challenge(403, requiredScopes, "insufficient_scope");
        }
        return { principal, token, expiresAt: (claims?.exp ?? 0) * 1000 };
      }

      const actionApprovals =
        options.actionApprovals &&
        createAgentActionApprovals({
          database: app.database,
          origin: app.origin,
          prefix,
          resource,
          authenticate: async (request, scope) => {
            const grant = await authenticate(request, [scope]);
            if (grant instanceof Response) return grant;
            const { clientId, userId } = grant.principal;
            return {
              clientId,
              expiresAt: grant.expiresAt,
              tokenValue: grant.token.slice(ACCESS_PREFIX.length),
              userId,
            };
          },
          report,
          browserSession: async (cookie) => {
            const session = await auth.api.getSession({
              headers: new Headers({ Cookie: cookie }),
              query: { disableCookieCache: true, disableRefresh: true },
            });
            return session && (await authorizeEmail(session.user.email)) ? session.session : null;
          },
        });
      return {
        ...(actionApprovals ? { actionApprovals } : {}),
        authorizationMetadata: async () => {
          const metadata = await auth.api.getOAuthServerConfig();
          const { dpop_signing_alg_values_supported: _dpop, ...document } = metadata;
          return Response.json({ ...document, token_endpoint_auth_methods_supported: CLIENT_AUTH_METHODS });
        },
        registerClient: async (headers, client) => {
          const cookieHeaders = new Headers({ Cookie: headers.get("Cookie") ?? "", Origin: app.origin });
          const session = await auth.api.getSession({
            headers: cookieHeaders,
            query: { disableCookieCache: true, disableRefresh: true },
          });
          if (!session || !(await authorizeEmail(session.user.email))) {
            throw new APIError("UNAUTHORIZED", { error: "access_denied" });
          }
          const registration = await auth.api.adminCreateOAuthClient({
            headers: cookieHeaders,
            body: {
              application_type: client.native ? "native" : "web",
              client_name: client.name,
              grant_types: ["authorization_code", "refresh_token"],
              redirect_uris: client.redirectURIs,
              require_pkce: true,
              resources: [resource],
              scope: [...scopes, "offline_access"].join(" "),
              token_endpoint_auth_method: "none",
            },
          });
          return { clientId: registration.client_id };
        },
        resourceMetadata: () =>
          Response.json({
            resource,
            authorization_servers: [issuer],
            bearer_methods_supported: ["header"],
            scopes_supported: scopes,
          }),
        resolveConsent: async (query) => {
          if (!(await verifyOAuthQueryParams(query, (await authContext()).secret))) return null;
          const params = new URLSearchParams(query);
          const clientId = params.get("client_id");
          const redirectURI = params.get("redirect_uri");
          if (!clientId || !redirectURI || params.get("resource") !== resource) return null;
          const client = await (await provider()).getClient(clientId);
          if (!client || client.disabled) return null;
          return {
            clientName: client.name || clientId,
            ...describeCallback(new URL(redirectURI)),
            scopes: (params.get("scope") ?? "").split(" ").filter(Boolean),
            selfRegistered: !client.userId && !client.referenceId,
          };
        },
        authorize: async (request, requiredScopes) => {
          const grant = await authenticate(request, requiredScopes);
          return grant instanceof Response ? grant : grant.principal;
        },
        disconnect: async (userId) => {
          await app.database.batch(connections.disconnectAllStatements(userId));
          await report({ type: "agents_disconnected_all", userId });
        },
        disconnectClient: async (userId, clientId) => {
          const disconnected = await connections.disconnectClient(userId, clientId);
          if (disconnected) await report({ clientId, type: "agent_disconnected", userId });
          return disconnected;
        },
        listConnections: (userId) => connections.list(userId),
      };
    },
  };
}
