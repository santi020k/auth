import type { D1Database } from "@cloudflare/workers-types";

import { type AgentForeignKey, resolveAgentSchema } from "./agent-schema.js";
import { type AuthTableNames, resolveAuthTableNames } from "./tables.js";

interface RequiredTable {
  columns: readonly string[];
  indexes: readonly RequiredIndex[];
  key: keyof AuthTableNames;
  primaryKey: readonly string[];
  uniqueConstraints: readonly (readonly string[])[];
}

/** An index named `<table><suffix>`, matching the migration package. */
interface RequiredIndex {
  columns: readonly string[];
  suffix: string;
}

/** Resolved names for one table and its indexes under the configured prefix. */
interface ResolvedTable extends Omit<RequiredTable, "indexes" | "key"> {
  foreignKeys?: readonly AgentForeignKey[];
  indexes: readonly { columns: readonly string[]; name: string; unique?: boolean }[];
  name: string;
}

interface ForeignKeyRow {
  kind: "foreign_key";
  tableName: string;
  id: number;
  from: string;
  table: string;
  to: string;
  on_delete: string;
}

interface IndexColumnRow {
  kind: "index";
  tableName: string;
  name: string;
  partial: number;
  unique: number;
  columnName: string | null;
}

type SchemaRow =
  | ForeignKeyRow
  | IndexColumnRow
  | { kind: "column"; tableName: string; name: string; pk: number }
  | { kind: "trigger"; tableName: string; name: string };

export type OwnerAuthSchemaFinding =
  | { kind: "missing_table"; table: string }
  | { column: string; kind: "missing_column"; table: string }
  | { columns: readonly string[]; index: string; kind: "missing_index"; table: string }
  | { columns: readonly string[]; kind: "missing_primary_key"; table: string }
  | { columns: readonly string[]; kind: "missing_unique_constraint"; table: string }
  | (AgentForeignKey & { kind: "missing_foreign_key"; table: string })
  | { kind: "missing_trigger"; table: string; trigger: string };

export interface OwnerAuthSchemaCheck {
  findings: OwnerAuthSchemaFinding[];
  ok: boolean;
}

export type AuthSchemaFinding = OwnerAuthSchemaFinding;
export type AuthSchemaCheck = OwnerAuthSchemaCheck;

export interface AuthSchemaCheckOptions {
  /** Include OAuth tables, grant generation, the session revocation trigger and optionally action approvals. */
  agentAccess?: { actionApprovals?: boolean };
  /** The same `tablePrefix` passed to the auth policy and the migration generator. */
  tablePrefix?: string;
}

const REQUIRED_TABLES: readonly RequiredTable[] = [
  {
    columns: ["id", "name", "email", "emailVerified", "image", "createdAt", "updatedAt"],
    indexes: [],
    key: "user",
    primaryKey: ["id"],
    uniqueConstraints: [["email"]],
  },
  {
    columns: ["id", "userId", "token", "expiresAt", "ipAddress", "userAgent", "createdAt", "updatedAt"],
    indexes: [{ columns: ["userId"], suffix: "_userId_idx" }],
    key: "session",
    primaryKey: ["id"],
    uniqueConstraints: [["token"]],
  },
  {
    columns: [
      "id",
      "userId",
      "accountId",
      "providerId",
      "accessToken",
      "refreshToken",
      "accessTokenExpiresAt",
      "refreshTokenExpiresAt",
      "scope",
      "idToken",
      "password",
      "createdAt",
      "updatedAt",
    ],
    indexes: [{ columns: ["userId"], suffix: "_userId_idx" }],
    key: "account",
    primaryKey: ["id"],
    uniqueConstraints: [],
  },
  {
    columns: ["id", "identifier", "value", "expiresAt", "createdAt", "updatedAt"],
    indexes: [{ columns: ["identifier"], suffix: "_identifier_idx" }],
    key: "verification",
    primaryKey: ["id"],
    uniqueConstraints: [],
  },
  {
    columns: [
      "id",
      "name",
      "publicKey",
      "userId",
      "credentialID",
      "counter",
      "deviceType",
      "backedUp",
      "transports",
      "createdAt",
      "aaguid",
    ],
    indexes: [{ columns: ["userId"], suffix: "_userId_idx" }],
    key: "passkey",
    primaryKey: ["id"],
    uniqueConstraints: [["credentialID"]],
  },
  {
    columns: ["id", "key", "count", "lastRequest"],
    indexes: [],
    key: "rateLimit",
    primaryKey: ["id"],
    uniqueConstraints: [["key"]],
  },
];

function resolveRequiredTables(names: AuthTableNames): ResolvedTable[] {
  return REQUIRED_TABLES.map(({ indexes, key, ...table }) => {
    const name = names[key];
    return { ...table, indexes: indexes.map(({ columns, suffix }) => ({ columns, name: name + suffix })), name };
  });
}

// Join only the requested tables to SQLite's read-only metadata functions. The number of
// statements stays fixed as tables and indexes are added, and D1 runs them in one batch.
async function readSchema(
  database: D1Database,
  tables: readonly ResolvedTable[],
  trigger?: string,
): Promise<SchemaRow[]> {
  const names = tables.map((table) => table.name);
  const indexNames = tables.flatMap((table) => table.indexes.map((index) => index.name));
  // An app may satisfy a unique constraint with its own full unique index.
  const uniqueTables = tables.filter((table) => table.uniqueConstraints.length > 0).map((table) => table.name);
  const placeholders = (values: readonly string[]) => values.map(() => "?").join(", ");
  const filter = `WHERE t.type = 'table' AND t.name IN (${placeholders(names)})`;
  const statements = [
    database
      .prepare(
        `SELECT 'column' AS kind, t.name AS tableName, c.name, c.pk
         FROM sqlite_schema AS t CROSS JOIN pragma_table_info(t.name) AS c
         ${filter}`,
      )
      .bind(...names),
    database
      .prepare(
        `SELECT 'index' AS kind, t.name AS tableName, i.name, i.partial, i."unique", c.name AS columnName
         FROM sqlite_schema AS t CROSS JOIN pragma_index_list(t.name) AS i CROSS JOIN pragma_index_info(i.name) AS c
         ${filter} AND (i.name IN (${placeholders(indexNames)})
           OR (i."unique" = 1 AND i.partial = 0 AND t.name IN (${placeholders(uniqueTables)})))
         ORDER BY c.seqno`,
      )
      .bind(...names, ...indexNames, ...uniqueTables),
  ];
  if (trigger) {
    const foreignTables = tables.filter((table) => table.foreignKeys?.length).map((table) => table.name);
    statements.push(
      database
        .prepare(
          `SELECT 'foreign_key' AS kind, t.name AS tableName, f.id, f."from", f."table", f."to", f.on_delete
           FROM sqlite_schema AS t CROSS JOIN pragma_foreign_key_list(t.name) AS f
           WHERE t.type = 'table' AND t.name IN (${placeholders(foreignTables)})`,
        )
        .bind(...foreignTables),
      database
        .prepare(
          `SELECT 'trigger' AS kind, tbl_name AS tableName, name
           FROM sqlite_schema WHERE type = 'trigger' AND name = ?`,
        )
        .bind(trigger),
    );
  }
  const batches = await database.batch<SchemaRow>(statements);
  return batches.flatMap(({ results }) => results);
}

function sameColumns(actual: readonly (string | null)[], expected: readonly string[]): boolean {
  return actual.length === expected.length && actual.every((column, index) => column === expected[index]);
}

function groupIndexColumns(rows: readonly IndexColumnRow[]) {
  const indexes = new Map<string, { partial: number; unique: number; columns: (string | null)[] }>();
  for (const { name, partial, unique, columnName } of rows) {
    const index = indexes.get(name);
    if (index) index.columns.push(columnName);
    else indexes.set(name, { partial, unique, columns: [columnName] });
  }
  return indexes;
}

function checkIndexes(table: ResolvedTable, rows: readonly IndexColumnRow[]): OwnerAuthSchemaFinding[] {
  const findings: OwnerAuthSchemaFinding[] = [];
  const indexes = groupIndexColumns(rows);
  const uniqueIndexes = [...indexes.values()].filter((index) => index.unique === 1 && index.partial === 0);
  for (const uniqueConstraint of table.uniqueConstraints) {
    if (!uniqueIndexes.some((index) => sameColumns(index.columns, uniqueConstraint))) {
      findings.push({ columns: uniqueConstraint, kind: "missing_unique_constraint", table: table.name });
    }
  }
  for (const expected of table.indexes) {
    const index = indexes.get(expected.name);
    if (
      !index ||
      !sameColumns(index.columns, expected.columns) ||
      (expected.unique !== undefined && (index.partial !== 0 || Boolean(index.unique) !== expected.unique))
    ) {
      findings.push({ columns: expected.columns, index: expected.name, kind: "missing_index", table: table.name });
    }
  }
  return findings;
}

function checkForeignKeys(table: ResolvedTable, results: readonly ForeignKeyRow[]): OwnerAuthSchemaFinding[] {
  if (!table.foreignKeys?.length) return [];
  // Each expected reference is a single-column key, never just part of a composite key.
  const singleKeys = results.filter((key) => results.filter((row) => row.id === key.id).length === 1);
  const findings: OwnerAuthSchemaFinding[] = [];
  for (const expected of table.foreignKeys) {
    const match = singleKeys.some(
      (key) =>
        key.from === expected.column &&
        key.table === expected.referencesTable &&
        key.to === expected.referencesColumn &&
        key.on_delete === expected.onDelete,
    );
    if (!match) findings.push({ ...expected, kind: "missing_foreign_key", table: table.name });
  }
  return findings;
}

function checkTable(table: ResolvedTable, rows: readonly SchemaRow[]): OwnerAuthSchemaFinding[] {
  const findings: OwnerAuthSchemaFinding[] = [];
  const tableInfo = rows.filter((row) => row.kind === "column");
  if (tableInfo.length === 0) return [{ kind: "missing_table", table: table.name }];
  const columnNames = new Set(tableInfo.map((column) => column.name));
  for (const column of table.columns) {
    if (!columnNames.has(column)) findings.push({ column, kind: "missing_column", table: table.name });
  }
  const primaryKey = tableInfo
    .filter((column) => column.pk > 0)
    .toSorted((left, right) => left.pk - right.pk)
    .map((column) => column.name);
  if (!sameColumns(primaryKey, table.primaryKey)) {
    findings.push({ columns: table.primaryKey, kind: "missing_primary_key", table: table.name });
  }
  const indexColumns = rows.filter((row) => row.kind === "index");
  const foreignKeys = rows.filter((row) => row.kind === "foreign_key");
  findings.push(...checkIndexes(table, indexColumns), ...checkForeignKeys(table, foreignKeys));
  return findings;
}

/** Checks the app-owned auth tables, honoring the configured table prefix. It only reads the schema. */
export async function checkOwnerAuthSchema(
  database: D1Database,
  options: AuthSchemaCheckOptions = {},
): Promise<OwnerAuthSchemaCheck> {
  const names = resolveAuthTableNames(options.tablePrefix);
  const requiredTables = resolveRequiredTables(names);
  const agent =
    options.agentAccess &&
    resolveAgentSchema(names.user.slice(0, -"user".length), options.agentAccess.actionApprovals === true);
  if (agent) requiredTables.push(...agent.tables);

  const rows = await readSchema(database, requiredTables, agent?.trigger);
  const findings = requiredTables.flatMap((table) => {
    const tableRows = rows.filter((row) => row.tableName === table.name);
    return checkTable(table, tableRows);
  });
  if (
    agent &&
    !rows.some((row) => row.kind === "trigger" && row.name === agent.trigger && row.tableName === names.session)
  ) {
    findings.push({ kind: "missing_trigger", table: names.session, trigger: agent.trigger });
  }

  return { findings, ok: findings.length === 0 };
}

export function checkAuthSchema(database: D1Database, options: AuthSchemaCheckOptions = {}): Promise<AuthSchemaCheck> {
  return checkOwnerAuthSchema(database, options);
}
