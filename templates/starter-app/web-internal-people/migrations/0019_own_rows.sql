-- Everybody gets only their own rows (T189, #1395). `own` = the column with the e-mail of the person a row belongs to; '' = everybody whom the app lets in may get every row, as before.
ALTER TABLE links ADD COLUMN own TEXT NOT NULL DEFAULT '';
-- The names of columns that stand in the file more than once (JSON). Nobody knows which one is meant, so such a column never says whose a row is. NULL = the file has not been read since we look for it; choosing "everybody only their own" has it read again (`rowsSet`).
ALTER TABLE sets ADD COLUMN twice TEXT;
-- Who gets every row of such a connection. Whoever leaves the list of people leaves this one too, and coming back does not bring them here.
CREATE TABLE link_all (
  link_id INTEGER NOT NULL REFERENCES links (id) ON DELETE CASCADE,
  email TEXT NOT NULL REFERENCES people (email) ON DELETE CASCADE,
  PRIMARY KEY (link_id, email)
);
CREATE INDEX link_all_email ON link_all (email);
-- Nor does it outlive the access to the app: whoever is let in again later is let in as everybody else.
CREATE TRIGGER link_all_left AFTER DELETE ON grants BEGIN
  DELETE FROM link_all WHERE email = OLD.email AND link_id IN (SELECT id FROM links WHERE aud = OLD.aud);
END;
