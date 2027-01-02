// T53 (#548): the watcher "Claude did not start" of the hourly chat task (`ai.mode: chat-task`). The ack comment promises "Claude starts by HH:MM"; when that moment is more than
// STALL_GRACE_MIN behind us and the work is still waiting (limit used up, task switched off or deleted, repo not connected), ONE human comment says so. NO AI, no token, no call to claude.ai:
// only `.teamwain/ai-schedule.json` + the queue of the repo. Pure decisions + one read-only detection over an injected `api(method, path)`; the I/O of the comment is scripts/workflows/ai-stall.mjs.
// Cadence (review of #583): the workflow runs every 2 hours inside the window (core/dispatch/ai-stall-cron.mjs), so it speaks at the first run after promise + STALL_GRACE_MIN, i.e. at the latest ~2 h + 20 min after the promise.
// `usagePct` / `usageAt` of the schedule file are OPTIONAL (nothing writes them yet: `/usage` in the cloud returns no weekly line, REPORT #548); with them the text says "last seen at N %".
// POUCENI(#548): `lastRun` is written only when the minute changes (hodinova.md KROK 1.4), so it is a veto ("it ran after the promise"), never proof of a stall. Test: core/dispatch/__tests__/ai-stall.test.mjs.
import { t } from '#core/i18n/index.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';
import { IDEA_LABEL } from '#core/human/constants.mjs';
import { AI_WINDOW_ALWAYS, hourInWindow } from './ai-mode.mjs';
import { ROUTINES_URL, clock, localHour, nextRunInWindow } from './ack.mjs';

/** How long after the promised start the watcher waits before it speaks. */
export const STALL_GRACE_MIN = 20;
/** Without a schedule file the ack promised "within an hour". */
const NO_SCHEDULE_MS = 3600000;
const MIN_MS = 60000;

/** ONE comment per issue / PR: the hidden first line. */
export const stallMarker = () => '<!-- teamwain-ai-stall v1 -->';
const REVIEW_MARK = '<!-- recenzent:';

/** The schedule file: `{ minute, lastRun?, usagePct?, usageAt? }`; a missing / broken file = `null` (never a guessed time). */
export function parseSchedule(text) {
  try {
    const j = JSON.parse(String(text ?? ''));
    const ms = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : null);
    const pct = Number.isFinite(j.usagePct) && j.usagePct >= 0 && j.usagePct <= 100 ? Math.round(j.usagePct) : null;
    return { minute: Number.isInteger(j.minute) && j.minute >= 0 && j.minute <= 59 ? j.minute : null, lastRun: ms(j.lastRun), usagePct: pct, usageAt: ms(j.usageAt) };
  } catch { return null; }
}

/**
 * Is this waiting item behind its promise? `since` = when it started to wait (ms). The promise = the first run of the hourly task after `since` inside the window (what the ack said).
 * @returns {{ stalled: boolean, promisedAt: number }} `promisedAt` = the promised start (ms)
 */
export function itemVerdict({ since, now, schedule, timeZone, window = AI_WINDOW_ALWAYS, graceMin = STALL_GRACE_MIN }) {
  const minute = schedule?.minute ?? null;
  const promisedAt = minute === null ? since + NO_SCHEDULE_MS : nextRunInWindow(new Date(since), minute, timeZone, window).getTime();
  const late = now.getTime() >= promisedAt + graceMin * MIN_MS;
  const ran = schedule?.lastRun != null && schedule.lastRun >= promisedAt; // it ran after the promise: the AI is alive, it only chose something else
  const inside = hourInWindow(localHour(now, timeZone), window); // outside `ai.window` nothing is reported (the task does not run then)
  return { stalled: late && !ran && inside, promisedAt };
}

/** The oldest stalled item of `pending` (`[{ number, kind, since }]`, ms) or null. */
export function firstStalled({ pending, now, schedule, timeZone, window }) {
  for (const p of [...pending].sort((a, b) => a.since - b.since)) {
    const v = itemVerdict({ since: p.since, now, schedule, timeZone, window });
    if (v.stalled) return { ...p, promisedAt: v.promisedAt };
  }
  return null;
}

/** The comment: marker + what happened + (the last known usage) + the way to start it now. */
export function stallBody({ schedule, lang }) {
  const lines = [stallMarker(), t('stall.text', {}, lang)];
  if (schedule?.usagePct != null) lines.push(t('stall.pct', { pct: schedule.usagePct }, lang));
  lines.push('', t('stall.try', { url: ROUTINES_URL }, lang));
  return lines.join('\n');
}

/** The sentence of the pulpit card: "AI stojí od HH:MM." */
export function stallCardText({ promisedAt, schedule, timeZone, lang }) {
  const c = clock(new Date(promisedAt), timeZone);
  const time = c.utc ? `${c.text} UTC` : c.text;
  return schedule?.usagePct != null ? t('stall.card.pct', { time, pct: schedule.usagePct }, lang) : t('stall.card', { time }, lang);
}

const arr = (v) => (Array.isArray(v) ? v : []);
const at = (s) => (typeof s === 'string' && !Number.isNaN(Date.parse(s)) ? Date.parse(s) : null);

/**
 * What waits for Claude, read-only (at most ~6 calls): the oldest open issue with the ready label (since = its latest `labeled` event), the oldest `teamwain:idea` issue
 * (same) and the oldest draft PR whose latest `## REPORT pro Chat` has no review after it (since = that comment). An item without a readable time is skipped (never a guess).
 * @returns {Promise<Array<{ number: number, kind: 'ready'|'idea'|'report', since: number }>>}
 */
export async function findPending({ api, repo, readyLabel }) {
  const out = [];
  const labeledAt = async (number, label) => {
    const ev = arr(await api('GET', `/repos/${repo}/issues/${number}/events?per_page=100`)).filter((e) => e.event === 'labeled' && e.label?.name === label);
    return at(ev.at(-1)?.created_at);
  };
  for (const [kind, label] of [['ready', readyLabel], ['idea', IDEA_LABEL]]) {
    if (!label) continue;
    const list = arr(await api('GET', `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&sort=created&direction=asc&per_page=5`)).filter((i) => !i.pull_request);
    for (const i of list.slice(0, 3)) {
      const since = await labeledAt(i.number, label);
      if (since !== null) { out.push({ number: i.number, kind, since }); break; }
    }
  }
  const prs = arr(await api('GET', `/repos/${repo}/pulls?state=open&sort=created&direction=asc&per_page=10`)).filter((p) => p.draft);
  for (const p of prs.slice(0, 3)) {
    const comments = arr(await api('GET', `/repos/${repo}/issues/${p.number}/comments?per_page=100`));
    const report = comments.filter((c) => startsWithMark(c.body, accepts('heading.report'))).at(-1);
    const since = at(report?.created_at);
    if (since === null || comments.some((c) => String(c.body ?? '').includes(REVIEW_MARK) && at(c.created_at) > since)) continue;
    out.push({ number: p.number, kind: 'report', since });
    break;
  }
  return out;
}

/** Everything in one: `null` when nothing is stalled (or `ai.mode` is not `chat-task`: the caller checks), else the stalled item + the schedule. */
export async function detectAiStall({ api, repo, readyLabel, scheduleText, now = new Date(), timeZone, window }) {
  const schedule = parseSchedule(scheduleText);
  const pending = await findPending({ api, repo, readyLabel });
  const item = firstStalled({ pending, now, schedule, timeZone, window });
  return item ? { item, schedule } : null;
}
