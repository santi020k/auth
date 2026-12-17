// Internal: `index.ts` re-exports the public names. Keep the rules in step with `auth-cloudflare/src/tables.ts`.
const PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,30}$/u;

export interface AuthTableNames {
  account: string;
  passkey: string;
  rateLimit: string;
  session: string;
  user: string;
  verification: string;
}

export interface AuthMigrationOptions {
  tablePrefix?: string;
}

export function normalizeAuthTablePrefix(value: string | undefined): string {
  if (value === undefined || value === "") return "";
  if (!PREFIX_PATTERN.test(value)) throw new Error("auth_table_prefix_invalid");
  return `${value}_`;
}

export function resolveAuthTableNames(tablePrefix?: string): AuthTableNames {
  const prefix = normalizeAuthTablePrefix(tablePrefix);
  return {
    account: `${prefix}account`,
    passkey: `${prefix}passkey`,
    rateLimit: `${prefix}rateLimit`,
    session: `${prefix}session`,
    user: `${prefix}user`,
    verification: `${prefix}verification`,
  };
}
