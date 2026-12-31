-- Which apps are really used (T134, #1290). Off until an administrator switches it on. Nothing here comes from a person: no name, no print of one, no key, nothing that could be opened later. The rows are the same whoever opened the app.
CREATE TABLE usage (
  day TEXT NOT NULL,               -- the day in the company, no hour
  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE,
  opens INTEGER NOT NULL CHECK (opens > 0),
  PRIMARY KEY (aud, day)           -- the desk asks app by app, D1 charges for every row it reads
);
-- An app that fewer than five people may enter: its days would be the attendance of those few, so only the last month somebody opened it (`2026-12`).
CREATE TABLE usage_months (aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE, month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'));
-- Days when a gate that counts was running. The core asks for it by itself, so it says nothing about people; without it "nobody opened the app" is not said.
CREATE TABLE usage_alive (day TEXT PRIMARY KEY);
-- Since when an app is here; a table of its own, `apps` stays as it was. Apps from before: as the history says; NULL = longer than the history goes back.
CREATE TABLE app_since (aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE, at TEXT);
INSERT INTO app_since (aud, at) SELECT a.aud, (SELECT MAX(h.at) FROM history h WHERE h.action = 'add-app' AND h.app = a.name) FROM apps a;
CREATE TRIGGER app_added AFTER INSERT ON apps
BEGIN INSERT INTO app_since (aud, at) VALUES (NEW.aud, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
