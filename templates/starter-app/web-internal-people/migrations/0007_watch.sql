-- Watching the apps (T103b, #1203): what the last check said. One row for each app; what happened stays in `notices`.
CREATE TABLE health (
  aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('ok', 'bad', 'unknown')),
  since TEXT NOT NULL,       -- since when it is so
  checked_at TEXT NOT NULL,
  fails INTEGER NOT NULL DEFAULT 0,
  version TEXT NOT NULL DEFAULT '',
  deployed_at TEXT NOT NULL DEFAULT ''
);
