-- What an app does by itself (T171, #1373): when the office starts a job of an app and who gets the result. What the app wrote is sent and never kept here.
CREATE TABLE app_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE,
  job TEXT NOT NULL,                                                 -- its id in the app
  title TEXT NOT NULL,
  day INTEGER NOT NULL DEFAULT 1 CHECK (day BETWEEN 0 AND 7),        -- 0 = every day, 1 = Monday … 7 = Sunday
  hour INTEGER NOT NULL DEFAULT 7 CHECK (hour BETWEEN 0 AND 23),     -- on the clock of the company
  is_on INTEGER NOT NULL DEFAULT 0 CHECK (is_on IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,                                -- goes up with every change of the title and of the people
  tried INTEGER NOT NULL DEFAULT 0,                                  -- the version an administrator saw in a dry run; only that one can be switched on
  next_at TEXT,
  last_at TEXT,
  result TEXT NOT NULL DEFAULT '' CHECK (result IN ('', 'started', 'sent', 'some', 'nothing', 'held', 'missed', 'lost', 'nobody', 'no-mail', 'no-way-in', 'unreached', 'bad-jobs', 'gone', 'changed', 'failed', 'bad-result', 'too-late')),
  fails INTEGER NOT NULL DEFAULT 0,
  UNIQUE (aud, job),
  CHECK ((is_on = 1) = (next_at IS NOT NULL))
);
CREATE TABLE app_job_people (
  job_id INTEGER NOT NULL REFERENCES app_jobs (id) ON DELETE CASCADE,
  email TEXT NOT NULL REFERENCES people (email) ON DELETE CASCADE,
  PRIMARY KEY (job_id, email)
);
CREATE INDEX app_job_people_email ON app_job_people (email);
-- Whoever may no longer enter the app gets nothing from it, and being let in again later does not bring them back here.
CREATE TRIGGER app_job_left AFTER DELETE ON grants BEGIN
  DELETE FROM app_job_people WHERE email = OLD.email AND job_id IN (SELECT id FROM app_jobs WHERE aud = OLD.aud);
END;
CREATE TRIGGER app_job_more AFTER INSERT ON app_job_people BEGIN UPDATE app_jobs SET version = version + 1 WHERE id = NEW.job_id; END;
CREATE TRIGGER app_job_less AFTER DELETE ON app_job_people BEGIN UPDATE app_jobs SET version = version + 1 WHERE id = OLD.job_id; END;
