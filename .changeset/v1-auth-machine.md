---
"@santi020k/auth-machine": major
---

Release the stable 1.0 API. Breaking changes:

- `createMachineCredential` and `rotateMachineCredential` take `crypto` (an object with `getRandomValues` and `subtle`)
  instead of `entropySource`. The `MachineEntropySource` type and the `machine_auth_entropy_invalid` error are gone.
- Thrown errors are `auth_machine_credentials_invalid` and `auth_machine_scope_required` instead of
  `machine_auth_credentials_invalid` and `machine_auth_scope_required`.
- `hashMachineToken` is no longer exported.
- A rejection event for a malformed token carries `credentialId: null` instead of a placeholder.

Fixes: the token digest is compared before activation, expiry and revocation, so a wrong secret always reports
`digest_mismatch`. The `Bearer` scheme is accepted in any case.
