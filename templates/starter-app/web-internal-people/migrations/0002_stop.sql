-- "Close all apps for people" (T92j, #866). One row only; without it the apps count as closed (people.mjs).
CREATE TABLE stop (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  closed INTEGER NOT NULL CHECK (closed IN (0, 1)),
  actor TEXT,
  at TEXT
);
INSERT INTO stop (id, closed) VALUES (1, 0);
