// Ported from <upstream> scripts/ops/lib/dispatch-revize.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// scripts/ops/lib/dispatch-revize.mjs — DLUH-105 (#1222): Dispečer spustí revizi fronty jen při změně otisku fronty (druh `revize`).
// ČISTÉ funkce nad snímkem. Do otisku jdou jen čísla, SHA hlav a názvy štítků — nikdy text od aktérů (titulek, tělo, komentáře).

import { createHash } from 'node:crypto';
import { emit } from '#core/protocol/tokens.mjs';

const ms = (iso) => Date.parse(iso ?? '');
const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
const FALLBACK_STATE = ['navrh', 'pripraveno', 'bezi', 'review'].map((s) => emit(`label.${s}`));

/** Stavové štítky fronty z work-queue.json (`labels.state`, bez `slouceno` / `blokovano`); chybí-li, záloha. */
const stateLabels = (wq) => {
  const s = wq?.labels?.state;
  return s ? [s.navrh, s.pripraveno, s.bezi, s.review].filter(Boolean) : FALLBACK_STATE;
};

/** Otisk fronty: 16 hex SHA-256 ze seřazeného seznamu otevřených PR a issue ve stavu fronty. */
export function queueFingerprint(snap, { wq = null } = {}) {
  const states = stateLabels(wq);
  const rows = [];
  for (const pr of snap.prs ?? []) rows.push(`pr:${pr.number}:${pr.head?.sha ?? '?'}:${pr.draft ? 1 : 0}:${labelsOf(pr).sort().join(',')}`);
  for (const i of snap.issues ?? []) {
    const l = labelsOf(i);
    if (l.some((x) => states.includes(x))) rows.push(`is:${i.number}:${l.sort().join(',')}`);
  }
  return createHash('sha256').update(rows.sort().join('\n')).digest('hex').slice(0, 16);
}

/** Hour 0–23 in the time zone `timeZone` (Intl handles the summer / winter time). Port change: upstream had the zone `Europe/Prague` in the code; it is `revize.timezone`, else the token-watch zone (= project.timezone), else UTC. */
export const hourInZone = (d, timeZone = 'UTC') => Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(d));
const zoneOf = (cfg) => cfg?.revize?.timezone ?? cfg?.tokenWatch?.workWeek?.timezone ?? cfg?.tokenWatch?.weekReset?.timezone ?? 'UTC';

/**
 * Kandidát revize (nejvýš 1 na tick). `entries` = kniha Dispečera.
 * @returns {{ candidates: object[], notes: object[] }}
 */
export function revizeCandidates(snap, { cfg, entries = [], now = snap.now, wq = null } = {}) {
  const none = { candidates: [], notes: [] };
  const r = cfg?.revize;
  if (!r || r.enabled !== true) return none;
  const h = hourInZone(now, zoneOf(cfg));
  if (!(h >= r.hoursFrom && h <= r.hoursTo)) return none;
  const live = entries.filter((e) => e.mode === 'live' && e.druh === 'revize');
  const stamps = live.map((e) => ms(e.ts)).filter(Number.isFinite).sort((a, b) => a - b);
  const last = stamps.at(-1);
  if (last !== undefined && now.getTime() - last < r.minIntervalMin * 60_000) return none;
  if (stamps.filter((t) => now.getTime() - t < 24 * 3_600_000).length >= r.maxPerDay) return none;
  const keyPart = queueFingerprint(snap, { wq });
  const lastLive = live.filter((e) => Number.isFinite(ms(e.ts))).sort((a, b) => ms(a.ts) - ms(b.ts)).at(-1);
  if (lastLive && String(lastLive.key ?? '').split(':')[2] === keyPart) return none;
  return { candidates: [{ druh: 'revize', target: r.target, keyPart, priority: 3 }], notes: [] };
}
