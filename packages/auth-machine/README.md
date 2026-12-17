<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Machine credentials</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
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

Applications with a database or secret service can resolve exactly one validated identifier asynchronously instead of
loading an entire credential inventory:

```ts
const principal = await resolveMachineBearer(request, async (credentialId) => {
  return credentialStore.findByCredentialId(credentialId);
});
```

The authorization header, token, and 80-character credential identifier are bounded before the resolver or security
event listener runs. The `Bearer` scheme is matched in any case. Resolver errors and invalid stored records fail closed
as `credential_resolution_failed` events; raw authorization values and provider error details are never forwarded. A
rejection event carries `credentialId: null` when the token is too malformed to name a credential.

The token digest is compared before the credential's activation, expiry and revocation, so a request with the wrong
secret always reports `digest_mismatch` and never learns the state of a credential it cannot use.

Generate a credential once with `createMachineCredential`, including a required expiry and at least one explicit scope.
Store only its returned `record` in the server's secret configuration. Deliver the raw `token` once to the client's
secret manager or environment-variable injection path. Never place the raw token in source, plugin archives, logs,
screenshots, or reusable agent definitions.

Every credential has a stable ID, opaque subject, display name, creation time, required expiry, explicit scopes, and a
SHA-256 token digest. Optional `notBefore` and `revokedAt` timestamps support bounded activation and immediate or
scheduled revocation. Pass `onSecurityEvent` to `resolveMachineBearer` for redacted success and rejection events;
listener failures never alter authentication behavior.

`revokeMachineCredential()` is idempotent and retains audit metadata. `rotateMachineCredential()` requires an explicit
`retirePreviousAt`, creates a cryptographically random replacement token, and returns the old record with its scheduled
retirement. Use an overlap only when the consumer's rollout requires it. `listMachineCredentialInventory()` omits token
digests for operator surfaces. `createMachineCredential` and `rotateMachineCredential` accept an optional `crypto`
implementation with `getRandomValues` and `subtle` for deterministic tests; production code should use the default
global Web Crypto object.

Invalid input throws an `Error` whose message is a stable code: `auth_machine_credentials_invalid` for a malformed
credential, record or option, and `auth_machine_scope_required` from `assertMachineScopes` when the principal lacks a
required scope.

Consumers remain responsible for persistence, choosing scopes, limiting which routes accept machine authentication,
delivering raw tokens through a secret manager such as Infisical, authorizing rotation, and storing audit events. Never
log, commit, or place a raw token in screenshots or reusable agent definitions.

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
