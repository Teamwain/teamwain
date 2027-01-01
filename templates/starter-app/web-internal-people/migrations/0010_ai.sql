-- AI for the office and for the apps while they run (T103f, #1203). Off until an administrator switches it on. The key of the company is sealed (seal.mjs); neither the page nor an app ever gets it back.
CREATE TABLE ai_apps (
  aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE,
  allowed INTEGER NOT NULL DEFAULT 0 CHECK (allowed IN (0, 1)),
  monthly INTEGER NOT NULL DEFAULT 1000, -- questions in one month
  tokens INTEGER NOT NULL DEFAULT 2000000, -- and everything the questions and answers hold together
  secret INTEGER NOT NULL DEFAULT 0 CHECK (secret IN (0, 1)) -- an app with sensitive data may ask only when an administrator said so
);
CREATE TABLE ai_use (
  aud TEXT REFERENCES apps (aud) ON DELETE CASCADE, -- '' cannot be: NULL = the office itself
  month TEXT NOT NULL,
  asks INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX ai_use_app ON ai_use (COALESCE(aud, ''), month);
