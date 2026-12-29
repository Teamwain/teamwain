-- Who is responsible for an app and who asks to be let in (T139, #1295). Nothing here lets anybody in or keeps anybody out: only `grants` does that, and this file does not touch it.
-- What stood in `cards.owner` was a free text. It stays there and is offered on the page of the app until an administrator saves who is responsible; then it is deleted.
CREATE TABLE owners (
  aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE,
  owner TEXT REFERENCES people (email) ON DELETE SET NULL,  -- NULL = "needs an owner"; until then the deputy decides, without a deputy an administrator
  deputy TEXT REFERENCES people (email) ON DELETE SET NULL,
  offered INTEGER NOT NULL DEFAULT 0 CHECK (offered IN (0, 1)), -- 1 = colleagues who may not enter see its name and what it is for, and may ask
  CHECK (owner <> deputy)
);
CREATE INDEX owners_owner ON owners (owner);
CREATE INDEX owners_deputy ON owners (deputy);
-- One row = one person who waits for one app, or who was refused lately. A number is never used again, so an old page cannot decide about a newer request.
CREATE TABLE requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE,
  email TEXT NOT NULL REFERENCES people (email) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'asked' CHECK (state IN ('asked', 'refused')),
  at TEXT NOT NULL,
  UNIQUE (aud, email)
);
-- Every question is in the history, written with it. The limit for a day counts these lines, so a question taken back counts too (requests.mjs).
CREATE TRIGGER request_asked AFTER INSERT ON requests
BEGIN INSERT INTO history (at, actor, action, app) SELECT NEW.at, NEW.email, 'ask-access', name FROM apps WHERE aud = NEW.aud; END;
-- Whoever was let in, here or on the page People, waits for nothing any more.
CREATE TRIGGER request_done AFTER INSERT ON grants
BEGIN DELETE FROM requests WHERE aud = NEW.aud AND email = NEW.email; END;
