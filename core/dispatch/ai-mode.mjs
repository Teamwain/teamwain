// T50d (#529): how the AI is connected. `ai.mode` of teamwain.config.json: absent / `routines-api` = the classic Routine started by the Dispatcher (API trigger), `chat-task` = an hourly task made from a chat
// ("Finish with Claude") that picks the work from the queue itself. ONE source of the flag, the files and the first-run signal, shared by the checklist, the tick workflow, the ack workflow and (T50c) the doctor.
// Pure: no file, no network. Backward compatible: a config without `ai` behaves exactly as before.

export const AI_MODES = Object.freeze(['routines-api', 'chat-task']);
export const AI_MODE_CHAT_TASK = 'chat-task';

/** True when the project's AI is the hourly chat task. Anything else (no `ai`, `routines-api`) = the old behaviour. */
export const isChatTaskMode = (config) => config?.ai?.mode === AI_MODE_CHAT_TASK;

/**
 * The first-run signal: keys of `labels.state` of the work queue. The task has run once when any issue / PR carries one of these states (it sets `bezi` at the start, then `review`, `slouceno`).
 * The checklist and the doctor both read this list, so "the AI is connected" means the same everywhere.
 */
export const AI_FIRST_RUN_STATES = Object.freeze(['bezi', 'review', 'slouceno']);

/** Where the hourly task writes its schedule (`{ "minute": 0-59 }`): the minute of the hour it runs; the ack workflow reads it to promise a time. */
export const AI_SCHEDULE_FILE = '.teamwain/ai-schedule.json';
/** T88d (#823): the branch that holds only this file, so the task never writes into the (protected) default branch. `claude/` = the prefix a cloud session may push to. */
export const AI_SCHEDULE_BRANCH = 'claude/teamwain-schedule';

/**
 * The text of the schedule: from its branch, else from the checkout of the default branch (`readLocal`; tasks installed before T88d wrote it there), else ''.
 * `api(method, path)` = a GitHub client; no answer is never an error (the readers then promise "within an hour").
 */
export async function readScheduleText({ api, repo, readLocal }) {
  try {
    const r = await api('GET', `/repos/${repo}/contents/${AI_SCHEDULE_FILE}?ref=${encodeURIComponent(AI_SCHEDULE_BRANCH)}`);
    if (typeof r?.content === 'string' && r.content) return Buffer.from(r.content, 'base64').toString('utf8');
  } catch { /* no branch yet */ }
  try { return readLocal(); } catch { return ''; }
}

/** T50f (#535): when the hourly task may run. `ai.window` = `{ "from": 7, "to": 22 }` (hours of the project time zone, `from` <= hour < `to`; T50h: `from` > `to` = over midnight) or `"always"`; no value = `always` (the behaviour before T50f). */
export const AI_WINDOW_ALWAYS = 'always';
/** The hours of the choice `day` of the wizard before T50h (7:00-21:59, the last run is in the 21st hour); older forms and drafts still carry it. */
export const AI_WINDOW_DAY = Object.freeze({ from: 7, to: 22 });

/** T50g: the named windows of the issue form (`### AI window`): `day` = `AI_WINDOW_DAY`, `always` = round the clock. The worker keeps its own copy (a test pins the equality). */
export const AI_WINDOW_CHOICES = Object.freeze(['day', 'always']);
/** T50h (#896): the hours the person set, as the form carries them: `<from>-<to>` (`8-18`, `20-6` = over midnight), from 0-23, to 1-24. The worker and the wizard keep their own copy (a test pins the equality). */
export const AI_WINDOW_HOURS_RE = /^(\d|1\d|2[0-3])-([1-9]|1\d|2[0-4])$/;
/** What the form accepts, for the messages about a refused value. */
export const AI_WINDOW_FORMS = Object.freeze([...AI_WINDOW_CHOICES, '<from>-<to>']);
/** The value of `ai.window` for a wizard choice, or null when it is neither one of `AI_WINDOW_CHOICES` nor valid hours. */
export function windowOfChoice(choice) {
  if (choice === 'day') return { ...AI_WINDOW_DAY };
  if (choice === AI_WINDOW_ALWAYS) return AI_WINDOW_ALWAYS;
  const m = typeof choice === 'string' ? AI_WINDOW_HOURS_RE.exec(choice) : null;
  return m ? normalizeWindow({ from: Number(m[1]), to: Number(m[2]) }) : null;
}
/** T50g: the shape of a time zone name (IANA-like; the same pattern as the schema of `server.timezone` and the wizard). A name of this shape the runtime does not know is refused by `validTimezone`. */
export const TIMEZONE_RE = /^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/;
export function validTimezone(name) {
  if (typeof name !== 'string' || !TIMEZONE_RE.test(name)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: name }); return true; } catch { return false; }
}

/** A valid window (`"always"` or `{from, to}` with integers from 0-23, to 1-24, from != to; from > to = over midnight) or null. */
export function normalizeWindow(w) {
  if (w === AI_WINDOW_ALWAYS) return AI_WINDOW_ALWAYS;
  if (!w || typeof w !== 'object' || !Number.isInteger(w.from) || !Number.isInteger(w.to)) return null;
  return w.from >= 0 && w.from <= 23 && w.to >= 1 && w.to <= 24 && w.from !== w.to ? { from: w.from, to: w.to } : null;
}
/** The window of a project config; missing or broken = `always` (never a guessed day window). */
export const windowOfConfig = (config) => normalizeWindow(config?.ai?.window) ?? AI_WINDOW_ALWAYS;
/** Is this local hour (0-23) inside the window? */
export function hourInWindow(hour, window) {
  if (window === AI_WINDOW_ALWAYS) return true;
  return window.from < window.to ? hour >= window.from && hour < window.to : hour >= window.from || hour < window.to;
}
