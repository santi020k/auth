-- Remove connector grants when their approving browser session is deleted.
CREATE TRIGGER "agentSessionRevokeGrants"
BEFORE DELETE ON "session"
BEGIN
  DELETE FROM "oauthAccessToken" WHERE "sessionId" = OLD."id";
  DELETE FROM "oauthRefreshToken" WHERE "sessionId" = OLD."id";
END;

-- Earlier schema detached grants when the session was deleted.
DELETE FROM "oauthAccessToken" WHERE "sessionId" IS NULL;
DELETE FROM "oauthRefreshToken" WHERE "sessionId" IS NULL;
