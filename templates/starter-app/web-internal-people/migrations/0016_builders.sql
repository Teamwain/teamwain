-- Who builds an app (T150, #1336): a word for an AI, `own` = a model of the company, `person` = a person without an AI. No row = nobody has said it, '' = an administrator chose "not known"; the pages say "not known" for both.
-- A table of its own, `cards` stays as it was, so an office before this change reads its cards as before.
CREATE TABLE builders (aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE, builder TEXT NOT NULL);
