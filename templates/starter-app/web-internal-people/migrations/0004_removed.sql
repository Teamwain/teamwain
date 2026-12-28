-- Recently removed people (T92k, #867): e-mail, role and apps, nothing more, so that a mistake can be taken back. Nobody gets in by these tables; how long they are kept: retention.mjs.
CREATE TABLE removed (
  email TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE TABLE removed_grants (
  email TEXT NOT NULL REFERENCES removed (email) ON DELETE CASCADE,
  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE, -- an app removed in the meantime does not come back
  PRIMARY KEY (email, aud)
);
