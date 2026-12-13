import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthAgentActionApprovals, MultiUserAuthInstance } from "@santi020k/auth-cloudflare";
import { type Context, type Env, Hono } from "hono";
import { html } from "hono/html";
import * as z from "zod";

export const invitationScope = "invitation:draft";
const invitationsPath = "/api/dev/agent/invitations";

export function registerInvitationTool(server: McpServer, approvals: AuthAgentActionApprovals, request: Request) {
  server.registerTool(
    "draft_invitation",
    {
      description:
        "Draft a local mock invitation and give the user the returned browser link for review. Each draft needs its own approval.",
      inputSchema: {
        calendar: z.enum(["Work", "Personal"]),
        guest: z.email().max(254),
        startsAt: z.iso.datetime().meta({ description: "Start time in UTC, for example 2027-01-20T15:00:00Z" }),
      },
    },
    async ({ calendar, guest, startsAt }) => {
      const result = await approvals.request(request, invitationScope, {
        calendar,
        guest,
        startsAt: new Date(startsAt).toISOString(),
      });
      if (result instanceof Response)
        return { isError: true, content: [{ type: "text", text: "Invitation access required." }] };
      const reviewUrl = new URL(`${invitationsPath}/${result.id}`, request.url).href;
      return {
        content: [{ type: "text", text: `Review this mock invitation in the browser: ${reviewUrl}` }],
        structuredContent: { reviewUrl },
      };
    },
  );
}

export function createInvitationRoutes<E extends Env>(
  resolveAuth: (context: Context<E>) => MultiUserAuthInstance | null,
) {
  const routes = new Hono<E>();
  const path = `${invitationsPath}/:id`;
  routes.use(path, async (context, next) => {
    context.header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    context.header("Referrer-Policy", "same-origin");
    await next();
  });
  routes.get(path, async (context) => {
    const approvals = resolveAuth(context)?.agentAccess?.actionApprovals;
    if (!approvals) return context.notFound();
    const action = await approvals.review(context.req.raw, context.req.param("id"), invitationScope);
    if (!action)
      return context.text("Invitation unavailable. Open a fresh draft in the browser that connected the agent.", 404);
    return context.html(
      html`<!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>Review mock invitation · Auth playground</title>
            <link rel="stylesheet" href="/approval-review.css" />
          </head>
          <body>
            <main class="shell">
              <div class="intro">
                <h1>Review mock invitation</h1>
                <p>Approval records a simulated send in the local playground.</p>
              </div>
              <section class="panel" aria-label="Invitation details">
                <dl>
                  <div>
                    <dt>Calendar</dt>
                    <dd>${action.details.calendar}</dd>
                  </div>
                  <div>
                    <dt>Guest</dt>
                    <dd>${action.details.guest}</dd>
                  </div>
                  <div>
                    <dt>Start (UTC)</dt>
                    <dd>${action.details.startsAt}</dd>
                  </div>
                  <div>
                    <dt>Requesting client</dt>
                    <dd>${action.clientId}</dd>
                  </div>
                  <div>
                    <dt>Review expires (UTC)</dt>
                    <dd>${new Date(action.expiresAt).toISOString()}</dd>
                  </div>
                </dl>
                <form method="post" class="actions">
                  <button type="submit" name="decision" value="approve">Approve and send</button>
                  <button type="submit" name="decision" value="deny" class="secondary">Deny</button>
                </form>
              </section>
            </main>
          </body>
        </html>`,
    );
  });
  routes.post(path, async (context) => {
    const auth = resolveAuth(context);
    const approvals = auth?.agentAccess?.actionApprovals;
    if (!approvals) return context.notFound();
    if (context.req.header("Origin") !== auth.policy.origin) return context.text("Forbidden", 403);
    const form = await context.req.parseBody({ all: true });
    const decision = form.decision;
    if (Object.keys(form).length !== 1 || (decision !== "approve" && decision !== "deny"))
      return context.text("Invalid invitation decision.", 400);
    const recorded = await approvals.decide(context.req.raw, context.req.param("id"), invitationScope, decision);
    if (!recorded) return context.text("This invitation is no longer available for review.", 409);
    return context.text(decision === "approve" ? "Mock invitation sent." : "Invitation denied.");
  });
  return routes;
}
