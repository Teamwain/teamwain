-- Which apps the AI of an employee may ask (T209, #1420). A row = switched on, no row = off, so every app is off until somebody switches it on. It goes with the app and does not come back with it.
-- Written by `teamwain office ask` and by the page of an app at the desk (src/office/parts/ask.mjs). Who asked and what is stored nowhere.
CREATE TABLE asking (aud TEXT PRIMARY KEY REFERENCES apps (aud) ON DELETE CASCADE, at TEXT NOT NULL);
