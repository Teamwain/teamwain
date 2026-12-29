-- The library of the company (T103d, #1203): its look, templates of outputs and what it knows. Everything lies in this database, in the account of the company; a file is cut into pieces because one row has a limit.
CREATE TABLE library (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shelf TEXT NOT NULL CHECK (shelf IN ('template', 'knowledge')),
  kind TEXT NOT NULL,        -- drawing, slides, document, table, email / rules, example, text
  name TEXT NOT NULL COLLATE NOCASE,
  current INTEGER,           -- id of the file in use; NULL = nothing whole has arrived yet
  main INTEGER NOT NULL DEFAULT 0 CHECK (main IN (0, 1)), -- the template an app gets when it asks only for the kind
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  UNIQUE (shelf, name)
);
CREATE TABLE library_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item INTEGER NOT NULL REFERENCES library (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  file TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  blanks TEXT NOT NULL DEFAULT '[]', -- names of the places to be filled in
  whole INTEGER NOT NULL DEFAULT 0 CHECK (whole IN (0, 1)),
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  UNIQUE (item, version)
);
CREATE TABLE library_bytes (
  file INTEGER NOT NULL REFERENCES library_files (id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (file, part)
);
-- One app may keep another version or another template of a kind; it is seen on the page of the app.
CREATE TABLE library_exceptions (
  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  item INTEGER NOT NULL REFERENCES library (id) ON DELETE CASCADE,
  PRIMARY KEY (aud, kind)
);
-- The look as it was before each change, so that an administrator can go back.
CREATE TABLE looks (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, value TEXT NOT NULL);
