-- T106 (#1232): what was marked as sensitive stays marked when it is removed and comes back: whoever read it has a copy. `thing` = the number of an app, or a suite and the place of a file in it; `sheet` = which sheet of the file (empty = the first one). Only an administrator takes the mark off, on the page of the app or of the file.
CREATE TABLE marked (thing TEXT NOT NULL, sheet TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, PRIMARY KEY (thing, sheet));
-- A name the app was allowed leads to another column than before, so it waits for an administrator again. A mark of its own: the reason the app gave stays, and everybody reads it in their language.
ALTER TABLE links ADD COLUMN moved INTEGER NOT NULL DEFAULT 0 CHECK (moved IN (0, 1));
