# @santi020k/auth-migrations

## 0.9.0

### Minor Changes

- 43cd1cc: Generate prefix-aware D1 migrations for the optional agent access preview, verify the installed schema with
  `checkAuthSchema`, and exercise session revocation in isolated D1 test fixtures. Existing applications keep
  their current base schema. Applications review and apply each optional component through their own migration workflow.

## 0.8.0

### Patch Changes

- `checkAuthSchemaCompatibility` and `auth-migrations check` no longer report the optional agent-access tables under
  the configured prefix as unexpected. `AUTH_AGENT_ACCESS_TABLES` lists them.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.1

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

### Minor Changes

- e374e96: Split the Cloudflare authentication platform into typed client, Hono, migration, email, recovery, and testing packages;
  preserve the existing Cloudflare compatibility exports; add optional OAuth, Turnstile, recent-authentication guards,
  session lifecycle controls, isolated migration namespaces, localized delivery, and Web Crypto recovery primitives.
