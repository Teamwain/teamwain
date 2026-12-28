-- The office (T103a, #1203): the card of every app, what waits for the administrator, and the settings of the company. The list of people stays as it was.
-- An app without a card works as before: it runs, and nobody has said yet how important it is.
CREATE TABLE cards (
  aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE,
  about TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT '',
  repo TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'normal' CHECK (level IN ('critical', 'normal', 'tool')),
  state TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('waiting', 'running', 'stopped')),
  sensitive INTEGER NOT NULL DEFAULT 0 CHECK (sensitive IN (0, 1)),
  sets TEXT NOT NULL DEFAULT '[]', -- the tables the app can offer to other apps: names and columns, never the data
  updated_at TEXT NOT NULL
);
-- What an administrator should know: every repair of a published app, an outage, a new wish. `kind` and `facts` choose the sentence, no ready text and no personal data here.
CREATE TABLE notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  aud TEXT REFERENCES apps (aud) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  facts TEXT NOT NULL DEFAULT '{}',
  urgent INTEGER NOT NULL DEFAULT 0 CHECK (urgent IN (0, 1)),
  mailed_at TEXT,
  seen_at TEXT
);
-- "Something does not work" and "I miss an app": one sentence of a colleague. It is only a text; work of an AI starts when an administrator says so.
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('problem', 'wish')),
  aud TEXT REFERENCES apps (aud) ON DELETE CASCADE,
  email TEXT NOT NULL,
  text TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'work', 'done', 'closed')),
  answer TEXT NOT NULL DEFAULT '',
  changed_at TEXT
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  at TEXT NOT NULL,
  actor TEXT NOT NULL
);
CREATE INDEX notices_new ON notices (seen_at, at);
CREATE INDEX messages_state ON messages (state, at);
