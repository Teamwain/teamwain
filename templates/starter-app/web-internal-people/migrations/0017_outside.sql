-- Apps that were made somewhere else and are not behind our lock (T169, #1371): only a list, so that IT knows about them. A table of its own on purpose: from `apps` come the lock, the watching, the connections and the desk of colleagues.
CREATE TABLE outside_apps (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- never used again, so an old page cannot change a newer entry
  name TEXT NOT NULL UNIQUE COLLATE NOCASE, -- the history knows it by its name only
  about TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',         -- https only (`safeUrl`), '' = nobody has written it down
  owner TEXT REFERENCES people (email) ON DELETE SET NULL, -- NULL = nobody, as in `owners`
  sensitive TEXT NOT NULL DEFAULT 'unknown' CHECK (sensitive IN ('yes', 'no', 'unknown')),
  built TEXT NOT NULL DEFAULT '',       -- what it is made with, in the words of the administrator
  note TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  saved_by TEXT REFERENCES people (email) ON DELETE SET NULL -- goes with the person at once; who did what stays in the history for its period
);
CREATE INDEX outside_owner ON outside_apps (owner);
CREATE INDEX outside_saved_by ON outside_apps (saved_by);
