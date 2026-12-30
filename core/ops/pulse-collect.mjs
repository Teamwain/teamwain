// Ported from <upstream> scripts/ops/pulse-probe.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — the collectors of the pulses (HLIDAC-TOKU-2A, #1542).
// Each collector turns evidence (runs, ledger entries, `systemctl show`) into pulses `{ ts, automat, vysledek, duvod? }`. 🔴 No text from the API reaches a pulse: only times, results and reasons composed here.
// Port changes: the time zone, the slot minute, the window hours, the unit names and the tap job name are parameters (`s` = pulseSettings, `units` = systemdUnits); comments in English.
import { execFileSync } from 'node:child_process';
import { OPTIONAL_WINDOW_HOUR, SLOT_GRACE_MIN, TAP_JOB_NAME, TAP_LOST_RE } from './pulse-config.mjs';

const MIN = 60_000;

/** Hour and minute of an instant in the time zone. */
export function zoneHm(date, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((x) => [x.type, x.value]));
  return { h: Number(p.hour), m: Number(p.minute) };
}

/** Slots (UTC instants) of the last `hours` h that should already have a run (slot + grace ≤ now). Safe over DST: a 30 min step in UTC. */
export function pastSlots(now, hours, match, grace = SLOT_GRACE_MIN) {
  const out = [];
  const start = Math.floor((now.getTime() - hours * 3_600_000) / (30 * MIN)) * 30 * MIN;
  for (let t = start; t + grace * MIN <= now.getTime(); t += 30 * MIN) if (match(new Date(t))) out.push(new Date(t));
  return out;
}

const createdIn = (runs, slot, min = SLOT_GRACE_MIN) => runs.filter((r) => { const c = Date.parse(r.created_at); return c >= slot.getTime() - MIN && c <= slot.getTime() + min * MIN; });
const activeAt = (runs, t) => runs.some((r) => Date.parse(r.created_at) <= t && (r.status !== 'completed' || Date.parse(r.updated_at) >= t));

/** The hourly captain: a slot → a finished run = ok (the time of the end), none = skipped with a reason from the data (the window runs), failed = chyba. */
export function captainPulses(captainRuns, windowRuns, now, s) {
  const out = [];
  for (const slot of pastSlots(now, 6, (d) => zoneHm(d, s.timezone).m === s.slotMinute)) {
    // Only 5 min: the event captain dispatches the same workflow at :40 — it must not count as the :30 slot.
    const runs = createdIn(captainRuns, slot, 5);
    const done = runs.find((r) => r.status === 'completed');
    if (done) out.push(done.conclusion === 'success' || done.conclusion === 'skipped' ? { ts: done.updated_at, automat: 'kapitan-hodinovy', vysledek: 'ok' } : { ts: done.updated_at, automat: 'kapitan-hodinovy', vysledek: 'chyba', duvod: `the captain run ended ${String(done.conclusion).replace(/[^a-z_]/g, '')}` });
    else if (!runs.length) {
      const why = activeAt(windowRuns, slot.getTime()) ? 'okno-bezi' : 'bez-behu';
      out.push({ ts: slot.toISOString(), automat: 'kapitan-hodinovy', vysledek: `preskoceno:${why}`, duvod: why === 'okno-bezi' ? 'slot skipped, the window was running' : 'slot without a captain run (the reason is in the journal of the captain timer)' });
    }
  }
  return out;
}

/** The deploy window: a slot without a run of the window workflow within 15 min = chyba; the morning window (07:00) only informs (it may be switched off). */
export function windowPulses(windowRuns, now, s) {
  return pastSlots(now, 26, (d) => { const { h, m } = zoneHm(d, s.timezone); return m === 0 && s.windowHours.includes(h); }).flatMap((slot) => {
    if (createdIn(windowRuns, slot)[0]) return [{ ts: slot.toISOString(), automat: 'okno', vysledek: 'ok' }];
    return zoneHm(slot, s.timezone).h === OPTIONAL_WINDOW_HOUR ? [] : [{ ts: slot.toISOString(), automat: 'okno', vysledek: 'chyba', duvod: 'window slot without a run within 15 min' }];
  });
}

/** A tap of risk B: a run → the confirmation = the job "Verify and write the tap" without an annotation of a lost notification. */
export async function tapPulses(api, tapRuns, now, max = 5) {
  const out = [];
  for (const run of tapRuns.filter((r) => now.getTime() - Date.parse(r.created_at) < 24 * 3_600_000).slice(0, max)) {
    if (run.status !== 'completed') { out.push({ ts: run.created_at, automat: 'klepnuti-b', vysledek: 'ceka' }); continue; }
    if (run.conclusion !== 'success') { out.push({ ts: run.updated_at, automat: 'klepnuti-b', vysledek: 'chyba', duvod: 'the tap run did not succeed' }); continue; }
    const jobs = (await api.get(`/actions/runs/${Number(run.id)}/jobs?per_page=20`)).jobs ?? [];
    const tap = jobs.find((j) => j.name === TAP_JOB_NAME);
    if (!tap) { out.push({ ts: run.updated_at, automat: 'klepnuti-b', vysledek: 'chyba', duvod: 'the tap job was not found' }); continue; }
    // POUCENI(#1574): the read token of the Dispatcher has no right for annotations (HTTP 403) → "not found out (permission)", not a run error.
    let notes;
    try { notes = await api.get(`/check-runs/${Number(tap.id)}/annotations?per_page=50`); } catch (err) {
      if (/HTTP 403/.test(String(err.message))) { out.push({ ts: run.updated_at, automat: 'klepnuti-b', vysledek: 'ok', duvod: 'annotations not found out (permission)' }); continue; }
      throw err;
    }
    const lost = (Array.isArray(notes) ? notes : []).some((a) => TAP_LOST_RE.test(String(a.message ?? '')));
    out.push(lost ? { ts: run.updated_at, automat: 'klepnuti-b', vysledek: 'chyba', duvod: 'the confirmation of the tap was not delivered' } : { ts: run.updated_at, automat: 'klepnuti-b', vysledek: 'ok' });
  }
  return out;
}

/** Routines from the Dispatcher ledger: a fire `ceka` = waits for a trace; neprevzato / bez-vysledku = chyba; other results = alive. */
export function routinePulses(entries, now) {
  return entries.filter((e) => e.mode === 'live' && e.druh && e.druh !== 'stitek' && now.getTime() - Date.parse(e.ts) < 24 * 3_600_000).map((e) => {
    if (e.vysledek === 'ceka') return { ts: e.ts, automat: 'routines', vysledek: 'ceka' };
    if (e.vysledek === 'neprevzato' || e.vysledek === 'bez-vysledku') return { ts: e.vysledekTs ?? e.ts, automat: 'routines', vysledek: 'chyba', duvod: `${e.druh} ${e.vysledek}` };
    return { ts: e.vysledekTs ?? e.ts, automat: 'routines', vysledek: 'ok' };
  });
}

const parseShow = (txt) => Object.fromEntries(String(txt).split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
// POUCENI(#1574): `--timestamp=unix` exists only since systemd 251 (the server has 249 → "Invalid value: unix"); `utc` works since 248 and `@epoch` is parsed too.
export const showTs = (v) => {
  const m = /^@(\d+)$/.exec(v ?? '') ?? null;
  if (m) return new Date(Number(m[1]) * 1000);
  const u = /^(?:[A-Za-z]{3} )?(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.\d+)? UTC$/.exec(v ?? '');
  return u ? new Date(Date.UTC(+u[1], +u[2] - 1, +u[3], +u[4], +u[5], +u[6])) : null;
};
export const showArgs = (unit, props) => ['show', unit, `--property=${props.join(',')}`, '--timestamp=utc'];
/** `systemctl show` (read only). Injectable (`run`) for tests; only this call touches systemd. */
export const systemctlShow = (unit, props) => parseShow(execFileSync('systemctl', showArgs(unit, props), { encoding: 'utf8', timeout: 10_000 }));

export function systemdPulses(now, { units, ctlService }, run = systemctlShow) {
  const out = [];
  for (const u of units) {
    try {
      const t = run(u.timer, ['ActiveState', 'LastTriggerUSec']);
      const s = run(u.service, ['Result', 'ActiveState']);
      const last = showTs(t.LastTriggerUSec);
      if (t.ActiveState !== 'active') out.push({ ts: now.toISOString(), automat: u.automat, vysledek: 'chyba', duvod: `the timer ${u.timer} is not active` });
      else if (last) out.push(s.Result === 'success' || s.ActiveState === 'activating' ? { ts: last.toISOString(), automat: u.automat, vysledek: 'ok' } : { ts: last.toISOString(), automat: u.automat, vysledek: 'chyba', duvod: `${u.service} Result=${String(s.Result).replace(/[^a-z-]/g, '')}` });
    } catch { /* systemctl not available → no pulse (the state ages into neznamy / pozde) */ }
  }
  try {
    const r = run(ctlService, ['ActiveState']);
    out.push(r.ActiveState === 'active' ? { ts: now.toISOString(), automat: 'ctl-runner', vysledek: 'ok' } : { ts: now.toISOString(), automat: 'ctl-runner', vysledek: 'chyba', duvod: `${ctlService} is not active` });
  } catch { /* no pulse */ }
  return out;
}
