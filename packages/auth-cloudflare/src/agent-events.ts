import type { D1Database } from "@cloudflare/workers-types";
import { createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";

/** Agent activity reported through `onSecurityEvent`. Events never carry tokens, codes, or action details. */
export type AuthAgentSecurityEvent =
  | { actionId: string; clientId: string; decision: "approve" | "deny"; type: "agent_action_decided"; userId: string }
  | { actionId: string; clientId: string; scope: string; type: "agent_action_requested"; userId: string }
  | { clientId: string; scopes: readonly string[]; type: "agent_connected"; userId: string }
  | { clientId: string; type: "agent_consent_denied"; userId: string }
  | { clientId: string; type: "agent_disconnected"; userId: string }
  | { clientId: string; reason: "insufficient_scope"; type: "agent_request_rejected"; userId: string }
  | { reason: "token_invalid"; type: "agent_request_rejected" }
  /** `clientId` is what the caller claimed. It is not verified, and is null when absent or oversized. */
  | { clientId: string | null; error: string; type: "agent_token_rejected" }
  | { type: "agents_disconnected_all"; userId: string };

export type AgentEventReporter = (event: AuthAgentSecurityEvent) => Promise<void>;

const MAXIMUM_REPORTED_CLIENT_ID_LENGTH = 200;

/** The OAuth provider stores unprefixed opaque tokens as base64url SHA-256 digests without padding. */
export async function storedTokenHash(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

function stringField(value: unknown, key: string): string | null {
  if (!value || typeof value !== "object") return null;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" ? field : null;
}

/** Observe the provider's consent and token answers after it has stored or refused the grant. */
export function createAgentEventHook(options: {
  accessTable: string;
  database: D1Database;
  report: AgentEventReporter;
  tokenPrefix: string;
}) {
  async function reportConnection(accessToken: string): Promise<void> {
    const row = await options.database
      .prepare(`SELECT "clientId", "userId", "scopes" FROM "${options.accessTable}" WHERE "token" = ?`)
      .bind(await storedTokenHash(accessToken.slice(options.tokenPrefix.length)))
      .first<{ clientId: string; scopes: string; userId: string }>();
    if (!row) return;
    const scopes = JSON.parse(row.scopes) as string[];
    await options.report({ clientId: row.clientId, scopes, type: "agent_connected", userId: row.userId });
  }

  async function observeToken(body: unknown, returned: unknown): Promise<void> {
    if (isAPIError(returned)) {
      const claimed = stringField(body, "client_id");
      await options.report({
        clientId: claimed && claimed.length <= MAXIMUM_REPORTED_CLIENT_ID_LENGTH ? claimed : null,
        error: stringField(returned.body, "error") ?? "unknown",
        type: "agent_token_rejected",
      });
      return;
    }
    // Renewals happen hourly for every agent. Report only the exchange that follows a user's approval.
    const accessToken = stringField(returned, "access_token");
    if (accessToken && stringField(body, "grant_type") === "authorization_code") await reportConnection(accessToken);
  }

  return {
    matcher: (context: { path?: string }) => context.path === "/oauth2/consent" || context.path === "/oauth2/token",
    handler: createAuthMiddleware(async (context) => {
      const body = context.body as { accept?: unknown; oauth_query?: unknown } | undefined;
      const returned: unknown = context.context.returned;
      if (context.path === "/oauth2/token") {
        await observeToken(body, returned);
      } else if (body?.accept === false && !isAPIError(returned)) {
        const clientId = new URLSearchParams(stringField(body, "oauth_query") ?? "").get("client_id");
        const session = await getSessionFromCtx(context);
        if (clientId && session) {
          await options.report({ clientId, type: "agent_consent_denied", userId: session.user.id });
        }
      }
      // The provider's hook type expects an explicit value. Undefined keeps its response unchanged.
      return undefined;
    }),
  };
}
