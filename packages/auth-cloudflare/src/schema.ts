import type { D1Database } from "@cloudflare/workers-types";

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
  indexes: readonly { columns: readonly string[]; name: string }[];
  name: string;
}

interface SchemaObjectRow {
  name: string;
  tableName: string;
}

interface TableInfoRow {
  name: string;
  pk: number;
}

interface IndexInfoRow {
  name: string;
  seqno: number;
}

interface IndexListRow {
  name: string;
  partial: number;
  unique: number;
}

export type OwnerAuthSchemaFinding =
  | { kind: "missing_table"; table: string }
  | { column: string; kind: "missing_column"; table: string }
  | { columns: readonly string[]; index: string; kind: "missing_index"; table: string }
  | { columns: readonly string[]; kind: "missing_primary_key"; table: string }
  | { columns: readonly string[]; kind: "missing_unique_constraint"; table: string };

export interface OwnerAuthSchemaCheck {
  findings: OwnerAuthSchemaFinding[];
  ok: boolean;
}

export type AuthSchemaFinding = OwnerAuthSchemaFinding;
export type AuthSchemaCheck = OwnerAuthSchemaCheck;

export interface AuthSchemaCheckOptions {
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

function resolveRequiredTables(tablePrefix: string | undefined): ResolvedTable[] {
  const names = resolveAuthTableNames(tablePrefix);
  return REQUIRED_TABLES.map(({ indexes, key, ...table }) => {
    const name = names[key];
    return { ...table, indexes: indexes.map(({ columns, suffix }) => ({ columns, name: name + suffix })), name };
  });
}

function quotedIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function sameColumns(actual: readonly string[], expected: readonly string[]): boolean {
  return actual.length === expected.length && actual.every((column, index) => column === expected[index]);
}

async function checkKeyConstraints(
  database: D1Database,
  table: ResolvedTable,
  tableInfo: readonly TableInfoRow[],
): Promise<OwnerAuthSchemaFinding[]> {
  const findings: OwnerAuthSchemaFinding[] = [];
  const primaryKey = tableInfo
    .filter((column) => column.pk > 0)
    .toSorted((left, right) => left.pk - right.pk)
    .map((column) => column.name);
  if (!sameColumns(primaryKey, table.primaryKey)) {
    findings.push({ columns: table.primaryKey, kind: "missing_primary_key", table: table.name });
  }

  const indexList = await database.prepare(`PRAGMA index_list(${quotedIdentifier(table.name)})`).all<IndexListRow>();
  const uniqueIndexes = await Promise.all(
    indexList.results
      .filter((index) => index.unique === 1 && index.partial === 0)
      .map(async (index) => {
        const indexInfo = await database
          .prepare(`PRAGMA index_info(${quotedIdentifier(index.name)})`)
          .all<IndexInfoRow>();
        return indexInfo.results.toSorted((left, right) => left.seqno - right.seqno).map((row) => row.name);
      }),
  );
  for (const uniqueConstraint of table.uniqueConstraints) {
    if (!uniqueIndexes.some((columns) => sameColumns(columns, uniqueConstraint))) {
      findings.push({ columns: uniqueConstraint, kind: "missing_unique_constraint", table: table.name });
    }
  }

  return findings;
}

/** Checks the app-owned auth tables, honoring the configured table prefix. It only reads the schema. */
export async function checkOwnerAuthSchema(
  database: D1Database,
  options: AuthSchemaCheckOptions = {},
): Promise<OwnerAuthSchemaCheck> {
  const requiredTables = resolveRequiredTables(options.tablePrefix);
  const objects = await database
    .prepare(
      "SELECT name, tbl_name AS tableName FROM sqlite_schema WHERE type IN ('table', 'index') AND name NOT GLOB 'sqlite_*'",
    )
    .all<SchemaObjectRow>();
  const tableNames = new Set(
    objects.results.filter((object) => object.name === object.tableName).map((object) => object.name),
  );
  const indexes = new Map(
    objects.results
      .filter((object) => object.name !== object.tableName)
      .map((object) => [object.name, object.tableName]),
  );
  const findings: OwnerAuthSchemaFinding[] = [];

  for (const table of requiredTables) {
    if (!tableNames.has(table.name)) {
      findings.push({ kind: "missing_table", table: table.name });
      continue;
    }

    const tableInfo = await database.prepare(`PRAGMA table_info(${quotedIdentifier(table.name)})`).all<TableInfoRow>();
    const columnNames = new Set(tableInfo.results.map((column) => column.name));
    for (const column of table.columns) {
      if (!columnNames.has(column)) findings.push({ column, kind: "missing_column", table: table.name });
    }

    findings.push(...(await checkKeyConstraints(database, table, tableInfo.results)));

    for (const index of table.indexes) {
      let matches = indexes.get(index.name) === table.name;
      if (matches) {
        const indexInfo = await database
          .prepare(`PRAGMA index_info(${quotedIdentifier(index.name)})`)
          .all<IndexInfoRow>();
        const columns = indexInfo.results.toSorted((left, right) => left.seqno - right.seqno).map((row) => row.name);
        matches = sameColumns(columns, index.columns);
      }
      if (!matches) {
        findings.push({ columns: index.columns, index: index.name, kind: "missing_index", table: table.name });
      }
    }
  }

  return { findings, ok: findings.length === 0 };
}

export function checkAuthSchema(database: D1Database, options: AuthSchemaCheckOptions = {}): Promise<AuthSchemaCheck> {
  return checkOwnerAuthSchema(database, options);
}
