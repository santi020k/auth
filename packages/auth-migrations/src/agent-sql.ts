// Internal: the public entry point is `./agent.ts`, exported as `@santi020k/auth-migrations/agent`.
// Keep the SQL templates in sync with the reviewed playground migrations.
// The caller validates the prefix before substituting it into quoted identifiers.

/**
 * Tables the optional agent access in `@santi020k/auth-cloudflare` adds under the same prefix. Their
 * migrations stay app-owned and outside the versioned base schema; the compatibility check only stops
 * reporting them as unexpected.
 */
export const AUTH_AGENT_ACCESS_TABLES = [
  "oauthClient",
  "oauthResource",
  "oauthClientResource",
  "oauthRefreshToken",
  "oauthAccessToken",
  "oauthConsent",
  "oauthClientAssertion",
  "agentGrantGeneration",
  "agentActionApproval",
] as const;

export const AUTH_AGENT_MIGRATION_COMPONENTS = ["access", "session-revocation", "action-approvals"] as const;

export type AuthAgentMigrationComponent = (typeof AUTH_AGENT_MIGRATION_COMPONENTS)[number];

export const agentMigrations: Record<AuthAgentMigrationComponent, (prefix: string) => readonly string[]> = {
  access: (prefix: string): readonly string[] => [
    `CREATE TABLE "${prefix}oauthClient" (
  "id" text not null primary key,
  "clientId" text not null unique,
  "clientSecret" text,
  "clientDiscoveryId" text,
  "disabled" integer,
  "skipConsent" integer,
  "enableEndSession" integer,
  "subjectType" text,
  "scopes" text,
  "clientCredentialsScopes" text,
  "userId" text references "${prefix}user" ("id") on delete cascade,
  "createdAt" date,
  "updatedAt" date,
  "name" text,
  "uri" text,
  "icon" text,
  "contacts" text,
  "tos" text,
  "policy" text,
  "softwareId" text,
  "softwareVersion" text,
  "softwareStatement" text,
  "redirectUris" text not null,
  "postLogoutRedirectUris" text,
  "backchannelLogoutUri" text,
  "backchannelLogoutSessionRequired" integer,
  "tokenEndpointAuthMethod" text,
  "applicationType" text,
  "jwks" text,
  "jwksUri" text,
  "grantTypes" text,
  "responseTypes" text,
  "requirePKCE" integer,
  "dpopBoundAccessTokens" integer,
  "referenceId" text,
  "metadata" text
);`,
    `CREATE TABLE "${prefix}oauthResource" (
  "id" text not null primary key,
  "identifier" text not null unique,
  "name" text not null,
  "accessTokenTtl" integer,
  "refreshTokenTtl" integer,
  "signingAlgorithm" text,
  "signingKeyId" text,
  "allowedScopes" text,
  "customClaims" text,
  "dpopBoundAccessTokensRequired" integer,
  "disabled" integer,
  "createdAt" date,
  "updatedAt" date,
  "policyVersion" integer,
  "metadata" text
);`,
    `CREATE TABLE "${prefix}oauthClientResource" (
  "id" text not null primary key,
  "clientId" text not null references "${prefix}oauthClient" ("clientId") on delete cascade,
  "resourceId" text not null references "${prefix}oauthResource" ("identifier") on delete cascade,
  "metadata" text,
  "createdAt" date
);`,
    `CREATE TABLE "${prefix}oauthRefreshToken" (
  "id" text not null primary key,
  "token" text not null unique,
  "clientId" text not null references "${prefix}oauthClient" ("clientId") on delete cascade,
  "sessionId" text references "${prefix}session" ("id") on delete set null,
  "userId" text not null references "${prefix}user" ("id") on delete cascade,
  "referenceId" text,
  "authorizationCodeId" text,
  "resources" text,
  "requestedUserInfoClaims" text,
  "expiresAt" date not null,
  "createdAt" date not null,
  "revoked" date,
  "rotatedAt" date,
  "rotationReplayResponse" text,
  "rotationReplayExpiresAt" date,
  "authTime" date,
  "confirmation" text,
  "scopes" text not null
);`,
    `CREATE TABLE "${prefix}oauthAccessToken" (
  "id" text not null primary key,
  "token" text not null unique,
  "clientId" text not null references "${prefix}oauthClient" ("clientId") on delete cascade,
  "sessionId" text references "${prefix}session" ("id") on delete set null,
  "userId" text references "${prefix}user" ("id") on delete cascade,
  "referenceId" text,
  "authorizationCodeId" text,
  "resources" text,
  "requestedUserInfoClaims" text,
  "refreshId" text references "${prefix}oauthRefreshToken" ("id") on delete cascade,
  "expiresAt" date not null,
  "createdAt" date not null,
  "revoked" date,
  "confirmation" text,
  "scopes" text not null
);`,
    `CREATE TABLE "${prefix}oauthConsent" (
  "id" text not null primary key,
  "clientId" text not null references "${prefix}oauthClient" ("clientId") on delete cascade,
  "userId" text references "${prefix}user" ("id") on delete cascade,
  "referenceId" text,
  "resources" text,
  "requestedUserInfoClaims" text,
  "scopes" text not null,
  "createdAt" date not null,
  "updatedAt" date not null
);`,
    `CREATE TABLE "${prefix}oauthClientAssertion" (
  "id" text not null primary key,
  "expiresAt" date not null
);`,
    `create index "${prefix}oauthClient_userId_idx" on "${prefix}oauthClient" ("userId");`,
    `create index "${prefix}oauthClientResource_clientId_idx" on "${prefix}oauthClientResource" ("clientId");`,
    `create index "${prefix}oauthClientResource_resourceId_idx" on "${prefix}oauthClientResource" ("resourceId");`,
    `create index "${prefix}oauthRefreshToken_clientId_idx" on "${prefix}oauthRefreshToken" ("clientId");`,
    `create index "${prefix}oauthRefreshToken_sessionId_idx" on "${prefix}oauthRefreshToken" ("sessionId");`,
    `create index "${prefix}oauthRefreshToken_userId_idx" on "${prefix}oauthRefreshToken" ("userId");`,
    `create index "${prefix}oauthRefreshToken_authorizationCodeId_idx" on "${prefix}oauthRefreshToken" ("authorizationCodeId");`,
    `create index "${prefix}oauthAccessToken_clientId_idx" on "${prefix}oauthAccessToken" ("clientId");`,
    `create index "${prefix}oauthAccessToken_sessionId_idx" on "${prefix}oauthAccessToken" ("sessionId");`,
    `create index "${prefix}oauthAccessToken_userId_idx" on "${prefix}oauthAccessToken" ("userId");`,
    `create index "${prefix}oauthAccessToken_authorizationCodeId_idx" on "${prefix}oauthAccessToken" ("authorizationCodeId");`,
    `create index "${prefix}oauthAccessToken_refreshId_idx" on "${prefix}oauthAccessToken" ("refreshId");`,
    `create index "${prefix}oauthConsent_clientId_idx" on "${prefix}oauthConsent" ("clientId");`,
    `create index "${prefix}oauthConsent_userId_idx" on "${prefix}oauthConsent" ("userId");`,
    `create unique index "${prefix}oauthClientResource_clientId_resourceId_uidx" on "${prefix}oauthClientResource" ("clientId", "resourceId");`,
    `CREATE TABLE "${prefix}agentGrantGeneration" (
  "userId" TEXT PRIMARY KEY NOT NULL REFERENCES "${prefix}user"("id") ON DELETE CASCADE,
  "generation" TEXT NOT NULL
);`,
  ],

  "session-revocation": (prefix: string): readonly string[] => [
    `CREATE TRIGGER "${prefix}agentSessionRevokeGrants"
BEFORE DELETE ON "${prefix}session"
BEGIN
  DELETE FROM "${prefix}oauthAccessToken" WHERE "sessionId" = OLD."id";
  DELETE FROM "${prefix}oauthRefreshToken" WHERE "sessionId" = OLD."id";
END;`,
  ],

  "action-approvals": (prefix: string): readonly string[] => [
    `CREATE TABLE "${prefix}agentActionApproval" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "tokenId" TEXT NOT NULL REFERENCES "${prefix}oauthAccessToken"("id") ON DELETE CASCADE,
  "clientId" TEXT NOT NULL,
  "resource" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "details" TEXT NOT NULL,
  "expiresAt" INTEGER NOT NULL,
  "decision" TEXT CHECK ("decision" IN ('approve', 'deny'))
);`,
    `CREATE INDEX "${prefix}agentActionApproval_expiresAt_idx" ON "${prefix}agentActionApproval" ("expiresAt");`,
    `CREATE INDEX "${prefix}agentActionApproval_tokenId_idx" ON "${prefix}agentActionApproval" ("tokenId");`,
  ],
};

export function requireAgentComponent(value: unknown): AuthAgentMigrationComponent {
  const component = AUTH_AGENT_MIGRATION_COMPONENTS.find((candidate) => candidate === value);
  if (component === undefined) throw new Error("auth_migration_agent_component_invalid");
  return component;
}
