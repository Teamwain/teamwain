-- A place to try a change of an app before it is approved (T201, #1412): a second app beside the live one, with a database of its own. It is in `apps` only because its lock needs a number; everything else leaves it out.
-- Its row goes only with `teamwain office trial --remove`: without it nobody would know which program and which database belong to the trial, so `aud` has no ON DELETE CASCADE.
CREATE TABLE trials (
  aud TEXT PRIMARY KEY REFERENCES apps (aud),
  live TEXT NOT NULL UNIQUE,    -- the number of the live app; no reference: when that one is removed, the trial stays for administrators, who can still remove it
  name TEXT NOT NULL UNIQUE,    -- its part of the address
  url TEXT NOT NULL,
  worker TEXT NOT NULL UNIQUE,  -- the lasting numbers of its program and its database: only these two may ever be deleted
  d1 TEXT NOT NULL UNIQUE,
  at TEXT NOT NULL
);
