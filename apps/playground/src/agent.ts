import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { AuthAgentOptions, MultiUserAuthInstance } from "@santi020k/auth-cloudflare";
import { type Context, type Env, Hono } from "hono";
import { html } from "hono/html";

import { createInvitationRoutes, invitationScope, registerInvitationTool } from "./invitations.js";

export const playgroundAgentOptions = {
  actionApprovals: true,
  allowPublicRegistration: true,
  consentPage: "/api/dev/agent/consent",
  loginPage: "/",
  resourcePath: "/api/dev/agent/mcp",
  scopes: ["playground:read", invitationScope],
} as const satisfies AuthAgentOptions;

const connectionsPath = "/api/dev/agent/connections";

/** Follow the provider's answer only to the callback the user just reviewed. */
async function consentRedirect(response: Response, origin: string, callbackSource: string): Promise<URL | null> {
  const result: unknown = response.ok ? await response.json().catch(() => null) : null;
  if (!result || typeof result !== "object" || !("url" in result) || typeof result.url !== "string") return null;
  const url = new URL(result.url, origin);
  const source = url.protocol === "https:" || url.protocol === "http:" ? url.origin : url.protocol;
  return source === callbackSource ? url : null;
}

export function createPlaygroundAgentRoutes<E extends Env>(
  resolveAuth: (context: Context<E>) => MultiUserAuthInstance | null,
) {
  const routes = new Hono<E>();
  routes.use("*", async (context, next) => {
    context.header("Cache-Control", "no-store");
    await next();
  });

  routes.route("/", createInvitationRoutes(resolveAuth));

  routes.get("/.well-known/oauth-authorization-server/api/auth", (context) => {
    const access = resolveAuth(context)?.agentAccess;
    return access ? access.authorizationMetadata(context.req.raw) : context.notFound();
  });
  routes.get(`/.well-known/oauth-protected-resource${playgroundAgentOptions.resourcePath}`, (context) => {
    const access = resolveAuth(context)?.agentAccess;
    return access ? access.resourceMetadata() : context.notFound();
  });
  routes.get(playgroundAgentOptions.consentPage, async (context) => {
    const auth = resolveAuth(context);
    if (!auth?.agentAccess) return context.notFound();
    if (!(await auth.resolveSession(context.req.raw.headers)))
      return context.text("Sign in to review this request.", 401);
    const query = new URL(context.req.url).search.slice(1);
    const consent = await auth.agentAccess.resolveConsent(query);
    if (!consent) return context.text("This authorization request is invalid or expired.", 400);
    context.header(
      "Content-Security-Policy",
      `default-src 'none'; style-src 'self'; form-action 'self' ${consent.callbackSource}; frame-ancestors 'none'; base-uri 'none'`,
    );
    context.header("Referrer-Policy", "same-origin");
    return context.html(
      html`<!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>Connect an agent · Auth playground</title>
            <link rel="stylesheet" href="/approval-review.css" />
          </head>
          <body>
            <main>
              <h1>Connect an agent</h1>
              <p>
                ${consent.clientName} requests access to this playground. Verify the client and its callback before
                approving.
              </p>
              ${
                consent.selfRegistered
                  ? html`<p>
                      <strong>Unverified client.</strong> It registered itself without a signed-in user, so anyone could
                      have chosen its name. Approve only if you started this connection and recognize the callback.
                    </p>`
                  : ""
              }
              <section class="panel" aria-label="Access request">
                <p>Callback <code>${consent.callback}</code></p>
                <ul>
                  ${consent.scopes.map((scope) => html`<li><code>${scope}</code></li>`)}
                </ul>
                <form method="post" class="actions" action="${playgroundAgentOptions.consentPage}">
                  <input type="hidden" name="oauth_query" value="${query}" />
                  <button type="submit" name="decision" value="allow">Approve</button>
                  <button type="submit" name="decision" value="deny" class="secondary">Deny</button>
                </form>
              </section>
            </main>
          </body>
        </html>`,
    );
  });
  routes.post(playgroundAgentOptions.consentPage, async (context) => {
    const auth = resolveAuth(context);
    if (!auth?.agentAccess) return context.notFound();
    if (context.req.header("Origin") !== auth.policy.origin) return context.text("Forbidden", 403);
    const { oauth_query: query, decision } = await context.req.parseBody();
    if (typeof query !== "string" || (decision !== "allow" && decision !== "deny")) {
      return context.text("Invalid consent decision.", 400);
    }
    const consent = await auth.agentAccess.resolveConsent(query);
    if (!consent) return context.text("This authorization request is invalid or expired.", 400);

    const headers = new Headers(context.req.raw.headers);
    headers.delete("Content-Length");
    headers.set("Accept", "application/json");
    headers.set("Content-Type", "application/json");
    const response = await auth.handler(
      new Request(new URL(`${auth.policy.basePath}/oauth2/consent`, context.req.url), {
        body: JSON.stringify({ accept: decision === "allow", oauth_query: query }),
        headers,
        method: "POST",
      }),
    );
    // Better Auth may refresh the session during this request; keep its cookies on whichever answer follows.
    for (const cookie of response.headers.getSetCookie()) context.header("Set-Cookie", cookie, { append: true });
    const redirect = await consentRedirect(response, auth.policy.origin, consent.callbackSource);
    return redirect
      ? context.redirect(redirect.href, 303)
      : context.text("This authorization request could not be completed.", 400);
  });
  routes.get(connectionsPath, async (context) => {
    const auth = resolveAuth(context);
    if (!auth?.agentAccess) return context.notFound();
    const identity = await auth.resolveSession(context.req.raw.headers);
    if (!identity) return context.text("Sign in to manage your connected agents.", 401);
    const connections = await auth.agentAccess.listConnections(identity.userId);
    context.header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    context.header("Referrer-Policy", "same-origin");
    return context.html(
      html`<!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>Connected agents · Auth playground</title>
            <link rel="stylesheet" href="/approval-review.css" />
          </head>
          <body>
            <main>
              <h1>Connected agents</h1>
              ${connections.length === 0 ? html`<p>No agents are connected.</p>` : ""}
              ${connections.map(
                (connection) =>
                  html`<section class="panel" aria-label="${connection.clientName}">
                    <dl>
                      <div>
                        <dt>Agent</dt>
                        <dd>${connection.clientName}</dd>
                      </div>
                      <div>
                        <dt>Client ID</dt>
                        <dd>${connection.clientId}</dd>
                      </div>
                      <div>
                        <dt>Status</dt>
                        <dd>${connection.active ? "Active" : "Needs authorization"}</dd>
                      </div>
                      <div>
                        <dt>Scopes</dt>
                        <dd>${connection.scopes.join(", ")}</dd>
                      </div>
                      <div>
                        <dt>Connected (UTC)</dt>
                        <dd>${connection.connectedAt}</dd>
                      </div>
                    </dl>
                    <form method="post" class="actions" action="${connectionsPath}">
                      <button type="submit" name="client_id" value="${connection.clientId}" class="secondary">
                        Disconnect
                      </button>
                    </form>
                  </section>`,
              )}
            </main>
          </body>
        </html>`,
    );
  });
  routes.post(connectionsPath, async (context) => {
    const auth = resolveAuth(context);
    if (!auth?.agentAccess) return context.notFound();
    if (context.req.header("Origin") !== auth.policy.origin) return context.text("Forbidden", 403);
    const identity = await auth.resolveSession(context.req.raw.headers);
    if (!identity) return context.text("Sign in to manage your connected agents.", 401);
    const { client_id: clientId } = await context.req.parseBody();
    if (typeof clientId !== "string" || !clientId) return context.text("Invalid agent.", 400);
    await auth.agentAccess.disconnectClient(identity.userId, clientId);
    return context.redirect(connectionsPath, 303);
  });
  routes.post("/api/dev/agent/disconnect", async (context) => {
    const auth = resolveAuth(context);
    if (!auth?.agentAccess) return context.notFound();
    if (context.req.header("Origin") !== auth.policy.origin) return context.text("Forbidden", 403);
    const identity = await auth.resolveSession(context.req.raw.headers);
    if (!identity) return context.json({ error: "authentication_required" }, 401);
    await auth.agentAccess.disconnect(identity.userId);
    return context.json({ success: true });
  });
  routes.all(playgroundAgentOptions.resourcePath, async (context) => {
    const access = resolveAuth(context)?.agentAccess;
    if (!access) return context.notFound();
    const principal = await access.authorize(context.req.raw, ["playground:read"]);
    if (principal instanceof Response) return principal;
    if (context.req.method !== "POST") return context.body(null, 405, { Allow: "POST" });

    const server = new McpServer({ name: "auth-playground", version: "1.0.0" });
    server.registerTool(
      "get_status",
      { description: "Check whether the playground accepted your agent grant.", annotations: { readOnlyHint: true } },
      () => ({ content: [{ type: "text", text: "Agent access is active." }] }),
    );
    if (access.actionApprovals && principal.scopes.includes(invitationScope))
      registerInvitationTool(server, access.actionApprovals, context.req.raw);
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(context.req.raw);
    } finally {
      await server.close();
    }
  });

  return routes;
}
