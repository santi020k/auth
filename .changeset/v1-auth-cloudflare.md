---
"@santi020k/auth-cloudflare": major
---

Release the stable 1.0 API and remove the 0.x compatibility surfaces. The upgrade guide maps each removal to its
replacement.

- `baseURL` is required. The `applicationOrigin` and `authServerURL` aliases and the `applicationOrigin` and
  `authServerOrigin` fields of `AuthPolicy` are removed; use `browserOrigin`, `baseURL`, `policy.origin` and
  `policy.baseURL`.
- Origins accept HTTP only on `localhost`, `127.0.0.1` and `[::1]`, and refuse a user name or password.
- The `@santi020k/auth-cloudflare/client` and `@santi020k/auth-cloudflare/hono` entry points are removed; use
  `@santi020k/auth-client` and `@santi020k/auth-hono`. The package no longer depends on Hono.
- `@cloudflare/workers-types` is a peer dependency instead of a dependency.
- Thrown error codes are renamed from `owner_auth_*` to `auth_*`, for example `auth_origin_invalid`.
- `AuthSessionIdentity` always includes `sessionId`, `authenticatedAt` and `expiresAt`. `ResolvedAuthSessionIdentity`,
  the `OwnerAuthEmail`, `OwnerAuthEmailOtpRateLimit`, `OwnerAuthVersionedSecret`, `OwnerAuthSessionIdentity`,
  `OwnerAuthSchemaFinding` and `OwnerAuthSchemaCheck` aliases, `normalizeOwnerEmail`, `enforceOwnerAuthRequest` and
  the `resolveAuthTableNames` re-export are removed.
- Agent access, action approvals and the agent options of `checkAuthSchema` are marked `@experimental`: they can
  change in a minor release.
