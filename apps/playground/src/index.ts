import type { D1Database } from "@cloudflare/workers-types";
import { createMultiUserAuth, type MultiUserAuthInstance, normalizeOwnerEmail } from "@santi020k/auth-cloudflare";
import { createHonoAuthHandler, createRequireHonoMachineAuth } from "@santi020k/auth-hono";
import { type Context, Hono } from "hono";

import { createPlaygroundAgentRoutes, playgroundAgentOptions } from "./agent.js";
import { createLocalMachineCredentialProvider } from "./machine.js";

interface Bindings {
  ALLOW_LOCAL_AGENT?: string;
  ALLOW_LOCAL_CODE: string;
  APPLICATION_ORIGIN: string;
  ASSETS: Fetcher;
  AUTH_DB: D1Database;
  AUTH_SERVER_URL: string;
  AUTH_SECRET: string;
  OWNER_EMAIL: string;
}

interface MailboxRow {
  createdAt: number;
  email: string;
  otp: string;
}

const app = new Hono<{ Bindings: Bindings }>();
const getLocalMachineCredential = createLocalMachineCredentialProvider();

function isLocalRequest(request: Request): boolean {
  const hostname = new URL(request.url).hostname;
  return hostname === "127.0.0.1" || hostname === "localhost";
}

async function readMailbox(context: Context<{ Bindings: Bindings }>, id: "latest" | "latest-link"): Promise<Response> {
  if (context.env.ALLOW_LOCAL_CODE !== "true" || !isLocalRequest(context.req.raw)) return context.notFound();
  const row = await context.env.AUTH_DB.prepare("SELECT email, otp, createdAt FROM playground_mailbox WHERE id = ?")
    .bind(id)
    .first<MailboxRow>();
  return context.json(row, 200, { "Cache-Control": "no-store" });
}

async function writeMailbox(
  context: Context<{ Bindings: Bindings }>,
  id: "latest" | "latest-link",
  email: string,
  secret: string,
): Promise<void> {
  if (context.env.ALLOW_LOCAL_CODE !== "true" || !isLocalRequest(context.req.raw)) {
    throw new Error("playground_email_delivery_not_configured");
  }
  await context.env.AUTH_DB.prepare(
    `INSERT INTO playground_mailbox (id, email, otp, createdAt) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET email = excluded.email, otp = excluded.otp, createdAt = excluded.createdAt`,
  )
    .bind(id, normalizeOwnerEmail(email), secret, Date.now())
    .run();
}

app.get("/api/dev/latest-code", (context) => readMailbox(context, "latest"));
app.get("/api/dev/latest-link", (context) => readMailbox(context, "latest-link"));

app.post("/api/dev/revoke-owner", async (context) => {
  if (context.env.ALLOW_LOCAL_CODE !== "true" || !isLocalRequest(context.req.raw)) return context.notFound();
  await context.env.AUTH_DB.prepare(
    `INSERT INTO playground_mailbox (id, email, otp, createdAt) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET email = excluded.email, otp = excluded.otp, createdAt = excluded.createdAt`,
  )
    .bind("owner-access", normalizeOwnerEmail(context.env.OWNER_EMAIL), "revoked", Date.now())
    .run();
  return context.json({ success: true }, 200, { "Cache-Control": "no-store" });
});

app.get("/api/dev/machine-token", async (context) => {
  if (context.env.ALLOW_LOCAL_CODE !== "true" || !isLocalRequest(context.req.raw)) return context.notFound();
  const credential = await getLocalMachineCredential();
  return context.json({ token: credential.token }, 200, { "Cache-Control": "no-store" });
});

app.use(
  "/api/dev/machine",
  createRequireHonoMachineAuth<{ Bindings: Bindings }>({
    requiredScopes: ["playground:read"],
    resolveCredential: async (context, credentialId) => {
      if (context.env.ALLOW_LOCAL_CODE !== "true" || !isLocalRequest(context.req.raw)) return null;
      const record = (await getLocalMachineCredential()).record;
      return record.credentialId === credentialId ? record : null;
    },
  }),
);
function machineSuccessResponse(context: Context<{ Bindings: Bindings }>): Response {
  return context.json({ message: "machine credential accepted" }, 200, { "Cache-Control": "no-store" });
}

app.get("/api/dev/machine", machineSuccessResponse);

async function authorizePlaygroundEmail(context: Context<{ Bindings: Bindings }>, email: string): Promise<boolean> {
  if (normalizeOwnerEmail(email) !== normalizeOwnerEmail(context.env.OWNER_EMAIL)) return false;
  const revoked = await context.env.AUTH_DB.prepare("SELECT id FROM playground_mailbox WHERE id = ?")
    .bind("owner-access")
    .first<{ id: string }>();
  return revoked === null;
}

function agentEnabled(context: Context<{ Bindings: Bindings }>): boolean {
  return context.env.ALLOW_LOCAL_AGENT === "true" && isLocalRequest(context.req.raw);
}

function createPlaygroundAuth(context: Context<{ Bindings: Bindings }>): MultiUserAuthInstance {
  return createMultiUserAuth({
    ...(agentEnabled(context) ? { agentAccess: playgroundAgentOptions } : {}),
    appName: "santi020k auth playground",
    authorizeEmail: (email) => authorizePlaygroundEmail(context, email),
    baseURL: context.env.AUTH_SERVER_URL,
    browserOrigin: context.env.APPLICATION_ORIGIN,
    cookiePrefix: "santi-auth-playground",
    database: context.env.AUTH_DB,
    magicLink: {
      confirmationPath: "/sign-in/link",
      sendMagicLink: ({ email, url }) => writeMailbox(context, "latest-link", email, url),
    },
    secret: context.env.AUTH_SECRET,
    sendVerificationOTP: ({ email, otp }) => writeMailbox(context, "latest", email, otp),
    waitUntil: (task) => {
      context.executionCtx.waitUntil(task);
    },
  });
}

app.get("/api/session", async (context) => {
  const auth = createPlaygroundAuth(context);
  return context.json(await auth.resolveSession(context.req.raw.headers), 200, { "Cache-Control": "no-store" });
});

const authHandler = createHonoAuthHandler<{ Bindings: Bindings }>(createPlaygroundAuth);
app.all("/api/auth/*", authHandler);
function resolvePlaygroundAgent(context: Context<{ Bindings: Bindings }>): MultiUserAuthInstance | null {
  return agentEnabled(context) ? createPlaygroundAuth(context) : null;
}
const agentRoutes = createPlaygroundAgentRoutes(resolvePlaygroundAgent);
app.route("/", agentRoutes);

app.all("*", (context) => context.env.ASSETS.fetch(context.req.raw));

export default app;
