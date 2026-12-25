-- T92n (#1042): who may use the setup wizard. A database of its own (teamwain-invites, EU): the public Worker reads it, so it never shares one with the administration.
-- The administration writes the invitations; the Worker only marks that one was accepted.
CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,                                      -- never read by the Worker
  code_hash TEXT NOT NULL UNIQUE CHECK (length(code_hash) = 43), -- SHA-256 (base64url) of the code; the code itself is stored nowhere
  created_at TEXT NOT NULL,                                 -- all times: ISO 8601 in UTC with milliseconds, so they compare as text
  expires_at TEXT NOT NULL,                                 -- until then it can be accepted; an accepted one does not expire
  github_id INTEGER,                                        -- the number of the GitHub account that accepted it (a login can change its owner)
  redeemed_at TEXT,
  revoked_at TEXT,
  CHECK ((github_id IS NULL) = (redeemed_at IS NULL))
);
-- One valid invitation per person, also when two are accepted at the same moment.
CREATE UNIQUE INDEX IF NOT EXISTS idx_invitations_person ON invitations (github_id) WHERE github_id IS NOT NULL AND revoked_at IS NULL;
