<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Browser playground</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/built_with-Hono-246548?style=flat-square" alt="Built With: Hono"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Purpose](#purpose) · [First run](#first-run) · [Scenarios](#scenarios) · [Workspace commands](#workspace-commands) · [Resources](#resources)

Exercise email codes, passkeys, machine credentials, and agent consent against an isolated local D1 database.

## Purpose

This Hono playground connects the shared browser client to the Cloudflare authentication adapter.
It is the local consumer used to inspect the login flow before integrating it into a product.
The [playground page](../website/local/src/pages/index.astro) uses the documentation site's navbar, footer, and theme
toggle. Its navigation links open the documentation site, and the sign-in examples run on your local Worker.

## First run

Run these commands from the repository root with Node.js 22.23.4 or later and pnpm 12.6.0.

```bash
pnpm install
pnpm --filter './packages/*' run build
pnpm --filter @santi020k/auth-playground run db:apply
pnpm dev:playground
```

Open [the local playground](http://localhost:8793) using the exact origin in [the Worker configuration](wrangler.jsonc).
That configuration enables `ALLOW_LOCAL_CODE` for the localhost-only inbox and `ALLOW_LOCAL_AGENT` for the local agent demo.

## Scenarios

### Email code and session

1. Keep `owner@example.com` and click **Generate local code**. The inbox fills the six-digit field.
2. Click **Verify code** or press Enter in the code field. The inspector should show **Signed in as owner@example.com**.
3. Open **Session response** to see the identity and expiry returned by the Worker. Click **Sign out** to return to **Signed out**.

To try a rejected attempt, generate a code while signed out and change one digit before verifying. The inspector should
show the error while the session stays signed out.

The [browser example](src/client.ts) uses `requestEmailOtp` and `signInWithEmailOtp`. The [Hono Worker](src/index.ts)
resolves the session and checks the sample account using the app's [local migrations](migrations).

### Email link

1. While signed out, click **Generate sign-in link**, then **Open the sign-in link**. Opening the page does not sign you in.
2. Click **Continue**. The inspector should show **Signed in as owner@example.com**.
3. Sign out and open the same link again. **Continue** should report that the link is invalid or has expired.

The [confirmation page](../website/local/src/pages/sign-in/link.astro) uses `takeMagicLinkToken` and `signInWithMagicLink`.

The **Continue with Example SSO** button on `/sign-in` shows where a provider appears. It reports an error until you add a
real `oidcProviders` entry with the ID `example` to the [Worker](src/index.ts).

### Passkey enrollment and sign-in

1. Sign in with the email code, click **Add passkey**, and complete the browser or device prompt.
2. Click **Sign out**, then **Use passkey**. Complete the prompt and check that the inspector shows the same account.
3. Repeat from a signed-out state and dismiss the prompt to see how a canceled sign-in is reported.

The [browser example](src/client.ts) calls `addPasskey` from an active session and `signInWithPasskey` to start a new
one. Use a browser and device with passkey support for the manual prompt. The browser test uses a virtual authenticator.

### Machine credential

Click **Run credential check**. The endpoint should return **HTTP 401** without a bearer token and **HTTP 200** with a
token scoped to `playground:read`. Run it again while signed in to verify that the browser session alone still gets
**HTTP 401**.

The [Worker example](src/index.ts) uses `createRequireHonoMachineAuth` to enforce the scope. The
[credential provider](src/machine.ts) issues the local credential used by the check.

### Agent consent and revocation

1. In a local MCP client that supports OAuth and dynamic client registration, connect to
   `http://localhost:8793/api/dev/agent/mcp`.
2. Request `playground:read` and `offline_access`. Sign in with the local code if prompted, then approve access.
3. Call `get_status` and confirm the tool reports active access. Open
   `http://localhost:8793/api/dev/agent/connections` to review the agent's scopes and disconnect only that agent. The
   next tool call with the old grant should require authorization again.
4. Reconnect, then click **Disconnect all agents** in the playground to end every grant at once.

### Draft and approve a mock invitation

1. Connect the MCP client with both `playground:read` and `invitation:draft`. Approve the updated scopes if the
   client was previously connected for read access.
2. Ask it to call `draft_invitation` with calendar `Work`, guest `ana@example.com`, and UTC start time
   `2027-01-20T15:00:00Z`.
3. Open the returned review link in the browser that connected the client. Check the details and choose **Approve
   and send** or **Deny**. Approval records one invitation in the local D1 table `playground_invitation`.
4. Change the guest or time and draft again to get a new review link. A decided, expired, or disconnected draft
   cannot be approved.

See the [local agent routes](src/agent.ts) and [consumer setup guide](../../docs/agent-access.md).

## Workspace commands

Run from the repository root after its documented setup. Use the Node.js and pnpm versions
declared in the root [package.json](../../package.json).

| Task                            | Command                                                  |
| ------------------------------- | -------------------------------------------------------- |
| Start local development         | `pnpm --filter @santi020k/auth-playground run dev`       |
| Build or compile this workspace | `pnpm --filter @santi020k/auth-playground run build`     |
| Lint this workspace             | `pnpm --filter @santi020k/auth-playground run lint`      |
| Check types                     | `pnpm --filter @santi020k/auth-playground run typecheck` |
| Run browser scenarios           | `pnpm --filter @santi020k/auth-playground run test:e2e`  |

Run the browser tests with the dev server stopped so they can bind port 8793 and start with a fresh D1 database.

Package builds do not establish real-origin passkey, migration, or consumer readiness.
See the [production-readiness guide](../../docs/production-readiness.md).

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE) · [Production readiness](../../docs/production-readiness.md) · [Readme](../../packages/auth-cloudflare/README.md)
