-- T92q (#1048): where invited people get stuck. Only fixed words, times and counts: never a text of a person, a name of a project, an e-mail or an IP address (a test goes through every column).
-- Whoever deletes an invitation deletes its rows too; after 12 months the Worker adds them up into the two tables of totals and deletes them (worker/src/steps-cron.mjs).
CREATE TABLE IF NOT EXISTS steps (
  invitation_id TEXT NOT NULL REFERENCES invitations (id) ON DELETE CASCADE,
  step TEXT NOT NULL CHECK (step IN ('signin', 'project', 'install', 'idea', 'ai', 'draft', 'approval', 'deploy')),
  reached_at TEXT,                                          -- when it was reached for the first time; NULL = only an error so far
  error TEXT CHECK (length(error) <= 40 AND error NOT GLOB '*[^a-z-]*'), -- the last error on the way to it, a word of ERRORS in worker/src/steps.mjs
  app TEXT CHECK (app IN ('web', 'app', 'tool')),           -- only at the step `project`
  ai TEXT CHECK (ai IN ('claude', 'codex', 'copilot')),     -- only at the step `project`
  PRIMARY KEY (invitation_id, step)
);
CREATE TABLE IF NOT EXISTS weekly_changes (
  invitation_id TEXT NOT NULL REFERENCES invitations (id) ON DELETE CASCADE,
  week TEXT NOT NULL,                                       -- its Monday (UTC), YYYY-MM-DD
  approved INTEGER NOT NULL,
  returned INTEGER NOT NULL,
  PRIMARY KEY (invitation_id, week)
);
CREATE TABLE IF NOT EXISTS step_totals (
  step TEXT NOT NULL,
  app TEXT NOT NULL,                                        -- '' = unknown
  ai TEXT NOT NULL,
  people INTEGER NOT NULL,
  PRIMARY KEY (step, app, ai)
);
CREATE TABLE IF NOT EXISTS weekly_totals (week TEXT PRIMARY KEY, approved INTEGER NOT NULL, returned INTEGER NOT NULL);
ALTER TABLE invitations ADD COLUMN checked_at TEXT; -- when the regular check last looked at the project of this person
