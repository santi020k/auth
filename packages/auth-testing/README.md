<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="santi020k auth — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Consumer test fixtures</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/workspace-Private-246548?style=flat-square" alt="Workspace: Private"></a>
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

`createAuthContractFixtures()` supplies transport-level vectors for session expiry, session revocation, rate limiting,
and exact-origin enforcement. Each vector includes its setup prerequisite so consumers remain responsible for arranging
state through their public API and isolated database. `createConsumerIsolationFixtures()` supplies distinct table and
cookie namespaces for a two-consumer isolation test, while `createAuthTestClock()` makes expiry boundaries deterministic.

`createWebAuthnBoundaryFixtures()` creates encoded `clientDataJSON` vectors for valid registration/authentication,
wrong-origin, wrong-challenge, and cross-origin cases. They deliberately stop at the browser boundary: they do not claim
to be cryptographically valid authenticator responses. Real passkey verification still requires a rendered browser on
each consumer's actual HTTPS origin.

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
