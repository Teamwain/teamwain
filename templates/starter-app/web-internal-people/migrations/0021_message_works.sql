-- "Does it work now?" (T205, #1416): a repair is confirmed by the colleague who reported the fault. Only columns are added, the table and its states stay.
ALTER TABLE messages ADD COLUMN done_at TEXT; -- when an administrator said it was done; empty = from before this change, nobody is asked about it and it is not counted
ALTER TABLE messages ADD COLUMN works TEXT NOT NULL DEFAULT '' CHECK (works IN ('', 'yes')); -- "still not" is no value here: it opens the message again
ALTER TABLE messages ADD COLUMN again INTEGER NOT NULL DEFAULT 0; -- how many times the repair did not help
ALTER TABLE messages ADD COLUMN again_at TEXT NOT NULL DEFAULT '[]'; -- when: a JSON list of times, for the limit of a day
-- Every "done" is a new question; a second tap on "done" is not.
CREATE TRIGGER message_done AFTER UPDATE OF state ON messages WHEN NEW.state = 'done' AND OLD.state <> 'done' BEGIN
  UPDATE messages SET done_at = NEW.changed_at, works = '' WHERE id = NEW.id;
END;
-- Repairs whose message was deleted since (its author left, or it was too old): two numbers for an app, no person and no text.
CREATE TABLE fixes (
  aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE,
  done INTEGER NOT NULL,
  confirmed INTEGER NOT NULL
);
CREATE TRIGGER message_counted AFTER DELETE ON messages WHEN OLD.kind = 'problem' AND OLD.state = 'done' AND OLD.done_at IS NOT NULL BEGIN
  INSERT INTO fixes (aud, done, confirmed) SELECT aud, 1, OLD.works = 'yes' FROM apps WHERE aud = OLD.aud
    ON CONFLICT (aud) DO UPDATE SET done = done + 1, confirmed = confirmed + excluded.confirmed;
END;
