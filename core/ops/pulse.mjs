// Ported from <upstream> scripts/ops/lib/pulse.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — HLIDAC-TOKU-2A (#1542): the dead man of the factory automatons.
// The pulse log (JSONL, append under a lock, rotation of 14 days — the pattern of core/dispatch/dispatch-ledger.mjs writeLedger / retentionDays) and the evaluation by rhythms.
// 🔴 Never a token or text from GitHub in the log — only the name of the automaton, the result, the time and a reason composed by this code.
// A shadow: it sends nothing and starts nothing. Port changes: comments in English, the time zone is a parameter (ctx.timezone), the rhythms live in pulse-rhythms.mjs (names of the data stay Czech: they are the format of the journal).
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';

export const STAVY = ['ok', 'pozde', 'mrtvy', 'neznamy']; // ok / late / dead / unknown
export const RETENTION_DAYS = 14;
const MIN = 60_000;

const AUTOMAT_RE = /^[a-z0-9-]{1,40}$/;
const VYSLEDEK_RE = /^(ok|ceka|chyba|preskoceno(:[a-z0-9-]{1,40})?)$/;

/** Only the allowed fields and shapes (a guard: text from the API must never get in). */
export function sanitizePulse(e) {
  const ts = new Date(e?.ts ?? NaN);
  if (!AUTOMAT_RE.test(String(e?.automat ?? '')) || !VYSLEDEK_RE.test(String(e?.vysledek ?? '')) || Number.isNaN(ts.getTime())) return null;
  const out = { ts: ts.toISOString(), automat: e.automat, vysledek: e.vysledek };
  if (e.duvod) out.duvod = String(e.duvod).replace(/[\r\n]+/g, ' ').slice(0, 120);
  return out;
}

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** The lock `<file>.lock` (O_EXCL); a lock older than staleMs left by a crashed process is removed. */
export function withLock(file, fn, { timeoutMs = 15_000, staleMs = 30_000 } = {}) {
  const lock = `${file}.lock`;
  const until = Date.now() + timeoutMs;
  let wait = 5; // backoff 5 → 50 ms (loaded runners need longer gaps between processes)
  for (;;) {
    try { closeSync(openSync(lock, 'wx', 0o640)); break; } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try { if (Date.now() - statSync(lock).mtimeMs > staleMs) { rmSync(lock, { force: true }); continue; } } catch { continue; }
      if (Date.now() > until) throw new Error(`pulse: the lock ${lock} was not released within ${timeoutMs} ms`);
      sleepSync(wait);
      wait = Math.min(wait * 2, 50);
    }
  }
  try { return fn(); } finally { rmSync(lock, { force: true }); }
}

function readLines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { const p = sanitizePulse(JSON.parse(l)); return p ? [p] : []; } catch { return []; } });
}

/**
 * Appends pulses (one or an array) in one write under the lock + fsync. When the oldest line is older than retentionDays, the log is rewritten
 * without the old lines under the same lock (tmp + rename) — a concurrent write of another process is never lost into the renamed file.
 */
export function appendPulse(file, entries, { now = new Date(), retentionDays = RETENTION_DAYS } = {}) {
  const list = (Array.isArray(entries) ? entries : [entries]).map(sanitizePulse).filter(Boolean);
  mkdirSync(dirname(file), { recursive: true });
  return withLock(file, () => {
    if (list.length) {
      const fd = openSync(file, 'a', 0o640);
      try { writeSync(fd, list.map((e) => `${JSON.stringify(e)}\n`).join('')); fsyncSync(fd); } finally { closeSync(fd); }
    }
    const cut = now.getTime() - retentionDays * 86_400_000;
    const all = readLines(file);
    if (all.length && Date.parse(all[0].ts) < cut) {
      const kept = all.filter((e) => Date.parse(e.ts) >= cut);
      writeFileSync(`${file}.tmp`, kept.map((e) => `${JSON.stringify(e)}\n`).join(''), { mode: 0o640 });
      renameSync(`${file}.tmp`, file);
    }
    return list.length;
  });
}

/** Pulses newer than sinceMs (epoch ms; 0 = all), sorted by time. */
export const readPulse = (file, sinceMs = 0) => readLines(file).filter((e) => Date.parse(e.ts) >= sinceMs).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));

/** The key for removing duplicates (the probe sees the same runs again every 10 min). */
export const pulseKey = (e) => `${e.automat}|${new Date(e.ts).toISOString()}|${e.vysledek}`;
export function onlyNew(existing, fresh) {
  const seen = new Set(existing.map(pulseKey));
  return fresh.map(sanitizePulse).filter((e) => e && !seen.has(pulseKey(e)) && seen.add(pulseKey(e)));
}

/** Hour (0–23) in the time zone of the project. */
export function pragueHour(date, timeZone = DEFAULT_TIME_ZONE) {
  const h = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(date);
  return Number(h);
}

const isAlive = (v) => v === 'ok' || v.startsWith('preskoceno');
const ago = (now, ts) => Math.round((now.getTime() - Date.parse(ts)) / MIN);

/** The state of one automaton from its pulses. ctx.readyPrs = the number of open PRs ready to ship (null = unknown), ctx.timezone = the time zone of the active hours. */
export function evaluateOne(automat, r, evs, now, ctx = {}) {
  const base = { automat, popis: r.popis, posledni: null, ocekavano: null };
  if (!evs.length) return { ...base, stav: 'neznamy', duvod: 'no record in the log' };
  const last = evs.at(-1);
  base.posledni = last.ts;
  if (last.vysledek === 'chyba') return { ...base, stav: 'mrtvy', duvod: last.duvod || 'error' };
  if (last.vysledek === 'ceka') {
    const age = ago(now, last.ts);
    base.ocekavano = new Date(Date.parse(last.ts) + (r.pendingMaxMin ?? 0) * MIN).toISOString();
    return age > (r.pendingMaxMin ?? Infinity) ? { ...base, stav: 'mrtvy', duvod: `${r.pendingDuvod ?? 'waits too long'} (${age} min)` } : { ...base, stav: 'ok', duvod: `waiting ${age} min` };
  }
  let skips = 0;
  for (let i = evs.length - 1; i >= 0 && evs[i].vysledek.startsWith('preskoceno'); i -= 1) skips += 1;
  const skipWhy = skips ? (evs.at(-1).duvod || evs.at(-1).vysledek.split(':')[1] || 'no reason') : '';
  if (r.skipDeadCount && skips >= r.skipDeadCount) return { ...base, stav: 'mrtvy', duvod: `skipped ${skips}× in a row (${skipWhy})` };
  if (r.eventDriven) return skips ? { ...base, stav: 'pozde', duvod: `skipped (${skipWhy})` } : { ...base, stav: 'ok', duvod: 'the last result ok' };
  // The captain: the age counts from the last slot that ran OR was skipped (skipping because of the window is intended, release-timer.mjs) — otherwise a single
  // skip in every 12:00 / 20:00 window would report a dead one; a series of skips is caught by skipDeadCount.
  const alive = [...evs].reverse().find((e) => isAlive(e.vysledek));
  const age = ago(now, alive.ts);
  base.ocekavano = new Date(Date.parse(alive.ts) + r.lateMin * MIN).toISOString();
  const inHours = !r.activeHours || (pragueHour(now, ctx.timezone) >= r.activeHours[0] && pragueHour(now, ctx.timezone) < r.activeHours[1]);
  if (inHours && age > r.deadMin) {
    if (r.needsReady && !(ctx.readyPrs > 0)) return { ...base, stav: 'ok', duvod: `the last ${age} min ago, no ready PR${ctx.readyPrs == null ? ' (unknown)' : ''}` };
    return { ...base, stav: 'mrtvy', duvod: `the last ${age} min ago (limit ${r.deadMin})${r.needsReady ? `, ${ctx.readyPrs} ready PR waiting` : ''}` };
  }
  if (inHours && age > r.lateMin) return { ...base, stav: 'pozde', duvod: `the last ${age} min ago (limit ${r.lateMin})` };
  if (skips) return { ...base, stav: 'pozde', duvod: `skipped once (${skipWhy})` };
  return { ...base, stav: 'ok', duvod: `the last ${age} min ago` };
}

/** The state of all automatons of `rhythms` (the order of the object). */
export function evaluate(rhythms, events, now = new Date(), ctx = {}) {
  const by = new Map();
  for (const e of [...events].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))) {
    if (!by.has(e.automat)) by.set(e.automat, []);
    by.get(e.automat).push(e);
  }
  return Object.entries(rhythms).map(([k, r]) => evaluateOne(k, r, by.get(k) ?? [], now, ctx));
}

const RANK = { mrtvy: 3, pozde: 2, neznamy: 1, ok: 0 };
/** The summary for report.json and the line "Pulse (shadow): …" (for the status command, wired by a follow-up step). */
export function summarize(results) {
  const count = Object.fromEntries(STAVY.map((s) => [s, results.filter((r) => r.stav === s).length]));
  const worst = [...results].sort((a, b) => RANK[b.stav] - RANK[a.stav])[0] ?? null;
  return { count, nejhorsi: worst && worst.stav !== 'ok' ? { automat: worst.automat, stav: worst.stav, duvod: worst.duvod } : null };
}
export function summaryLine({ count, nejhorsi }) {
  const tail = nejhorsi ? `${nejhorsi.automat} ${nejhorsi.stav}: ${nejhorsi.duvod}` : 'all ok';
  return `Pulse (shadow): ${count.ok} ok, ${count.pozde} late, ${count.mrtvy} dead, ${count.neznamy} unknown — ${tail}`.slice(0, 200);
}
