-- The try of a stranger (T199, #1410): once a day every app is opened without a sign-in and has to refuse. One row for each app = how the last try ended; what an app answered is never read and never kept.
CREATE TABLE stranger (
  aud TEXT UNIQUE REFERENCES apps (aud) ON DELETE CASCADE,             -- an app behind our lock, or
  outside INTEGER UNIQUE REFERENCES outside_apps (id) ON DELETE CASCADE, -- one made elsewhere
  result TEXT NOT NULL CHECK (result IN ('refused', 'open', 'unknown')),
  at TEXT NOT NULL,
  dev TEXT NOT NULL DEFAULT '',     -- its addresses at *.workers.dev it was tried at, the newest first, with a space between them: an app that moved may still answer at the old one, without a lock
  open TEXT NOT NULL DEFAULT '',    -- the addresses that let a stranger in and have not refused since, with a space between them: a later "not known" does not end it
  open_at TEXT NOT NULL DEFAULT '', -- when one of them did so the last time
  sign_in TEXT NOT NULL DEFAULT '', -- the address where an administrator saw only a sign-in page; another address = nobody has said it
  CHECK ((aud IS NULL) <> (outside IS NULL))
);
