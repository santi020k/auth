import type { D1Database } from "@cloudflare/workers-types";

import { type AgentEventReporter, storedTokenHash } from "./agent-events.js";

/**
 * Preview: part of agent access, which can change in a minor release.
 *
 * @experimental
 */
export interface AuthAgentAction {
  clientId: string;
  details: Readonly<Record<string, string>>;
  expiresAt: number;
}

/**
 * Preview: part of agent access, which can change in a minor release.
 *
 * @experimental
 */
export interface AuthAgentActionApprovals {
  /** Create an immutable request with a live MCP bearer and an application-defined action scope. */
  request(
    request: Request,
    scope: string,
    details: Readonly<Record<string, string>>,
  ): Promise<{ id: string } | Response>;
  /** Read the pending action in the browser session that granted the agent access. */
  review(request: Request, id: string, scope: string): Promise<AuthAgentAction | null>;
  /** Decide once using a same-origin browser POST. False means no decision was recorded. */
  decide(request: Request, id: string, scope: string, decision: "approve" | "deny"): Promise<boolean>;
}

interface ActionApprovalOptions {
  database: D1Database;
  prefix: string;
  resource: string;
  origin: string;
  authenticate(
    request: Request,
    scope: string,
  ): Promise<{ clientId: string; expiresAt: number; tokenValue: string; userId: string } | Response>;
  browserSession(cookie: string): Promise<{ id: string; userId: string } | null>;
  report: AgentEventReporter;
}

export function createAgentActionApprovals(options: ActionApprovalOptions): AuthAgentActionApprovals {
  const { database, origin, prefix, resource } = options;
  const table = `"${prefix}agentActionApproval"`;
  const tokens = `"${prefix}oauthAccessToken"`;
  const clients = `"${prefix}oauthClient"`;
  // cspell:ignore unixepoch subsec
  const pending = `id = ? AND scope = ? AND resource = ? AND decision IS NULL AND expiresAt > unixepoch('subsec') * 1000
    AND tokenId IN (SELECT t.id FROM ${tokens} t JOIN ${clients} c ON c.clientId = t.clientId
      WHERE t.sessionId = ? AND t.userId = ? AND t.revoked IS NULL AND COALESCE(c.disabled, 0) = 0)`;

  async function browserSession(request: Request) {
    const cookie = request.headers.get("Cookie");
    if (!cookie || new URL(request.url).origin !== origin) return null;
    if (request.method !== "GET" && !(request.method === "POST" && request.headers.get("Origin") === origin))
      return null;
    return options.browserSession(cookie);
  }

  return {
    request: async (request, scope, details) => {
      const grant = await options.authenticate(request, scope);
      if (grant instanceof Response) return grant;
      const payload = JSON.stringify(details);
      if (new TextEncoder().encode(payload).length > 4096) throw new Error("auth_agent_action_details_too_large");
      const id = crypto.randomUUID();
      const now = Date.now();
      const expiresAt = Math.min(now + 5 * 60_000, grant.expiresAt);
      const hash = await storedTokenHash(grant.tokenValue);
      const [, inserted] = await database.batch([
        database.prepare(`DELETE FROM ${table} WHERE expiresAt <= ?`).bind(now),
        // Recheck the client and the expiry when D1 runs the insert, with the same rules as review, so a draft that
        // returns an ID can always be reviewed.
        database
          .prepare(
            `INSERT INTO ${table} (id, tokenId, clientId, resource, scope, details, expiresAt)
          SELECT ?, t.id, t.clientId, ?, ?, ?, ? FROM ${tokens} t JOIN ${clients} c ON c.clientId = t.clientId
          WHERE t.token = ? AND t.revoked IS NULL AND t.sessionId IS NOT NULL AND COALESCE(c.disabled, 0) = 0
            AND ? > unixepoch('subsec') * 1000`,
          )
          .bind(id, resource, scope, payload, expiresAt, hash, expiresAt),
      ]);
      if (inserted?.meta.changes !== 1) return new Response(null, { status: 403 });
      const { clientId, userId } = grant;
      await options.report({ actionId: id, clientId, scope, type: "agent_action_requested", userId });
      return { id };
    },
    review: async (request, id, scope) => {
      const session = await browserSession(request);
      if (!session) return null;
      const row = await database
        .prepare(`SELECT clientId, details, expiresAt FROM ${table} WHERE ${pending}`)
        .bind(id, scope, resource, session.id, session.userId)
        .first<{ clientId: string; details: string; expiresAt: number }>();
      return row ? { ...row, details: JSON.parse(row.details) as Record<string, string> } : null;
    },
    decide: async (request, id, scope, decision) => {
      if (request.method !== "POST" || !["approve", "deny"].includes(decision)) return false;
      const session = await browserSession(request);
      if (!session) return false;
      const updated = await database
        .prepare(`UPDATE ${table} SET decision = ? WHERE ${pending} RETURNING clientId`)
        .bind(decision, id, scope, resource, session.id, session.userId)
        .first<{ clientId: string }>();
      if (!updated) return false;
      const { clientId } = updated;
      await options.report({ actionId: id, clientId, decision, type: "agent_action_decided", userId: session.userId });
      return true;
    },
  };
}
