<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Consumer test fixtures</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Usage](#usage) · [Workspace commands](#workspace-commands) · [Resources](#resources)

Reusable Miniflare/D1 fixtures and HTTP helpers for consumer contract tests. Each harness owns an isolated database and
must be disposed by the test. No production credentials or remote databases are involved.

## Usage

```ts
const harness = await createAuthD1TestHarness({ tablePrefix: "planner_v2" });
try {
  // create the consumer auth instance with harness.database
} finally {
  await harness.dispose();
}
```

By default the harness installs the base schema. To install the application's own reviewed migration instead, pass
`migration` as the whole file in one string or as an array of complete statements. A string is split on semicolons
outside quoted text, comments and `CREATE TRIGGER ... BEGIN ... END` bodies, so a migration file can be read and passed
as is. These fixtures affect only the isolated Miniflare database.

Preview: pass `agentAccess: {}` to include the optional OAuth tables and session revocation trigger, or
`agentAccess: { actionApprovals: true }` to add one-time action approvals too. The same `tablePrefix` applies to every
component. This option is marked `@experimental` and follows the agent-access preview.

Read cookies from a response with `readResponseCookies(response)`, which returns every cookie the response sets as one
`Cookie` header value, or `readResponseCookie(response, name)` for one cookie. Both skip cookies the response deletes.

`createAuthContractFixtures()` supplies transport-level vectors for session expiry, session revocation, rate limiting,
and exact-origin enforcement. Each vector includes its setup prerequisite so consumers remain responsible for arranging
state through their public API and isolated database. `createConsumerIsolationFixtures()` supplies distinct table and
cookie namespaces for a two-consumer isolation test, while `createAuthTestClock()` makes expiry boundaries deterministic:
its `now()` returns epoch milliseconds, so pass `clock.now()` to a per-call `now` option and `clock.now` to a
middleware `now` option.
The rate-limit vector expects the enumeration-resistant public HTTP 200 response. Prove that throttling occurred through
an isolated provider delivery count, a security event, or database state rather than exposing a public HTTP 429 oracle.

`createWebAuthnBoundaryFixtures()` creates encoded `clientDataJSON` vectors for valid registration/authentication,
wrong-origin, wrong-challenge, and cross-origin cases. They deliberately stop at the browser boundary: they do not claim
to be cryptographically valid authenticator responses. The origin must use HTTPS, or HTTP on `localhost`, `127.0.0.1`
or `[::1]`. Real passkey verification still requires a rendered browser on each consumer's actual origin.

`createMachineAuthContractFixtures()` supplies valid, missing, malformed, oversized, unknown-credential,
digest-mismatch, activation-boundary, expiry, revocation, and insufficient-scope request vectors for a machine-only
route. Every stateful vector names the isolated record and clock prerequisite the consumer must arrange. After
dispatching a rejected vector, `assertMachineAuthFailureIsSafe()` verifies the `401`/`403` contract,
`Cache-Control: no-store`, and absence of supplied tokens or digests from response headers and body. Consumers still
create their own isolated records and assert the route's product-specific success response.

## Workspace commands

Run from the repository root after its documented setup. Use the Node.js and pnpm versions
declared in the root [package.json](../../package.json).

| Task                            | Command                                               |
| ------------------------------- | ----------------------------------------------------- |
| Build or compile this workspace | `pnpm --filter @santi020k/auth-testing run build`     |
| Lint this workspace             | `pnpm --filter @santi020k/auth-testing run lint`      |
| Check types                     | `pnpm --filter @santi020k/auth-testing run typecheck` |
| Run workspace tests             | `pnpm --filter @santi020k/auth-testing run test`      |

Package builds do not establish real-origin passkey, migration, or consumer readiness.
See the [production-readiness guide](../../docs/production-readiness.md).

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE)
