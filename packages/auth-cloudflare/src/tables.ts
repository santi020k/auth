const TABLE_PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,30}$/u;

export interface AuthTableNames {
  account: string;
  passkey: string;
  rateLimit: string;
  session: string;
  user: string;
  verification: string;
}

/**
 * Resolves the table names used at runtime and by the schema check. It has no dependencies so the
 * schema subpath stays light. Contract tests keep it aligned with `@santi020k/auth-migrations`.
 */
export function resolveAuthTableNames(tablePrefix?: string): AuthTableNames {
  let prefix = "";
  if (tablePrefix !== undefined && tablePrefix !== "") {
    if (!TABLE_PREFIX_PATTERN.test(tablePrefix)) throw new Error("auth_table_prefix_invalid");
    prefix = `${tablePrefix}_`;
  }
  return {
    account: `${prefix}account`,
    passkey: `${prefix}passkey`,
    rateLimit: `${prefix}rateLimit`,
    session: `${prefix}session`,
    user: `${prefix}user`,
    verification: `${prefix}verification`,
  };
}
