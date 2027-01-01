-- Websites an administrator has checked (T104, #1228): the AI that builds the apps reads them without asking. Only names; whoever added one stands next to it and in the history.
CREATE TABLE sites (
  site TEXT PRIMARY KEY,           -- `docs.example.com`, or `*.example.com` = everything under it (core/sites/sites.mjs)
  why TEXT NOT NULL DEFAULT '',    -- what it is for, in the words of the administrator
  at TEXT NOT NULL,
  actor TEXT NOT NULL
);
