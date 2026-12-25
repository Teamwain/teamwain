-- The role "creator" (T92l, #868). SQLite cannot change a CHECK, so `people` is made again. In the apps a creator is an ordinary user (mayEnter never asks for the role).
-- D1 runs the file as one transaction and refuses BEGIN / COMMIT here; it also keeps foreign keys on. Dropping `people` would therefore delete every access with it
-- (ON DELETE CASCADE): the accesses move to a new table first, the old one goes first. RENAME rewrites the reference to `people`.
CREATE TABLE people_new (
  email TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin', 'creator', 'user')),
  added_at TEXT NOT NULL
);
INSERT INTO people_new (email, role, added_at) SELECT email, role, added_at FROM people;
CREATE TABLE grants_new (
  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE,
  email TEXT NOT NULL REFERENCES people_new (email) ON DELETE CASCADE,
  PRIMARY KEY (aud, email)
);
INSERT INTO grants_new (aud, email) SELECT aud, email FROM grants;
DROP TABLE grants;
DROP TABLE people;
ALTER TABLE people_new RENAME TO people;
ALTER TABLE grants_new RENAME TO grants;
-- The triggers went with the old table. The same as in 0001: the last administrator stays.
CREATE TRIGGER last_admin_delete BEFORE DELETE ON people
WHEN OLD.role = 'admin' AND (SELECT COUNT(*) FROM people WHERE role = 'admin') < 2
BEGIN SELECT RAISE(ABORT, 'last-admin'); END;
CREATE TRIGGER last_admin_demote BEFORE UPDATE ON people
WHEN OLD.role = 'admin' AND NEW.role <> 'admin' AND (SELECT COUNT(*) FROM people WHERE role = 'admin') < 2
BEGIN SELECT RAISE(ABORT, 'last-admin'); END;
