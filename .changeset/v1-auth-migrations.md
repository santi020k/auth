---
"@santi020k/auth-migrations": major
---

Release the stable 1.0 API. Breaking changes:

- `planAuthSchemaUpgrade` takes one options object: `planAuthSchemaUpgrade({ fromVersion, toVersion, tablePrefix })`.
- The agent migrations move to the `@santi020k/auth-migrations/agent` entry point and are marked `@experimental`:
  `generateAuthAgentMigration`, `generateAuthAgentMigrationStatements`, `AUTH_AGENT_ACCESS_TABLES` and
  `AUTH_AGENT_MIGRATION_COMPONENTS`.
- `AUTH_D1_MIGRATION` and `normalizeAuthTablePrefix` are no longer exported. Use `createAuthD1Migration()` and
  `resolveAuthTableNames()`.
- CLI: `generate --version` is now `generate --to`, and `check --version` is now `check --applied-version`. The old
  flags are rejected.
