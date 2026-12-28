-- Copies of data and the way back (T103c, #1203). The copies themselves lie in the storage of the company (R2), here is only what is known about them.
CREATE TABLE databases (
  aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE,
  id TEXT NOT NULL UNIQUE  -- number of the D1 database of the app
);
CREATE TABLE backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aud TEXT REFERENCES apps (aud) ON DELETE CASCADE, -- NULL = the database of the office itself
  at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('running', 'ok', 'failed')),
  mark TEXT NOT NULL DEFAULT '',  -- where Cloudflare is with the export
  key TEXT NOT NULL DEFAULT '',   -- name of the file in the storage
  size INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  pulled_at TEXT                  -- when the server of the company took it
);
CREATE INDEX backups_app ON backups (aud, at);
-- Each time data were taken back: what it was before, so that it can be undone.
CREATE TABLE returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  to_time TEXT NOT NULL,
  before TEXT NOT NULL,  -- the state just before, as Cloudflare names it
  undone_at TEXT
);
