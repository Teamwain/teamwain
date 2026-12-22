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

/** T50f (#535): when the hourly task may run. `ai.window` = `{ "from": 7, "to": 22 }` (hours of the project time zone, `from` <= hour < `to`) or `"always"`; no value = `always` (the behaviour before T50f). */
export const AI_WINDOW_ALWAYS = 'always';
/** The wizard's "daytime only" choice (7:00-21:59, the last run is in the 21st hour). */
export const AI_WINDOW_DAY = Object.freeze({ from: 7, to: 22 });

/** T50g: the wizard's two choices of the window as the issue form carries them (`### AI window`): `day` = `AI_WINDOW_DAY`, `always` = round the clock. The worker keeps its own copy (a test pins the equality). */
export const AI_WINDOW_CHOICES = Object.freeze(['day', 'always']);
/** The value of `ai.window` for a wizard choice, or null when the choice is none of `AI_WINDOW_CHOICES`. */
export const windowOfChoice = (choice) => (choice === 'day' ? { ...AI_WINDOW_DAY } : choice === AI_WINDOW_ALWAYS ? AI_WINDOW_ALWAYS : null);
/** T50g: the shape of a time zone name (IANA-like; the same pattern as the schema of `server.timezone` and the wizard). A name of this shape the runtime does not know is refused by `validTimezone`. */
export const TIMEZONE_RE = /^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/;
export function validTimezone(name) {
  if (typeof name !== 'string' || !TIMEZONE_RE.test(name)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: name }); return true; } catch { return false; }
}

/** A valid window (`"always"` or `{from, to}` with integer 0 <= from < to <= 24) or null. */
export function normalizeWindow(w) {
  if (w === AI_WINDOW_ALWAYS) return AI_WINDOW_ALWAYS;
  if (!w || typeof w !== 'object' || !Number.isInteger(w.from) || !Number.isInteger(w.to)) return null;
  return w.from >= 0 && w.to <= 24 && w.from < w.to ? { from: w.from, to: w.to } : null;
}
/** The window of a project config; missing or broken = `always` (never a guessed day window). */
export const windowOfConfig = (config) => normalizeWindow(config?.ai?.window) ?? AI_WINDOW_ALWAYS;
/** Is this local hour (0-23) inside the window? */
export const hourInWindow = (hour, window) => window === AI_WINDOW_ALWAYS || (hour >= window.from && hour < window.to);
