import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";

import { normalizeAuthEmail } from "./policy.js";
import { EMAIL_OTP_SEND_PATH, EMAIL_OTP_SIGN_IN_PATH } from "./request-boundary.js";
import type { LockoutResult } from "./security-events.js";
import {
  MAGIC_LINK_SEND_PATH,
  MAGIC_LINK_VERIFY_PATH,
  PROVIDER_CALLBACK_PREFIX,
  SOCIAL_SIGN_IN_PATH,
} from "./sign-in-methods.js";
import type { AuthTableNames } from "./tables.js";
import type { AuthPolicy, AuthSessionSummary, StoredAuthSessionSummary } from "./types.js";

const SESSION_INDEPENDENT_POST_PATHS: readonly string[] = [
  EMAIL_OTP_SEND_PATH,
  EMAIL_OTP_SIGN_IN_PATH,
  MAGIC_LINK_SEND_PATH,
  MAGIC_LINK_VERIFY_PATH,
  "/passkey/verify-authentication",
  SOCIAL_SIGN_IN_PATH,
];

function isSessionIndependentRequest(policy: AuthPolicy, request: Request): boolean {
  const method = request.method.toUpperCase();
  const path = new URL(request.url).pathname.slice(policy.basePath.length);
  if (path === "/sign-out" || path.startsWith(PROVIDER_CALLBACK_PREFIX)) return true;
  return method === "POST"
    ? SESSION_INDEPENDENT_POST_PATHS.includes(path)
    : method === "GET" && path === "/passkey/generate-authenticate-options";
}

/** A session whose email the application no longer authorizes may only sign out or start a new sign-in. */
export async function isUnauthorizedSessionRequest(
  policy: AuthPolicy,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
  request: Request,
  session: { user: { email: string } } | null,
): Promise<boolean> {
  return (
    session !== null &&
    !(await authorizeEmail(normalizeAuthEmail(session.user.email))) &&
    !isSessionIndependentRequest(policy, request)
  );
}

export async function authorizeUserId(
  database: D1Database,
  userTable: string,
  userId: string,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
): Promise<boolean> {
  const user = await database
    .prepare(`SELECT "email" FROM "${userTable}" WHERE "id" = ?`)
    .bind(userId)
    .first<{ email: string }>();
  return user !== null && authorizeEmail(normalizeAuthEmail(user.email));
}

export async function authorizePasskeyCredential(
  database: D1Database,
  passkeyTable: string,
  userTable: string,
  credentialId: string,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
): Promise<boolean> {
  const user = await database
    .prepare(
      `SELECT u."email" AS "email" FROM "${passkeyTable}" p INNER JOIN "${userTable}" u ON u."id" = p."userId" WHERE p."credentialID" = ?`,
    )
    .bind(credentialId)
    .first<{ email: string }>();
  return user !== null && authorizeEmail(normalizeAuthEmail(user.email));
}

export async function listAuthSessionsForUser(
  database: D1Database,
  sessionTable: string,
  userId: string,
): Promise<AuthSessionSummary[]> {
  const result = await database
    .prepare(
      `SELECT "id", "createdAt", "updatedAt", "expiresAt", "ipAddress", "userAgent" FROM "${sessionTable}" WHERE "userId" = ? AND "expiresAt" > ? ORDER BY "createdAt" DESC`,
    )
    .bind(userId, Date.now())
    .all<StoredAuthSessionSummary>();
  return result.results.map((session) => ({
    createdAt: new Date(session.createdAt).toISOString(),
    expiresAt: new Date(session.expiresAt).toISOString(),
    id: session.id,
    ipAddress: session.ipAddress,
    updatedAt: new Date(session.updatedAt).toISOString(),
    userAgent: session.userAgent,
  }));
}

export async function revokeAuthSessionForUser(
  database: D1Database,
  sessionTable: string,
  userId: string,
  sessionId: string,
): Promise<boolean> {
  const result = await database
    .prepare(`DELETE FROM "${sessionTable}" WHERE "userId" = ? AND "id" = ?`)
    .bind(userId, sessionId)
    .run();
  return result.meta.changes > 0;
}

export async function revokeAllAuthSessionsForUser(
  database: D1Database,
  sessionTable: string,
  userId: string,
): Promise<number> {
  const result = await database.prepare(`DELETE FROM "${sessionTable}" WHERE "userId" = ?`).bind(userId).run();
  return result.meta.changes;
}

/**
 * Removes every way back in except a new email sign-in: agent grants, passkeys, provider links, and sessions. One D1
 * batch prevents a new login between the steps. Grants go first so the session trigger has none left to delete, and
 * sessions go last so a credential cannot outlive them.
 */
export async function lockOutUser(
  database: D1Database,
  tables: AuthTableNames,
  userId: string,
  disconnectStatements: D1PreparedStatement[] = [],
): Promise<LockoutResult> {
  const remove = (table: string) => database.prepare(`DELETE FROM "${table}" WHERE "userId" = ?`).bind(userId);
  const results = await database.batch([
    ...disconnectStatements,
    remove(tables.passkey),
    remove(tables.account),
    remove(tables.session),
  ]);
  const [passkeys, accounts, sessions] = results.slice(-3);
  if (!passkeys || !accounts || !sessions) throw new Error("auth_session_revocation_failed");
  return {
    removedPasskeys: passkeys.meta.changes,
    removedProviderAccounts: accounts.meta.changes,
    revokedSessions: sessions.meta.changes,
  };
}
