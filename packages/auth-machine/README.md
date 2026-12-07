<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="santi020k auth — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Machine credentials</h1>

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

Scoped bearer credentials for non-interactive agents, MCP clients, scheduled jobs, and server-to-server API calls.
This package does not replace browser sessions or OAuth. It gives a consuming application a small resource-server
primitive for private automation clients that can supply a bearer token from a secret store.

## Usage

```ts
import { parseMachineCredentials, resolveMachineBearer } from "@santi020k/auth-machine";

const credentials = parseMachineCredentials(env.MACHINE_AUTH_CREDENTIALS);
const principal = await resolveMachineBearer(request, credentials);
```

Generate a credential once with `createMachineCredential`. Store only its returned `record` in the server's secret
configuration. Deliver the raw `token` once to the client's secret manager or environment-variable injection path.
Never place the raw token in source, plugin archives, logs, screenshots, or reusable agent definitions.

Every credential has a stable ID, opaque subject, display name, explicit scopes, SHA-256 token digest, and optional
expiry. Consumers remain responsible for choosing scopes, limiting which routes accept machine authentication,
returning safe authorization errors, rotating credentials, and maintaining their own audit policy.

## Workspace commands

Run from the repository root after its documented setup. Use the Node.js and pnpm versions
declared in the root [package.json](../../package.json).

| Task                            | Command                                               |
| ------------------------------- | ----------------------------------------------------- |
| Build or compile this workspace | `pnpm --filter @santi020k/auth-machine run build`     |
| Lint this workspace             | `pnpm --filter @santi020k/auth-machine run lint`      |
| Check types                     | `pnpm --filter @santi020k/auth-machine run typecheck` |
| Run workspace tests             | `pnpm --filter @santi020k/auth-machine run test`      |

Package builds do not establish real-origin passkey, migration, or consumer readiness.
See the [production-readiness guide](../../docs/production-readiness.md).

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE)
