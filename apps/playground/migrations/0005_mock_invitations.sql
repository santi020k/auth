-- Playground-only delivery. The same transaction records the decision and its mock effect.
CREATE TABLE "playground_invitation" (
  "approvalId" TEXT PRIMARY KEY NOT NULL,
  "calendar" TEXT NOT NULL,
  "guest" TEXT NOT NULL,
  "startsAt" TEXT NOT NULL
);

CREATE TRIGGER "playground_send_invitation"
AFTER UPDATE OF "decision" ON "agentActionApproval"
WHEN OLD."decision" IS NULL AND NEW."decision" = 'approve' AND NEW."scope" = 'invitation:draft'
BEGIN
  INSERT INTO "playground_invitation" ("approvalId", "calendar", "guest", "startsAt")
  VALUES (NEW."id", json_extract(NEW."details", '$.calendar'), json_extract(NEW."details", '$.guest'), json_extract(NEW."details", '$.startsAt'));
END;
