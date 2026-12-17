import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";

export interface AuthAgentConnection {
  /** False when the agent must send the user through authorization again, for example after a browser sign-out. */
  active: boolean;
  clientId: string;
  /** Self-reported by dynamically registered clients. Escape it and show it with the client ID. */
  clientName: string;
  connectedAt: string;
  /** The last sign-in or renewal. Access tokens last an hour, so this is not the time of the last tool call. */
  lastTokenIssuedAt: string | null;
  /** Consented scopes, plus any wider scopes a live token still carries from an earlier consent. */
  scopes: readonly string[];
}

export interface AgentConnectionStore {
  disconnectAllStatements: (userId: string) => D1PreparedStatement[];
  disconnectClient(userId: string, clientId: string): Promise<boolean>;
  generation(userId: string): Promise<string>;
  list(userId: string): Promise<AuthAgentConnection[]>;
}

interface ConnectionRow {
  clientId: string;
  createdAt: string;
  disabled: number | null;
  live: number;
  name: string | null;
  scopes: string;
}

const INITIAL_GENERATION = "initial";

function emptyConnection(row: ConnectionRow): AuthAgentConnection {
  return {
    active: false,
    clientId: row.clientId,
    clientName: row.name ?? row.clientId,
    connectedAt: row.createdAt,
    lastTokenIssuedAt: null,
    scopes: [],
  };
}

/** Rows arrive oldest first, so the first row dates the connection and the last live row dates the newest token. */
function summarizeConnections(rows: readonly ConnectionRow[]): AuthAgentConnection[] {
  const connections = new Map<string, AuthAgentConnection>();
  for (const row of rows) {
    const connection = connections.get(row.clientId) ?? emptyConnection(row);
    const scopes = JSON.parse(row.scopes) as string[];
    connection.scopes = [...new Set([...connection.scopes, ...scopes])];
    if (row.live === 1) {
      connection.active = !row.disabled;
      connection.lastTokenIssuedAt = row.createdAt;
    }
    connections.set(row.clientId, connection);
  }
  return [...connections.values()];
}

/**
 * Every consent and token carries the user's grant generation. Advancing it ends grants that a request already in
 * progress stores after the deletes below, which deleting rows alone would miss.
 */
export function createAgentConnectionStore(database: D1Database, prefix: string): AgentConnectionStore {
  const userTable = `"${prefix}user"`;
  const sessionTable = `"${prefix}session"`;
  const clientTable = `"${prefix}oauthClient"`;
  const accessTable = `"${prefix}oauthAccessToken"`;
  const refreshTable = `"${prefix}oauthRefreshToken"`;
  const consentTable = `"${prefix}oauthConsent"`;
  const generationTable = `"${prefix}agentGrantGeneration"`;
  // Access tokens reference refresh tokens, so they go first.
  const grantTables = [accessTable, refreshTable, consentTable];
  const currentGeneration = `COALESCE((SELECT "generation" FROM ${generationTable} WHERE "userId" = ?1), '${INITIAL_GENERATION}')`;

  function advanceGeneration(userId: string, next: string): D1PreparedStatement {
    return database
      .prepare(
        `INSERT INTO ${generationTable} ("userId", "generation")
         SELECT "id", ?2 FROM ${userTable} WHERE "id" = ?1
         ON CONFLICT ("userId") DO UPDATE SET "generation" = excluded."generation"`,
      )
      .bind(userId, next);
  }

  return {
    disconnectAllStatements: (userId) => [
      advanceGeneration(userId, crypto.randomUUID()),
      ...grantTables.map((table) => database.prepare(`DELETE FROM ${table} WHERE "userId" = ?`).bind(userId)),
    ],
    disconnectClient: async (userId, clientId) => {
      const next = crypto.randomUUID();
      // D1 runs the batch as one transaction. The other agents' current grants move to the new generation, so only
      // the removed agent and unfinished authorizations stop. Another agent that renews at this exact moment can be
      // left on the old generation. It then has to authorize again, and never keeps more access than it had.
      const removals = grantTables.map((table) => {
        const statement = database.prepare(`DELETE FROM ${table} WHERE "userId" = ? AND "clientId" = ?`);
        return statement.bind(userId, clientId);
      });
      const carried = grantTables.map((table) => {
        const current = `"userId" = ?1 AND "referenceId" = ${currentGeneration}`;
        return database.prepare(`UPDATE ${table} SET "referenceId" = ?2 WHERE ${current}`).bind(userId, next);
      });
      const results = await database.batch([...removals, ...carried, advanceGeneration(userId, next)]);
      return results.slice(0, removals.length).some((result) => result.meta.changes > 0);
    },
    generation: async (userId) => {
      const row = await database
        .prepare(`SELECT "generation" FROM ${generationTable} WHERE "userId" = ?`)
        .bind(userId)
        .first<{ generation: string }>();
      return row?.generation ?? INITIAL_GENERATION;
    },
    list: async (userId) => {
      // A token counts as live under the provider's own rules: an access token ends with its session, and a refresh
      // token outlives an expired session only with offline_access.
      const liveToken = (table: string, withoutSession: string) => `
        SELECT t."clientId", t."scopes", t."createdAt", 1 AS "live"
        FROM ${table} t LEFT JOIN ${sessionTable} s ON s."id" = t."sessionId" AND s."expiresAt" > ?2
        WHERE t."userId" = ?1 AND t."referenceId" = ${currentGeneration} AND t."revoked" IS NULL
          AND t."expiresAt" > ?2 AND (s."id" IS NOT NULL OR ${withoutSession})`;
      const hasOfflineAccess = "EXISTS (SELECT 1 FROM json_each(t.scopes) WHERE value = 'offline_access')";
      const { results } = await database
        .prepare(
          `SELECT g."clientId", c."name", c."disabled", g."scopes", g."createdAt", g."live"
           FROM (
             SELECT "clientId", "scopes", "createdAt", 0 AS "live" FROM ${consentTable}
             WHERE "userId" = ?1 AND "referenceId" = ${currentGeneration}
             UNION ALL ${liveToken(accessTable, "t.sessionId IS NULL")}
             UNION ALL ${liveToken(refreshTable, hasOfflineAccess)}
           ) g JOIN ${clientTable} c ON c."clientId" = g."clientId"
           ORDER BY g."createdAt", g."live", g."clientId"`,
        )
        .bind(userId, new Date().toISOString())
        .all<ConnectionRow>();
      return summarizeConnections(results);
    },
  };
}
