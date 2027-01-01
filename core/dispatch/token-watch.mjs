// Ported from <upstream> scripts/ops/lib/token-watch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1b) are listed in docs/rozhodnuti/T2l1b-model-tokeny.md
// token-watch.mjs — Token watch: PURE functions, 0 tokens. Budget: week = 100 % from the reset (weekday + time + timezone in `tokenWatch.weekReset`), plan at time t = elapsed part of the week × 100 %.
// Usage = last measurement (calibration input { ts, pct } from the control state or the usage file) + run units from the ledger since the measurement × pctPerUnit.
// pctPerUnit is calibrated WITHOUT stored state: EWMA over consecutive measurements since the reset (Δ% / Δunits, clipped to 0.25×–4× of the initial value).
// Stages (strictest wins): ⛔ ≥ stopPct · 🔴 ≥ redPct or forecast ≥ 100 % before the reset · 🟡 see the reasons · 🟢 otherwise.
// Opus share raises 🟡 only when `opusShareAffectsStage !== false`; otherwise it is information in tokensLine.
// FAIL SAFE: missing reset, no measurement within the age limit or a damaged state = at least 🟡, never 🟢.
// With `workWeek` (ISO days + timezone) the plan, the remaining days and the day number count only working time of the week; weekend = off. Invalid `workWeek` = even week + a reason line.
// Port change (T2l3): the model literals (`'opus'` / `'sonnet'`) are TIERS - `models.large` / `models.medium` of the project (`dispatch.models`, `assess({ models })`, `gateByStage({ models })`); defaults = the upstream models.
// The data keys `opusSharePlan`, `opusShare*` and `unitsPerRun` (`druh:model`) keep their names: they are data of the project and count the large tier / are keyed by the project's own model names.
// Port change: the time zone for texts comes from the config (`timeZone` option / `assess().timeZone`), never a hard-wired zone; the control channel is called "notify".

import { touchesNeedOpus, filesNeedOpus } from './dispatch-model.mjs';
import { DEFAULT_MODELS } from './model-tier.mjs';
import { isStarted } from './started.mjs';

export const STAGES = ['🟢', '🟡', '🔴', '⛔'];
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const fmtCache = new Map();
const fmt = (tz) => {
  if (!fmtCache.has(tz)) fmtCache.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  return fmtCache.get(tz);
};

/** Poslední okamžik resetu (den v týdnu 0–6, `HH:MM` v pásmu) ≤ now. Hledá po minutách zpět nejvýš 8 dní; neplatné = null. */
export function lastReset(now, wr) {
  if (!wr || !Number.isInteger(wr.weekday) || !/^\d\d:\d\d$/.test(wr.time ?? '') || typeof wr.timezone !== 'string') return null;
  const [h, m] = wr.time.split(':').map(Number);
  let t = Math.floor(now.getTime() / 60_000) * 60_000;
  try {
    for (let i = 0; i <= 8 * 24 * 60; i += 1, t -= 60_000) {
      const p = Object.fromEntries(fmt(wr.timezone).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
      if (WEEKDAYS[p.weekday] === wr.weekday && Number(p.hour) === h && Number(p.minute) === m) return new Date(t);
    }
  } catch { return null; }
  return null;
}

const dateFmt = (tz) => {
  const k = `d:${tz}`;
  if (!fmtCache.has(k)) fmtCache.set(k, new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }));
  return fmtCache.get(k);
};
/** Místní datum a čas okamžiku `t` (ms) v pásmu: { y, mo (0–11), d, offset (ms, místní − UTC) }. */
function localParts(t, tz) {
  const p = Object.fromEntries(dateFmt(tz).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const y = Number(p.year); const mo = Number(p.month) - 1; const d = Number(p.day);
  return { y, mo, d, offset: Date.UTC(y, mo, d, Number(p.hour), Number(p.minute), Number(p.second)) - Math.floor(t / 1000) * 1000 };
}
/** Okamžik místní půlnoci dne (y, mo, d; přetečení dne povoleno) v pásmu. Půlnoc v Praze nikdy nepadá do mezery letního času. */
function localMidnight(y, mo, d, tz) {
  const utc = Date.UTC(y, mo, d);
  return utc - localParts(utc - localParts(utc, tz).offset, tz).offset;
}

/** Platný `workWeek` = { days: neprázdné ISO dny 1–7 bez opakování, timezone: pásmo známé Intl }; jinak null. */
export function validWorkWeek(ww) {
  if (!ww || typeof ww !== 'object' || !Array.isArray(ww.days) || ww.days.length === 0 || typeof ww.timezone !== 'string') return null;
  if (!ww.days.every((x) => Number.isInteger(x) && x >= 1 && x <= 7) || new Set(ww.days).size !== ww.days.length) return null;
  try { dateFmt(ww.timezone); } catch { return null; }
  return ww;
}

/** Pracovní čas (ms) v intervalu [start, end): celé místní dny (00:00–24:00) s ISO dnem v `workWeek.days`; skutečná délka dne (23 / 25 h přes letní čas). */
export function workTimeBetween(start, end, ww) {
  const s = +start; const e = +end;
  if (!(e > s)) return 0;
  const { y, mo, d } = localParts(s, ww.timezone);
  let total = 0;
  for (let i = 0; i < 400; i += 1) {
    const a = localMidnight(y, mo, d + i, ww.timezone);
    if (a >= e) break;
    const iso = ((new Date(Date.UTC(y, mo, d + i)).getUTCDay() + 6) % 7) + 1;
    if (ww.days.includes(iso)) total += Math.max(0, Math.min(localMidnight(y, mo, d + i + 1, ww.timezone), e) - Math.max(a, s));
  }
  return total;
}

/** Konec pracovní části týdne = místní 00:00 dne příštího resetu (pondělí se počítá jen od resetu 22:00, ne před ním). */
export function workWeekEnd(reset, ww) {
  const { y, mo, d } = localParts(reset.getTime(), ww.timezone);
  return localMidnight(y, mo, d + 7, ww.timezone);
}

/** Jednotky jednoho živého spuštění (druh × model); neznámé = nejvyšší odhad (fail safe). */
export const unitsOf = (e, tw) => tw.unitsPerRun[`${e.druh}:${e.model}`] ?? Math.max(...Object.values(tw.unitsPerRun));
// #1068: řádky `stitek` (štítek Dispečerem, skript bez LLM) nejsou běh Routine — do jednotek ani podílu Opusu se nepočítají.
const firedLive = (entries) => entries.filter((e) => e.mode === 'live' && isStarted(e) && e.druh !== 'stitek');
const unitsBetween = (entries, from, to, tw) => firedLive(entries).filter((e) => Date.parse(e.ts) > from && Date.parse(e.ts) <= to).reduce((s, e) => s + unitsOf(e, tw), 0);

/** Měření od resetu (control.measurements + soubor), seřazená podle času; neplatná se zahodí. */
export function measurementsSince(control, filePct, reset) {
  const all = [...(control?.measurements ?? []), ...(filePct ? [filePct] : [])]
    .filter((m) => Number.isFinite(m?.pct) && m.pct >= 0 && m.pct <= 100 && Number.isFinite(Date.parse(m.ts)) && (!reset || Date.parse(m.ts) >= reset.getTime()));
  return all.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

/** pctPerUnit z dvojic měření (EWMA, ořez 0,25×–4× počáteční). Bez dvojice = počáteční hodnota. */
export function calibrate(measurements, entries, tw) {
  const p0 = tw.pctPerUnitInitial;
  let p = p0;
  for (let i = 1; i < measurements.length; i += 1) {
    const a = measurements[i - 1];
    const b = measurements[i];
    const du = unitsBetween(entries, Date.parse(a.ts), Date.parse(b.ts), tw);
    const dp = b.pct - a.pct;
    if (du <= 0 || dp < 0) continue;
    const ratio = Math.min(4 * p0, Math.max(0.25 * p0, dp / du));
    p = tw.ewmaAlpha * ratio + (1 - tw.ewmaAlpha) * p;
  }
  return p;
}

// POUCENI(#2017): 30. 11. limit účtu — Routines padaly USAGE_LIMIT_REACHED ~12 h, pulpit ukazoval 🟢 a Dispečer dál spouštěl naprázdno.
// Zaseknutí = ≥ minFailed živých běhů bez převzetí (neprevzato / bez-vysledku) za windowMin a žádný převzatý → owner 🔴; bez uloženého stavu.
// Z knihy jen ts, mode, druh, vysledek, vysledekTs. Test: token-watch-v55.test.mjs.
const TAKEN = new Set(['uspech', 'beze-zmeny', 'ceka-kontroly', 'neuspech', 'otazka']);
const NOT_TAKEN = new Set(['neprevzato', 'bez-vysledku']);
const posInt = (v, d) => (Number.isInteger(v) && v > 0 ? v : d);
const eventTs = (e) => { const r = Date.parse(e.vysledekTs); return Number.isFinite(r) ? r : Date.parse(e.ts); };
/** Routines nepřebírají práci? `opts` = tw.routinesStall { windowMin (120), minFailed (3) }; chybějící / neplatné = výchozí. Čas záznamu = vysledekTs, jinak ts. */
export function routinesStall(entries, now, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const windowMin = posInt(o.windowMin, 120);
  const minFailed = posInt(o.minFailed, 3);
  const to = now.getTime();
  const recent = (Array.isArray(entries) ? entries : []).filter((e) => e?.mode === 'live' && e.druh && e.druh !== 'stitek')
    .map((e) => ({ v: e.vysledek, t: eventTs(e) })).filter((x) => Number.isFinite(x.t) && x.t > to - windowMin * 60_000 && x.t <= to);
  const fails = recent.filter((x) => NOT_TAKEN.has(x.v));
  const taken = recent.some((x) => TAKEN.has(x.v));
  return { stalled: fails.length >= minFailed && !taken, failed: fails.length, lastTs: fails.length ? new Date(Math.max(...fails.map((x) => x.t))).toISOString() : null, windowMin, minFailed };
}
const windowText = (min) => (min % 60 === 0 ? `${min / 60} h` : `${min} min`);
const hhmm = (iso, timeZone = 'UTC') => { try { return new Date(iso).toLocaleTimeString('cs-CZ', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); } catch { return '—'; } };

/** Platný override pojistky z ovládání (notify): { pct: celé 80–99, until: ISO v budoucnu } → { pct, until }; jinak null (fail safe = pojistka z konfigurace). */
export function validSafetyOverride(o, now) {
  if (!o || !Number.isInteger(o.pct) || o.pct < 80 || o.pct > 99 || typeof o.until !== 'string') return null;
  const u = Date.parse(o.until);
  return Number.isFinite(u) && u > now.getTime() ? { pct: o.pct, until: o.until } : null;
}
/** Čas `until` pro lidi (`D. M. HH:MM` v pásmu z configu); výchozí pásmo UTC. */
export function fmtUntil(iso, tz = 'UTC') {
  try { return new Date(iso).toLocaleString('cs-CZ', { timeZone: tz, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); } catch { return String(iso); }
}
/** Okamžik příštího resetu týdne po `now` (Date) nebo null při nečitelné konfiguraci. */
export function nextReset(now, wr) {
  const last = lastReset(now, wr);
  return last ? lastReset(new Date(last.getTime() + WEEK + 3 * 3_600_000), wr) : null;
}

/**
 * Celý odhad: { reset, plan, used, measured, measuredAt, pctPerUnit, pace24, forecast, opusShare, stage, reasons }.
 * `control` = { measurements: [{ ts, pct }], paused, corrupt? } (notify), `filePct` = { ts, pct } | null.
 */
export function assess({ now, entries, control, filePct = null, tw, models = DEFAULT_MODELS }) {
  const reasons = [];
  const reset = lastReset(now, tw.weekReset);
  const since = reset ? reset.getTime() : now.getTime() - WEEK;
  const ms = measurementsSince(control, filePct, reset);
  const pctPerUnit = calibrate(ms, entries, tw);
  const last = ms.at(-1);
  const used = last ? last.pct + unitsBetween(entries, Date.parse(last.ts), now.getTime(), tw) * pctPerUnit : unitsBetween(entries, since, now.getTime(), tw) * pctPerUnit;
  // #1121: pracovní týden — plán = podíl uplynulého pracovního času × (100 − rezerva), zbývají jen pracovní dny; bez `workWeek` rovnoměrně přes 7 dní.
  const ww = tw.workWeek === undefined ? null : validWorkWeek(tw.workWeek);
  if (tw.workWeek !== undefined && !ww) reasons.push('neplatný workWeek — plán rovnoměrně přes 7 dní');
  const wwEnd = ww && reset ? workWeekEnd(reset, ww) : null;
  const wwTotal = wwEnd ? workTimeBetween(since, wwEnd, ww) : 0;
  const workWeek = wwTotal > 0;
  const elapsed = workWeek ? workTimeBetween(since, Math.min(now.getTime(), wwEnd), ww) : now.getTime() - since;
  // POUCENI(#1355): 16. 11. 90 % = plán 90 % → Teamwain stála 10 h a ~10 % limitu do resetu propadlo. V posledních `endgame.reserveHours` h
  // platí `endgame.reservePct` (3 %); chybějící / neplatné klíče = dřívější rezerva `reservePct` (fail safe = větší rezerva). Test: token-watch-reserve.test.mjs.
  const hoursToReset = reset ? (since + WEEK - now.getTime()) / 3_600_000 : Infinity;
  const eg0 = tw.endgame;
  const egRes = Number(eg0?.reservePct);
  const egHours = Number(eg0?.reserveHours);
  const reserveNow = Boolean(eg0) && typeof eg0.reservePct === 'number' && typeof eg0.reserveHours === 'number' && egHours > 0 && egRes >= 0 && egRes <= 20 && egRes < tw.reservePct && hoursToReset <= egHours ? egRes : tw.reservePct;
  const plan = workWeek ? (elapsed / wwTotal) * (100 - reserveNow) : Math.min(100, ((now.getTime() - since) / WEEK) * 100);
  // POUCENI(#1450): okno tempa 24 h nesmí sahat přes reset (`since`) — dojezd minulého týdne dával po /limit 1 falešnou 🔴 (16. 11.).
  // Okno kratší než 6 h = tempo neznámé (0, nebrzdit); bez přepočtu na 24 h. Test: token-watch-reset.test.mjs.
  const paceFrom = Math.max(now.getTime() - DAY, since);
  const pace24 = now.getTime() - paceFrom < 6 * 3_600_000 ? 0 : unitsBetween(entries, paceFrom, now.getTime(), tw) * pctPerUnit;
  const daysLeft = workWeek ? workTimeBetween(now.getTime(), wwEnd, ww) / DAY : Math.max(0, (since + WEEK - now.getTime()) / DAY);
  const forecast = used + pace24 * daysLeft;
  const live = firedLive(entries).filter((e) => Date.parse(e.ts) > since);
  const allU = live.reduce((s, e) => s + unitsOf(e, tw), 0);
  const opusShare = allU > 0 ? live.filter((e) => e.model === models.large).reduce((s, e) => s + unitsOf(e, tw), 0) / allU : 0;
  // POUCENI(#1383): tokeny hlídá vlastník projektu; odhad z jednotek nevidí ruční sessions ani Chat (17. 11.: odhad 10 %, skutečnost 5 %) — brzdí jen pojistka z měření.
  // `mode: 'owner'`: 🟢, kromě změřené spotřeby ≥ `safetyPct` (🔴) a ruční pauzy (⛔); odhad, tempo, předpověď, plán, Opus ani stáří měření stupeň nemění. Test: token-watch-r2.test.mjs.
  if (tw.mode === 'owner') {
    const measuredUsed = last ? last.pct : 0;
    // POUCENI(#1617): pojistka 90 % v závěru týdne (≤ endgame.reserveHours h) propálila ~10 % limitu před resetem — práh je pak 100 − rezerva (97).
    // `/pojistka N` z ovládání (notify) (control.safetyPctOverride, 80–99, do příštího resetu) má přednost; neplatný / prošlý override = 90 (fail safe). Test: token-watch-r2.test.mjs, dispatch-pojistka.test.mjs.
    const baseSafety = Number.isFinite(tw.safetyPct) ? tw.safetyPct : 90;
    const ov = validSafetyOverride(control?.safetyPctOverride, now);
    const endgameSafety = reserveNow < tw.reservePct;
    const safetyPct = ov ? ov.pct : endgameSafety ? 100 - reserveNow : baseSafety;
    const safetySource = ov ? `notify, do ${fmtUntil(ov.until, tw.weekReset?.timezone)}` : endgameSafety ? 'závěr týdne' : null;
    const overSafety = measuredUsed >= safetyPct;
    const rs = routinesStall(entries, now, tw.routinesStall); // V55 (#2017): zaseknutí Routines = nejméně 🔴, ruční pauza ⛔ má přednost
    const ownerStage = control?.paused ? '⛔' : overSafety || rs.stalled ? '🔴' : '🟢';
    const why = control?.paused ? ['ruční pauza (/teamwain start)'] : [
      ...(overSafety ? [`změřená spotřeba ${measuredUsed.toFixed(0)} % ≥ pojistka ${safetyPct} %${safetySource ? ` (${safetySource})` : ''}`] : []),
      ...(rs.stalled ? [`Routines nepřebírají práci (${rs.failed}× bez převzetí za ${windowText(rs.windowMin)}) — pravděpodobně limit účtu`] : []),
    ];
    const maxMeasureAgeH = Number.isFinite(tw.thresholds?.maxMeasureAgeH) ? tw.thresholds.maxMeasureAgeH : 24;
    return { reset, plan, used: measuredUsed, estimatedUsed: used, measured: Boolean(last), measuredAt: last?.ts ?? null, pctPerUnit, pace24, daysLeft, forecast, opusShare, stage: ownerStage, paused: Boolean(control?.paused), workWeek, estimated: false, endgame: false, reservePct: reserveNow, baseReservePct: tw.reservePct, mode: 'owner', safetyPct, safetySource, overSafety, routinesStall: rs, maxMeasureAgeH, reasons: why };
  }
  const T = tw.thresholds;
  const dayOfWeek = elapsed / DAY;
  let stage = '🟢';
  const bump = (s, why) => { if (STAGES.indexOf(s) > STAGES.indexOf(stage)) stage = s; reasons.push(why); };
  if (!reset) bump('🟡', 'chybí platný weekReset');
  if (control?.corrupt) bump('🟡', 'stav Hlídače je nečitelný');
  if (!last || now.getTime() - Date.parse(last.ts) > T.maxMeasureAgeH * 3_600_000) bump('🟡', 'žádné měření za 24 h (pošlete /limit NN)');
  if (used > plan + T.yellowAheadPct) bump('🟡', `spotřeba ${used.toFixed(0)} % > plán ${plan.toFixed(0)} % + ${T.yellowAheadPct}`);
  if (used >= T.yellowEarlyPct && dayOfWeek < T.yellowEarlyDay) bump('🟡', `≥ ${T.yellowEarlyPct} % před ${T.yellowEarlyDay}. dnem`);
  // #1096: podíl Opusu je z malého vzorku šum (2–3 běhy = 100 %) → pravidlo až od `opusShareMinUsedPct` % spotřeby NEBO `opusShareMinRuns` běhů; bez klíčů platí dřív (vždy).
  const opusSampleOk = tw.opusShareMinUsedPct === undefined && tw.opusShareMinRuns === undefined
    || used >= (tw.opusShareMinUsedPct ?? Infinity) || live.length >= (tw.opusShareMinRuns ?? Infinity);
  // #1110: podíl Opusu je cena už započtená ve spotřebě (unitsPerRun) → s `opusShareAffectsStage: false` jen informuje (tokensLine);
  // jinak Opus fronta (forbidden = jen Opus) zvedne 🟡 a Teamwain se zablokuje sama sebou. Chybějící klíč = dřívější chování.
  const opusShareGates = tw.opusShareAffectsStage !== false;
  if (opusShareGates && opusSampleOk && opusShare > tw.opusSharePlan) bump('🟡', `podíl Opusu ${(opusShare * 100).toFixed(0)} % > ${(tw.opusSharePlan * 100).toFixed(0)} %`);
  // POUCENI(#983): předpověď brzdí jen nad plánem (plán končí na 100 − rezerva, šum tempa by v plánu brzdil) a odhad bez čerstvého měření
  // zvedne nejvýš 🟡 (⛔ → 🔴). Chybějící `thresholds.freshMeasureH` = dřívější chování (fail closed). Test: token-watch.test.mjs (k).
  const gated = T.freshMeasureH !== undefined;
  const ageH = last ? (now.getTime() - Date.parse(last.ts)) / 3_600_000 : Infinity;
  const estimated = gated && ageH > T.freshMeasureH;
  const overPlan = !gated || used > plan;
  // POUCENI(#1125): tempo brzdí jen nad plánem (pod plánem je šum jednoho dne, 11. 11. 🟡 při 30 % proti plánu 42 %); bez `freshMeasureH` jako dřív.
  if (pace24 > tw.dailyPacePct && overPlan) bump('🟡', `tempo ${pace24.toFixed(0)} %/den > ${tw.dailyPacePct} %`);
  const askWhy = `odhad ${used.toFixed(0)} % (${last ? `měření před ${Math.round(ageH)} h` : 'bez měření'}) — pošlete /limit NN`;
  const strong = (stg, why) => { if (estimated) bump(stg === '⛔' ? '🔴' : '🟡', stg === '⛔' ? `${askWhy}; pojistka 🔴` : askWhy); else bump(stg, why); };
  if (forecast > 100 - reserveNow && overPlan) bump('🟡', `předpověď ${forecast.toFixed(0)} % ubírá rezervu ${reserveNow} %`);
  // POUCENI(#1328): pevný práh 80 / 95 % těsně před resetem zastaví Teamwain zbytečně (84 % 37 h před resetem); v závěru týdne (`endgame.hours`)
  // platí `endgame.redPct` / `stopPct`, brzdí předpověď ≥ 100 %. Chybějící `endgame` = dřívější chování. Test: token-watch.test.mjs (m).
  const eg = tw.endgame;
  const endgame = Boolean(eg) && hoursToReset <= eg.hours;
  const redAt = endgame ? eg.redPct : T.redPct;
  const stopAt = endgame ? eg.stopPct : T.stopPct;
  if (endgame) reasons.push(`závěr týdne (≤ ${eg.hours} h do resetu): 🔴 od ${eg.redPct} %, ⛔ od ${eg.stopPct} %`);
  if (used >= redAt) strong('🔴', `spotřeba ≥ ${redAt} %`);
  if (forecast >= 100 && overPlan) strong('🔴', 'předpověď vyčerpání před resetem');
  if (used >= stopAt) strong('⛔', `spotřeba ≥ ${stopAt} %`);
  if (control?.paused) { stage = '⛔'; reasons.push('ruční pauza (/teamwain start)'); }
  return { reset, plan, used, measured: Boolean(last), measuredAt: last?.ts ?? null, pctPerUnit, pace24, daysLeft, forecast, opusShare, stage, paused: Boolean(control?.paused), workWeek, estimated, endgame, reservePct: reserveNow, baseReservePct: tw.reservePct, reasons };
}

/**
 * Je kandidát „bezpečnostní“? implementátor / opravář s opusPaths; Recenzent B jen když PR mění oprávnění, podpisy nebo autonomii
 * (review-model.mjs, #1017) — `reviewOpus` chybí / nejasné = bezpečnost (fail closed), značka `recenzent-wait:opus` (`forceOpus`) taky.
 */
export function isSecure(c, paths) {
  if (c.druh === 'implementator') return touchesNeedOpus(c.touches, paths);
  if (c.druh === 'opravar') return filesNeedOpus(c.files, paths);
  if (c.druh === 'chat') return true; // SAMOCHOD-9 (#1159): recenze rizika B = bezpečnost (🟢 a 🟡 na Opusu); 🔴 / ⛔ níž nic
  if (c.druh === 'recenzent') return c.risk !== 'A' && (c.reviewOpus !== false || c.forceOpus === true || c.kod === true);
  return false;
}

/**
 * Omezení podle stupně → povolený model nebo null (nespouštět). `model` = model po eskalaci, `base` = před eskalací.
 * 🟡: Opus jen bezpečnost nebo hotfix (jinak Sonnet), Implementátor jen priority 1 nebo hotfix. 🔴: jen Opravář / Implementátor s opusPaths NEBO hotfix
 * (sjednocení, #938). ⛔ / pauza: nic. Recenzent B bez oprávnění (#1017) ve 🟡 → `sonnet` = jen Routine `recenzent-b-sonnet`
 * (routineFor s rizikem); vypnutá = nespouští se (nikdy Recenzent A). Cesty jen pro Opus (`forbidden` = opusOnlyTouches, #999/#1127): jen Opus, ve 🟢 vždy, ve 🟡 jako bezpečnost
 * (Implementátor jen priorita 1 nebo hotfix, Opravář bez omezení), ve 🔴 nic. Zbytek Teamwain = běžná pravidla stupňů (#1127).
 * POUCENI(#947): 🟡 nesmí být na hotfix přísnější než 🔴 — oprava produkce v úsporném režimu (výchozí po přepnutí) by jinak stála.
 */
export function gateByStage(c, { model, base, stage, paths, models = DEFAULT_MODELS }) {
  if (stage === '⛔') return null;
  // POUCENI(#1127): cesty jen pro Opus nikdy na Sonnetu (🟡 by přeznačil) a nikdy ve 🔴 (hotfix to neobejde; kromě Recenzenta s chat-ok / hotfix na Opusu, viz POUCENI(#1341)); ve 🟡 jako bezpečnost.
  // Test: opus-only.test.mjs. Zbytek Teamwain (workflowy, scripts/release …) jde běžnou cestou níž.
  // POUCENI(#1341): 15. 11. ve 🔴 hotová PR s chat-ok ~4 h bez štítku — Recenzent (A i B) ve 🔴 jen s chat-ok / hotfix (levný, odblokuje hotovou práci).
  // Test: token-watch-red.test.mjs.
  if (stage === '🔴' && c.druh === 'recenzent') return (c.forbidden && model !== models.large) ? null : c.chatOk === true || c.hotfix === true ? model : null;
  if (c.forbidden) {
    if (model !== models.large || stage === '🔴') return null;
    if (stage === '🟡' && c.druh === 'implementator' && Number(c.headerPriority) !== 1 && !c.hotfix) return null;
    return model;
  }
  const secure = isSecure(c, paths);
  if (stage === '🔴') return ['opravar', 'implementator'].includes(c.druh) && (secure || c.hotfix) ? model : null;
  if (stage === '🟡') {
    if (c.druh === 'implementator' && Number(c.headerPriority) !== 1 && !c.hotfix) return null;
    if (model === models.large && !secure && !c.hotfix) return models.medium;
  }
  return model;
}

/** Řádek „Tokeny“ pro `stav` a notify (bez textu z GitHubu). */
export function tokensLine(a, now) {
  const age = a.measuredAt ? `měřeno před ${Math.round((now.getTime() - Date.parse(a.measuredAt)) / 3_600_000)} h` : 'bez měření — pošlete /limit NN';
  if (a.mode === 'owner') {
    // V55 (#2017): staré měření jen informuje (stupeň nemění, #1383); zaseknutí Routines je vidět i na pulpitu.
    const stale = a.measuredAt && now.getTime() - Date.parse(a.measuredAt) > (a.maxMeasureAgeH ?? 24) * 3_600_000 ? ' · ⚠️ měření staré, pošlete /limit NN' : '';
    const stall = a.routinesStall?.stalled ? ' · ⚠️ Routines nepřebírají práci' : '';
    return `Tokeny: ${a.stage} ${a.used.toFixed(0)} % (${age}) · odhad ~${(a.estimatedUsed ?? a.used).toFixed(0)} % · plán ${a.plan.toFixed(0)} %${a.safetySource ? ` · pojistka ${a.safetyPct} % (${a.safetySource})` : ''}${a.paused ? ' · PAUZA' : ''}${stale}${stall}`;
  }
  return `Tokeny: ${a.stage} ${a.used.toFixed(0)} %${a.estimated ? ' (odhad)' : ''} (plán ${a.plan.toFixed(0)} %) · Opus ${(a.opusShare * 100).toFixed(0)} % · předpověď ${a.forecast.toFixed(0)} % do resetu · ${age}${a.endgame ? ' · závěr týdne' : ''}${a.reservePct !== undefined && a.reservePct !== a.baseReservePct ? ` · rezerva ${a.reservePct} %` : ''}${a.paused ? ' · PAUZA' : ''}`;
}

/** Zpráva při změně stupně (jednou na změnu). */
/** `timeZone` = pásmo z configu pro časy ve zprávě (výchozí UTC). */
export function stageMessage(a, { timeZone = 'UTC' } = {}) {
  const rs = a.routinesStall;
  if (a.mode === 'owner' && a.stage === '🔴' && rs?.stalled && a.overSafety !== true) {
    const w = windowText(posInt(rs.windowMin, 120));
    return `🔴 Routines nepřebírají práci (${Number(rs.failed) || 0}× za ${w}, poslední ${rs.lastTs ? hhmm(rs.lastTs, timeZone) : '—'}) — pravděpodobně limit účtu. Spouští se jen bezpečnost; po ${w} bez chyb se Teamwain rozjede sama. Stav limitu: /limit NN.`;
  }
  if (a.mode === 'owner' && a.stage === '🔴') return `🔴 Tokeny ${a.used.toFixed(0)} % (změřeno, pojistka ${a.safetyPct} %${a.safetySource ? `, ${a.safetySource}` : ''}). Pokračuje jen bezpečnost. /teamwain pauza = zastavit vše.`;
  if (a.stage === '🔴') return `🔴 Tokeny ${a.used.toFixed(0)} % (předpověď ${a.forecast.toFixed(0)} % do resetu). Pokračuje jen bezpečnost. /teamwain pauza = zastavit vše.`;
  if (a.stage === '⛔') return `⛔ Teamwain stojí: ${a.paused ? 'ruční pauza (/teamwain start)' : `tokeny ${a.used.toFixed(0)} %, zpět po resetu týdne`}.`;
  if (a.stage === '🟡') return `🟡 Teamwain v úsporném režimu${a.workWeek ? ' (plán po–pá)' : ''}: ${a.reasons.slice(0, 2).join('; ')}. Stojí: Opus mimo bezpečnost, priorita > 1.`;
  return `🟢 Teamwain v tempu: ${a.used.toFixed(0)} % (plán ${a.plan.toFixed(0)} %).`;
}
