-- Apps that take data from another app or from a file of the company (T103e, #1203). Off until an administrator allows each connection; only reading, only the columns that were allowed.
-- What an app offers is copied here only while somebody may read it, so stopping a connection stops it at once and no app ever touches the database of another one.
CREATE TABLE sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,              -- the suite it comes from (office/sources.mjs SUITES); no list here, a table cannot learn a new one without being made again
  what TEXT NOT NULL DEFAULT 'table' CHECK (what IN ('table', 'files', 'list')), -- a sheet, one file or a folder of them, a list of SharePoint
  name TEXT NOT NULL,
  place TEXT NOT NULL,             -- where it is: numbers of the drive and the file, or of the site and the list, no key
  sheet TEXT NOT NULL DEFAULT '',
  names TEXT NOT NULL DEFAULT '',  -- the columns an administrator confirmed (JSON); '' = nobody did, and nothing of the file is offered to anybody
  keys TEXT NOT NULL DEFAULT '',   -- only for a list: which column of SharePoint stands behind each confirmed name (JSON); names there can be swapped, these cannot
  top INTEGER NOT NULL DEFAULT 0,  -- -1 = the file has no names of columns, letters stand for them
  sensitive INTEGER NOT NULL DEFAULT 0 CHECK (sensitive IN (0, 1)),
  mark TEXT NOT NULL DEFAULT '',   -- the version that was read last
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'ok', 'lost', 'broken')),
  why TEXT NOT NULL DEFAULT '',    -- 'many' = there is more in it than we read, 'big' = the file is too big, 'closed' = nobody may download it
  checked_at TEXT,                 -- when it was read well for the last time
  tried_at TEXT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL
);
CREATE TABLE sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aud TEXT REFERENCES apps (aud) ON DELETE CASCADE,
  source INTEGER REFERENCES sources (id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  columns TEXT NOT NULL,
  rows INTEGER,                    -- NULL = nothing was copied yet
  at TEXT NOT NULL,
  CHECK ((aud IS NULL) <> (source IS NULL))
);
CREATE UNIQUE INDEX sets_app ON sets (aud, name) WHERE aud IS NOT NULL;
CREATE UNIQUE INDEX sets_source ON sets (source) WHERE source IS NOT NULL;
CREATE TABLE set_rows (
  set_id INTEGER NOT NULL REFERENCES sets (id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (set_id, part)
);
CREATE TABLE links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE,
  set_id INTEGER NOT NULL REFERENCES sets (id) ON DELETE CASCADE,
  columns TEXT NOT NULL,
  why TEXT NOT NULL DEFAULT '',
  from_ai INTEGER NOT NULL DEFAULT 0 CHECK (from_ai IN (0, 1)),
  state TEXT NOT NULL CHECK (state IN ('asked', 'allowed', 'refused')),
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  UNIQUE (aud, set_id)
);
-- The office proves who it is to Microsoft with a key of its own, so there is no password that could leak or run out. Not the key of the gate.
CREATE TABLE office_key (id INTEGER PRIMARY KEY CHECK (id = 1), public_jwk TEXT NOT NULL, private_jwk TEXT NOT NULL); -- the private part is sealed (office/seal.mjs)
-- A sign-in at Microsoft that has just started: lives for minutes, holds no token.
CREATE TABLE sign_ins (state TEXT PRIMARY KEY, verifier TEXT NOT NULL, wants TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL);
