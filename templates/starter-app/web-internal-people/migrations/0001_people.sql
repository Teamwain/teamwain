-- The company's list of people (T84b, #811).
CREATE TABLE people (
  email TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  added_at TEXT NOT NULL
);
CREATE TABLE apps (
  aud TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE -- the page and the history know an app by its name only
);
CREATE TABLE grants (
  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE,
  email TEXT NOT NULL REFERENCES people (email) ON DELETE CASCADE,
  PRIMARY KEY (aud, email)
);
CREATE TABLE history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  person TEXT,
  app TEXT
);
-- One row only: two first starts at once cannot make two keys.
CREATE TABLE signing_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  private_jwk TEXT NOT NULL
);
-- The last administrator stays, also when two administrators remove each other at the same moment.
CREATE TRIGGER last_admin_delete BEFORE DELETE ON people
WHEN OLD.role = 'admin' AND (SELECT COUNT(*) FROM people WHERE role = 'admin') < 2
BEGIN SELECT RAISE(ABORT, 'last-admin'); END;
CREATE TRIGGER last_admin_demote BEFORE UPDATE ON people
WHEN OLD.role = 'admin' AND NEW.role <> 'admin' AND (SELECT COUNT(*) FROM people WHERE role = 'admin') < 2
BEGIN SELECT RAISE(ABORT, 'last-admin'); END;
