// Mirror the optional app-owned migrations without loading the OAuth provider or a migration generator.
export interface AgentForeignKey {
  column: string;
  referencesTable: string;
  referencesColumn: string;
  onDelete: "CASCADE" | "SET NULL";
}

interface AgentTable {
  columns: readonly string[];
  foreignKeys?: readonly AgentForeignKey[];
  indexed?: readonly string[];
  primaryKey?: string;
  unique?: readonly string[];
}

export function resolveAgentSchema(prefix: string, actionApprovals: boolean) {
  function reference(
    column: string,
    target: string,
    referencesColumn = "id",
    onDelete: AgentForeignKey["onDelete"] = "CASCADE",
  ): AgentForeignKey {
    return { column, onDelete, referencesColumn, referencesTable: prefix + target };
  }

  function table(key: string, spec: AgentTable) {
    const name = prefix + key;
    const indexes = (spec.indexed ?? []).map((column) => ({
      columns: [column],
      name: `${name}_${column}_idx`,
      unique: false,
    }));
    if (spec.unique && spec.unique.length > 1) {
      indexes.push({ columns: [...spec.unique], name: `${name}_${spec.unique.join("_")}_uidx`, unique: true });
    }
    return {
      name,
      columns: spec.columns,
      foreignKeys: spec.foreignKeys ?? [],
      indexes,
      primaryKey: [spec.primaryKey ?? "id"],
      uniqueConstraints: spec.unique ? [spec.unique] : [],
    };
  }

  const user = reference("userId", "user");
  const client = reference("clientId", "oauthClient", "clientId");
  const session = reference("sessionId", "session", "id", "SET NULL");
  const tokenIndexes = ["clientId", "sessionId", "userId", "authorizationCodeId"];
  const tokenColumns = [
    "id",
    "token",
    "clientId",
    "sessionId",
    "userId",
    "referenceId",
    "authorizationCodeId",
    "resources",
    "requestedUserInfoClaims",
    "expiresAt",
    "createdAt",
    "revoked",
    "confirmation",
    "scopes",
  ];
  const tables = [
    table("oauthClient", {
      columns: [
        "id",
        "clientId",
        "clientSecret",
        "clientDiscoveryId",
        "disabled",
        "skipConsent",
        "enableEndSession",
        "subjectType",
        "scopes",
        "clientCredentialsScopes",
        "userId",
        "createdAt",
        "updatedAt",
        "name",
        "uri",
        "icon",
        "contacts",
        "tos",
        "policy",
        "softwareId",
        "softwareVersion",
        "softwareStatement",
        "redirectUris",
        "postLogoutRedirectUris",
        "backchannelLogoutUri",
        "backchannelLogoutSessionRequired",
        "tokenEndpointAuthMethod",
        "applicationType",
        "jwks",
        "jwksUri",
        "grantTypes",
        "responseTypes",
        "requirePKCE",
        "dpopBoundAccessTokens",
        "referenceId",
        "metadata",
      ],
      foreignKeys: [user],
      indexed: ["userId"],
      unique: ["clientId"],
    }),
    table("oauthResource", {
      columns: [
        "id",
        "identifier",
        "name",
        "accessTokenTtl",
        "refreshTokenTtl",
        "signingAlgorithm",
        "signingKeyId",
        "allowedScopes",
        "customClaims",
        "dpopBoundAccessTokensRequired",
        "disabled",
        "createdAt",
        "updatedAt",
        "policyVersion",
        "metadata",
      ],
      unique: ["identifier"],
    }),
    table("oauthClientResource", {
      columns: ["id", "clientId", "resourceId", "metadata", "createdAt"],
      foreignKeys: [client, reference("resourceId", "oauthResource", "identifier")],
      indexed: ["clientId", "resourceId"],
      unique: ["clientId", "resourceId"],
    }),
    table("oauthRefreshToken", {
      columns: [...tokenColumns, "rotatedAt", "rotationReplayResponse", "rotationReplayExpiresAt", "authTime"],
      foreignKeys: [client, session, user],
      indexed: tokenIndexes,
      unique: ["token"],
    }),
    table("oauthAccessToken", {
      columns: [...tokenColumns, "refreshId"],
      foreignKeys: [client, session, user, reference("refreshId", "oauthRefreshToken")],
      indexed: [...tokenIndexes, "refreshId"],
      unique: ["token"],
    }),
    table("oauthConsent", {
      columns: [
        "id",
        "clientId",
        "userId",
        "referenceId",
        "resources",
        "requestedUserInfoClaims",
        "scopes",
        "createdAt",
        "updatedAt",
      ],
      foreignKeys: [client, user],
      indexed: ["clientId", "userId"],
    }),
    table("oauthClientAssertion", { columns: ["id", "expiresAt"] }),
    table("agentGrantGeneration", {
      columns: ["userId", "generation"],
      foreignKeys: [user],
      primaryKey: "userId",
    }),
  ];
  if (actionApprovals) {
    tables.push(
      table("agentActionApproval", {
        columns: ["id", "tokenId", "clientId", "resource", "scope", "details", "expiresAt", "decision"],
        foreignKeys: [reference("tokenId", "oauthAccessToken")],
        indexed: ["expiresAt", "tokenId"],
      }),
    );
  }
  return { tables, trigger: prefix + "agentSessionRevokeGrants" };
}
