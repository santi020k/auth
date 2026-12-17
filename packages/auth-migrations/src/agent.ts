/**
 * Preview: migrations for the optional agent access in `@santi020k/auth-cloudflare`. This entry point can change in
 * a minor release until agent access is stable. Every change is listed in the upgrade guide.
 *
 * @experimental
 * @packageDocumentation
 */
import { agentMigrations, type AuthAgentMigrationComponent, requireAgentComponent } from "./agent-sql.js";
import { type AuthMigrationOptions, normalizeAuthTablePrefix } from "./tables.js";

export {
  AUTH_AGENT_ACCESS_TABLES,
  AUTH_AGENT_MIGRATION_COMPONENTS,
  type AuthAgentMigrationComponent,
} from "./agent-sql.js";

/** @experimental */
export interface AuthAgentMigrationOptions extends AuthMigrationOptions {
  component: AuthAgentMigrationComponent;
}

/**
 * Each item is a complete statement, including any trigger body with internal semicolons.
 *
 * @experimental
 */
export function generateAuthAgentMigrationStatements(options: AuthAgentMigrationOptions): readonly string[] {
  const prefix = normalizeAuthTablePrefix(options.tablePrefix);
  return agentMigrations[requireAgentComponent(options.component)](prefix);
}

/**
 * Returns one optional agent migration for the application to review and apply after the base schema.
 *
 * @experimental
 */
export function generateAuthAgentMigration(options: AuthAgentMigrationOptions): string {
  return generateAuthAgentMigrationStatements(options).join("\n\n") + "\n";
}
