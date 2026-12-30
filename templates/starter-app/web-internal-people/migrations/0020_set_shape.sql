-- What a table that apps read looks like (T191, #1397), so that the office notices when it suddenly looks wrong. Only counts and shares next to the names of the columns, never a value from the table.
-- A shape = {"rows": 1200, "columns": [["Price", 0.01, 0.99]]}: the share of empty cells, and how many of the filled ones are numbers.
CREATE TABLE set_shape (
  set_id INTEGER PRIMARY KEY REFERENCES sets (id) ON DELETE CASCADE,
  good TEXT NOT NULL,                -- the last shape that looked right, or that an administrator said is right
  good_at TEXT NOT NULL,
  now TEXT NOT NULL,                 -- the shape of what the apps get now
  odd TEXT NOT NULL DEFAULT '',      -- what is strange about it (JSON: which rule and which column); '' = nothing
  changed_at TEXT NOT NULL,          -- when the content changed for the last time
  gaps TEXT NOT NULL DEFAULT '[]',   -- days between the last changes (JSON)
  still_at TEXT NOT NULL DEFAULT ''  -- when an administrator heard that it has not changed for long; '' = not since the last change
);
