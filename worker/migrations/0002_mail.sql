-- T92o (#1043): what happened to the e-mail of an invitation, and one valid invitation per address.
ALTER TABLE invitations ADD COLUMN lang TEXT NOT NULL DEFAULT 'en'; -- language of the e-mail
ALTER TABLE invitations ADD COLUMN mail TEXT NOT NULL DEFAULT 'sending' CHECK (mail IN ('sending', 'sent', 'failed')); -- `sending` that stays = nobody knows whether it left
ALTER TABLE invitations ADD COLUMN mail_why TEXT; -- a fixed word of site/src/email/invite.mjs
ALTER TABLE invitations ADD COLUMN mail_at TEXT; -- when the last sending began
ALTER TABLE invitations ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1; -- grows with every new link; a second click carries the old number and does nothing
-- Two clicks on "invite" make one invitation.
CREATE UNIQUE INDEX IF NOT EXISTS idx_invitations_email ON invitations (email) WHERE revoked_at IS NULL;
