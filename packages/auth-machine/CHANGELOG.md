# @santi020k/auth-machine

## 1.1.0

No changes in this release.

## 1.0.0

### Major Changes

- 8c84931: Release the stable 1.0 API. Breaking changes:

  - `createMachineCredential` and `rotateMachineCredential` take `crypto` (an object with `getRandomValues` and `subtle`)
    instead of `entropySource`. The `MachineEntropySource` type and the `machine_auth_entropy_invalid` error are gone.
  - Thrown errors are `auth_machine_credentials_invalid` and `auth_machine_scope_required` instead of
    `machine_auth_credentials_invalid` and `machine_auth_scope_required`.
  - `hashMachineToken` is no longer exported.
  - A rejection event for a malformed token carries `credentialId: null` instead of a placeholder.

  Fixes: the token digest is compared before activation, expiry and revocation, so a wrong secret always reports
  `digest_mismatch`. The `Bearer` scheme is accepted in any case.

## 0.9.0

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.1

No changes in this release.

## 0.5.0

### Minor Changes

- Make machine credentials production-ready with bounded asynchronous resolution, explicit rotation and revocation
  helpers, scope-enforcing Hono middleware, reusable security contract fixtures, and a localhost-only playground example.

## 0.4.0

### Minor Changes

- Add scoped, hashed bearer credentials for non-interactive MCP, scheduled-job, and server-to-server clients. Tokens
  are shown once, persisted only as SHA-256 digests, support explicit scopes and lifecycle timestamps, and expose
  redacted authentication events for consumer-owned audit storage.
