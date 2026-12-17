<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">D1 migrations</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Schema versioning and upgrade planning](#schema-versioning-and-upgrade-planning) · [Agent access](#agent-access) · [CLI](#cli) · [Resources](#resources)

Generates the reviewed SQLite/D1 schema used by the auth packages. Migrations remain application-owned: generate the SQL,
review it, save it in the consumer repository, and apply it through that repository's migration workflow.

```ts
import { createAuthD1Migration } from "@santi020k/auth-migrations";

const sql = createAuthD1Migration({ tablePrefix: "planner_v2" });
```

The optional prefix changes every table, foreign-key reference, and index. Use the identical prefix in
`@santi020k/auth-cloudflare`; changing it after deployment starts a different identity store rather than migrating data.

## Schema versioning and upgrade planning

`AUTH_SCHEMA_MIGRATIONS` is the ordered, additive history of the base schema. `AUTH_SCHEMA_VERSION` is currently
`1`. Optional agent migrations have their own entries in the application's migration journal.
`planAuthSchemaUpgrade` concatenates the additive SQL between two versions without connecting to a database.

```ts
import { planAuthSchemaUpgrade } from "@santi020k/auth-migrations";

const plan = planAuthSchemaUpgrade({ fromVersion: 0, tablePrefix: "planner_v2" });
// plan.sql: statements introduced by every version after 0 up to the latest
// plan.steps: the AuthSchemaMigrationStep entries that contributed those statements
```

Requesting the same version on both ends (for example, an application already at the latest version) returns an empty
plan (`steps: []`, `sql: ""`) instead of an error, so a caller can always apply `plan.sql` unconditionally.

`checkAuthSchemaCompatibility` compares an already-introspected table list (the caller's own trusted read of
`sqlite_master` or equivalent) and the consumer's app-owned applied migration version against this package, without
ever opening a database connection itself:

```ts
import { checkAuthSchemaCompatibility } from "@santi020k/auth-migrations";

const existingTables = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).results.map(
  (row) => row.name,
);
const report = checkAuthSchemaCompatibility(existingTables, {
  appliedVersion: 1, // read from the consumer's migration journal
  tablePrefix: "planner_v2",
});
// report.status: "up-to-date" | "upgrade-required" | "not-initialized" |
//                "version-unknown" | "incompatible"
```

When `appliedVersion` is behind, the `"upgrade-required"` result includes the additive `plan` to review and copy into
the consumer's next migration. Omitting `appliedVersion` can validate table presence but deliberately reports
`"version-unknown"` instead of claiming the schema is current. `unexpectedTables` (present on an `"incompatible"`
result) is only populated when a table prefix is set; without a prefix there is no safe way to distinguish a leftover
auth table from the consumer's own application tables. The optional agent-access tables under the same prefix, listed
in `AUTH_AGENT_ACCESS_TABLES`, are allowed. This check does not verify their structure or the revocation trigger.

## Agent access

> **Preview.** The agent migrations live in the `@santi020k/auth-migrations/agent` entry point and are marked
> `@experimental`. They can change in a minor release until agent access is stable.

After installing the base schema, generate one migration per missing component. Use the application's existing
table prefix for every component, or omit `--prefix` for an unprefixed installation. Review and apply the files
in order through the application's migration workflow.

```sh
auth-migrations generate-agent --component access --prefix planner_v2 --out migrations/0002_agent_access.sql
auth-migrations generate-agent --component session-revocation --prefix planner_v2 --out migrations/0003_agent_revocation.sql
auth-migrations generate-agent --component action-approvals --prefix planner_v2 --out migrations/0004_agent_approvals.sql
```

1. `access` creates the OAuth tables, indexes and grant generation table.
2. `session-revocation` installs a trigger that removes access and refresh tokens when their browser session is
   deleted. Install both components before enabling `agentAccess`.
3. `action-approvals` adds the table and indexes for one-time decisions. Apply it only if using `actionApprovals`.

For an existing connector, compare the reviewed migrations with the application's journal before generating files.
If the access tables already exist, skip `access`. The trigger applies to future session deletions. Older installations
may have detached tokens with a null `sessionId` in `oauthAccessToken` or `oauthRefreshToken`. Review these rows and
handle any removal in a separate app-owned migration. The generated SQL leaves existing rows intact.

The TypeScript API returns the same SQL. For tools that accept one statement at a time,
`generateAuthAgentMigrationStatements` preserves the entire trigger body as a single statement.

```ts
import { generateAuthAgentMigration } from "@santi020k/auth-migrations/agent";

const sql = generateAuthAgentMigration({ component: "session-revocation", tablePrefix: "planner_v2" });
```

After migration, use `checkAuthSchema` from `@santi020k/auth-cloudflare/schema` with
`{ tablePrefix: "planner_v2", agentAccess: {} }`. Pass `agentAccess: { actionApprovals: true }` to check approvals too.
See the [agent access guide](../../docs/agent-access.md) for the remaining integration steps.

## CLI

`auth-migrations` is a safe, non-mutating command line tool: it only prints SQL or a JSON report to stdout (or a file
with `--out`) and never opens a network or database connection itself.

```sh
auth-migrations generate --prefix planner_v2 --out migrations/0001_auth.sql
auth-migrations plan --from 0 --to 1 --prefix planner_v2
auth-migrations check --tables "$(cat table-names.txt)" --prefix planner_v2 --applied-version 1
```

`generate --to <version>` prints the schema as of that version (default: the latest). `plan --from <version>` prints
only the statements added after the version the application has already applied.

`check` reads table names from stdin (comma- or newline-separated) when `--tables` is omitted, so it can sit at the end
of a pipeline built from the consumer's own trusted database tooling, for example:

```sh
wrangler d1 execute planner_db --command "SELECT name FROM sqlite_master WHERE type='table'" --json \
  | jq -r '.[0].results[].name' \
  | auth-migrations check --prefix planner_v2 --applied-version 1
```

Supply `--applied-version` from the consuming application's migration journal, not from untrusted request data. `check` exits
`0` only when both the schema shape and version are `"up-to-date"`, so it can gate a deploy step without the CLI ever
touching the database directly.

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE)
