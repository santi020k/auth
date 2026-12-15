-- Optional one-time action approvals. Apply after the OAuth migration.
CREATE TABLE "agentActionApproval" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "tokenId" TEXT NOT NULL REFERENCES "oauthAccessToken"("id") ON DELETE CASCADE,
  "clientId" TEXT NOT NULL,
  "resource" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "details" TEXT NOT NULL,
  "expiresAt" INTEGER NOT NULL,
  "decision" TEXT CHECK ("decision" IN ('approve', 'deny'))
);
CREATE INDEX "agentActionApproval_expiresAt_idx" ON "agentActionApproval" ("expiresAt");
CREATE INDEX "agentActionApproval_tokenId_idx" ON "agentActionApproval" ("tokenId");
