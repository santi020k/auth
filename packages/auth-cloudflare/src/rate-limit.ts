import type { D1Database } from "@cloudflare/workers-types";

import { type AuthSecurityEventListener, emitSecurityEvent } from "./security-events.js";
import type { AuthPolicy } from "./types.js";

const DEFAULT_RATE_LIMIT_RETENTION_SECONDS = 24 * 60 * 60;

/**
 * Better Auth's own rate limiter never runs for a request this package rejects before
 * calling `auth.handler` (an unauthorized address never reaches the send route, so no code is
 * stored for an address that will never receive one). Without an independent limit here,
 * that rejection path — which still calls the consumer's `authorizeEmail`, a D1 lookup for
 * multi-user consumers — would accept unlimited requests per IP. This backstop is deliberately
 * more generous than Better Auth's own tight per-path special rules (window 60s, max 3): those
 * still apply on top of this for any request that turns out to be authorized, so this only
 * needs to turn "unlimited" into "bounded" without constraining legitimate retry bursts.
 */
const PRE_AUTH_RATE_LIMIT_WINDOW_SECONDS = 60;
const PRE_AUTH_RATE_LIMIT_MAX = 20;
const NO_TRUSTED_IP_KEY = "no-trusted-ip";

function rateLimitedResponse(): Response {
  return Response.json(
    { code: "request_rate_limited", message: "request_rate_limited" },
    {
      headers: { "Cache-Control": "no-store", "Retry-After": String(PRE_AUTH_RATE_LIMIT_WINDOW_SECONDS) },
      status: 429,
    },
  );
}

/**
 * One IPv6 customer usually holds a whole /64, so counting each address separately would let them make billions of
 * clients. Group IPv6 addresses by /64, as Better Auth's own limiter does, and keep IPv4 addresses as they are.
 */
function rateLimitNetwork(address: string): string {
  const value = address.trim().toLowerCase();
  if (!value.includes(":")) return value;
  // Only an IPv4-mapped address (`::ffff:a.b.c.d`) is really IPv4. Other addresses with a dotted tail stay IPv6.
  const mapped = /^(?:::|(?:0{1,4}:){5})ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(value);
  if (mapped?.[1]) return mapped[1];
  const [head = "", tail] = value.split("::", 2);
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => group.padStart(4, "0"))
    .join(":")}::/64`;
}

function clientIp(request: Request): string {
  const address = request.headers.get("cf-connecting-ip")?.trim();
  return address ? rateLimitNetwork(address) : NO_TRUSTED_IP_KEY;
}

/**
 * Atomically counts one event against a per-address window and returns the count so far. Unlike the per-IP counters,
 * `lastRequest` holds the time the window ends, so neither Better Auth's cleanup (which removes rows older than its
 * own longest window) nor `pruneRateLimits` can clear a counter before its window is over.
 */
export async function consumeAddressCount(
  database: D1Database,
  rateLimitTable: string,
  key: string,
  windowSeconds: number,
): Promise<number> {
  const now = Date.now();
  const row = await database
    .prepare(
      `INSERT INTO "${rateLimitTable}" ("id", "key", "count", "lastRequest")
       VALUES (?1, ?2, 1, ?3)
       ON CONFLICT("key") DO UPDATE SET
         "count" = CASE WHEN "lastRequest" <= ?4 THEN 1 ELSE "count" + 1 END,
         "lastRequest" = CASE WHEN "lastRequest" <= ?4 THEN ?3 ELSE "lastRequest" END
       RETURNING "count"`,
    )
    .bind(crypto.randomUUID(), key, now + windowSeconds * 1000, now)
    .first<{ count: number }>();
  return row?.count ?? Number.POSITIVE_INFINITY;
}

/**
 * Atomically increments (or starts) a fixed-window counter in one statement: SQLite evaluates
 * the `ON CONFLICT` update as part of the same atomic operation as the insert attempt, so
 * concurrent callers for the same key are serialized by the database rather than racing on a
 * separate read-then-write pair. Returns the resulting count for this window.
 */
async function consumePreAuthRateLimitCount(
  database: D1Database,
  rateLimitTable: string,
  key: string,
): Promise<number> {
  const now = Date.now();
  const windowStart = now - PRE_AUTH_RATE_LIMIT_WINDOW_SECONDS * 1000;
  const row = await database
    .prepare(
      `INSERT INTO "${rateLimitTable}" ("id", "key", "count", "lastRequest")
       VALUES (?1, ?2, 1, ?3)
       ON CONFLICT("key") DO UPDATE SET
         "count" = CASE WHEN "lastRequest" <= ?4 THEN 1 ELSE "count" + 1 END,
         "lastRequest" = CASE WHEN "lastRequest" <= ?4 THEN ?3 ELSE "lastRequest" END
       RETURNING "count"`,
    )
    .bind(crypto.randomUUID(), key, now, windowStart)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function enforcePreAuthRateLimit(
  policy: AuthPolicy,
  database: D1Database,
  request: Request,
  path: string,
  emit: AuthSecurityEventListener | undefined,
): Promise<Response | null> {
  const key = `pre-auth:${clientIp(request)}:${path}`;
  const count = await consumePreAuthRateLimitCount(database, policy.tableNames.rateLimit, key);
  if (count <= PRE_AUTH_RATE_LIMIT_MAX) return null;
  await emitSecurityEvent(emit, { path, type: "request_rate_limited" });
  return rateLimitedResponse();
}

export async function pruneAuthRateLimits(
  database: D1Database,
  rateLimitTable: string,
  options: { now?: number; retentionSeconds?: number } = {},
): Promise<number> {
  const now = options.now ?? Date.now();
  const retentionSeconds = options.retentionSeconds ?? DEFAULT_RATE_LIMIT_RETENTION_SECONDS;
  if (!Number.isFinite(now) || !Number.isSafeInteger(retentionSeconds) || retentionSeconds <= 0) {
    throw new Error("auth_rate_limit_retention_invalid");
  }
  const result = await database
    .prepare(`DELETE FROM "${rateLimitTable}" WHERE "lastRequest" <= ?`)
    .bind(now - retentionSeconds * 1000)
    .run();
  return result.meta.changes;
}
