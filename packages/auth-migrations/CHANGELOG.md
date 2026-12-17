# @santi020k/auth-migrations

## 1.1.0

No changes in this release.

## 1.0.0

### Major Changes

- 8c84931: Release the stable 1.0 API. Breaking changes:

  - `planAuthSchemaUpgrade` takes one options object: `planAuthSchemaUpgrade({ fromVersion, toVersion, tablePrefix })`.
  - The agent migrations move to the `@santi020k/auth-migrations/agent` entry point and are marked `@experimental`:
    `generateAuthAgentMigration`, `generateAuthAgentMigrationStatements`, `AUTH_AGENT_ACCESS_TABLES` and
    `AUTH_AGENT_MIGRATION_COMPONENTS`.
  - `AUTH_D1_MIGRATION` and `normalizeAuthTablePrefix` are no longer exported. Use `createAuthD1Migration()` and
    `resolveAuthTableNames()`.
  - CLI: `generate --version` is now `generate --to`, and `check --version` is now `check --applied-version`. The old
    flags are rejected.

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
