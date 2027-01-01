// Ported from <upstream> scripts/ops/lib/flow-report.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l3) are listed in docs/rozhodnuti/T2l3-hlidace.md
// Port change (T2l3): the notify channel is `notify` = { ok, send(text, { silent, alert }) } (the core does not know its kind); the time zone of times and of the quiet hours is `timeZone` (default DEFAULT_TIME_ZONE); `actors` / `labelRules` go to `detectFlow`. Everything else 1:1.
// scripts/ops/lib/flow-report.mjs — HLIDAC-TOKU-3B (#1560) + HLIDAC-TOKU-4 (#1896): skladatel hlídače toku (návrh § 6) — příznaky → jedna věta „proč stojí“.
// `flowWatch.live: false` = stín: jen řádky do journalu a sekce „Tok (stín)“ ve stavu (#1210), žádné odeslání.
// `flowWatch.live: true` = navíc notify kanál přes odesílač hlídačů (`notify`, žádný nový token): seskupení podle příčiny, dedup stav + položka + SHA,
// 1 zpráva → po 2× limitu 1 připomínka → ticho, „✅ vyřešeno“ po zmizení, ticho 22–07 v pásmu projektu (v noci jen dopad na produkci, ráno souhrn).
// Ven jen čísla, pevné stavy a vlastníci — text z GitHubu nikdy.
//
// POUCENI(#1896): odeslání se ukládá PŘED odesláním (at-most-once, vzor POUCENI(#1220)); uložení selže = neposílat, odeslání selže = neopakovat.
// Test: core/dispatch/__tests__/flow-report.test.mjs (live: dedup, připomínka, noc, zápis před odesláním).
import { quiet } from '#core/approval/recenzent-code.mjs';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';
import { detectFlow, flowWatchStep, normalizeFlow } from './flow-watch.mjs';
import { pragueStamp } from './start-watch.mjs';
import { OWNER_ROLE, roleLabel } from './owner-names.mjs';
import { tasksFromIssues, unblockScores, dependentsScore } from './unblock-score.mjs';

const MAX_ROWS = 10;

/** Pevné věty „proč stojí“ podle stavu (zjistitelná příčina ze snímku; text z GitHubu se nepoužije). */
const WHY = Object.freeze({
  zadani: 'zadání čeká na Chat / Revizora',
  've-fronte': 'fronta stojí — nic spustitelného (závislost, strop nebo tokeny)',
  session: 'session běží dlouho bez PR — nezačala, spadla, nebo STOP',
  'recenze-A': 'PR čeká na recenzi A (Routine nespuštěna, nebo CI červené)',
  'ceka-na-kod': 'PR čeká na vydaný kód Recenzenta B pro hlavu',
  'schvaleno-bez-stitku': 'PR je schválené, štítek ready-to-ship záměrně odložen',
  'ceka-na-chat': 'PR čeká na chat-ok od Chatu',
  opravar: 'PR čeká na Opraváře nebo vyčerpal pokusy',
  'needs-human': 'PR je blokované štítkem — rozhodne člověk',
  'chat-ok': 'PR má chat-ok, ale ne ready-to-ship',
  ready: 'ready-to-ship, ale nesloučené — brána, runner nebo otisky',
  'ceka-na-klepnuti-B': 'riziko B čeká na klepnutí vlastníka (nebo žádost chybí)',
  brana: 'brána check:full běží dlouho — runner nebo červená',
  nasazeni: 'nasazení po sloučení stojí — okno nebo deploy červený',
  overeno: 'chybí provozní ověření (INTEGRACE-3)',
  sirotek: 'PR bez události — nikdo na něj nesáhl',
});

const target = (r) => (r.target == null ? 'fronta' : `#${r.target}`);
/** Jedna věta na řádek; stabilní bez stáří (jen čas od), ať se tělo #1210 nepřepisuje každý tick. */
export const rowSentence = (r, timeZone = DEFAULT_TIME_ZONE, who = {}) => `• ${r.state} ${target(r)} · drží ${roleLabel(r.owner, who.names, who.actors)} · od ${pragueStamp(r.since, timeZone)} (limit ${r.limit} min) — ${WHY[r.state] ?? 'neznámý stav'}`;

/** Sekce „Tok (stín)“ / „Tok“ (live); řazení: kritičnost (skóre odblokování) ↓, číslo ↑. */
export function flowSection(over, { score = () => 0, live = false, timeZone = DEFAULT_TIME_ZONE, who = {} } = {}) {
  const sorted = [...over].sort((a, b) => score(b) - score(a) || (a.target ?? 0) - (b.target ?? 0));
  const rows = sorted.slice(0, MAX_ROWS).map((r) => rowSentence(r, timeZone, who));
  if (sorted.length > MAX_ROWS) rows.push(`• … a ${sorted.length - MAX_ROWS} dalších`);
  return [live ? 'Tok:' : 'Tok (stín):', ...(rows.length ? rows : ['• nic nestojí nad limitem'])].join('\n');
}

const MIN_MS = 60_000;
const MAX_SENT = 100;
/** Stavy s dopadem na produkci — smí do notify kanálu i v tichých hodinách (návrh § 6 bod 4). */
export const PROD_STATES = Object.freeze(['nasazeni']);
const needsYou = (r) => r.owner === OWNER_ROLE;
const ids = (r) => `${r.key}:${r.sha}`;

/** Stav odeslání ve watch.json (`flowWatch.sent` = { klíč: { at, state, target, owner, r } }, `flowWatch.night` = v noci něco čeká na ráno). */
export function normalizeSent(raw) {
  const sent = {};
  for (const [k, v] of Object.entries(raw?.sent && typeof raw.sent === 'object' ? raw.sent : {}).slice(0, MAX_SENT)) {
    if (typeof k === 'string' && v && Number.isFinite(Date.parse(v.at)) && Object.hasOwn(WHY, v.state)) sent[k] = { at: v.at, state: v.state, target: Number.isInteger(v.target) ? v.target : null, owner: typeof v.owner === 'string' ? v.owner : '', r: v.r === 1 ? 1 : 0 };
  }
  return { sent, night: raw?.night === true };
}

const block = (state, rows, prefix = '', timeZone = DEFAULT_TIME_ZONE, who = {}) => {
  const r0 = rows[0];
  const you = rows.some(needsYou) ? 'ano' : 'ne';
  return `${prefix}⏸️ ${WHY[state] ?? 'neznámý stav'}: ${rows.map(target).join(', ')} · drží ${roleLabel(r0.owner, who.names, who.actors)} · od ${pragueStamp(r0.since, timeZone)} (limit ${r0.limit} min)\nPotřebuje vás: ${you}`;
};
const byState = (rows) => { const m = new Map(); for (const r of rows) m.set(r.state, [...(m.get(r.state) ?? []), r]); return m; };

/**
 * Čistá funkce: co poslat v tomto ticku. Seskupení podle příčiny (stav), dedup klíčem stav + položka + SHA, eskalace 1 zpráva → po 2× limitu
 * 1 připomínka → ticho; zmizelá příčina = „✅ vyřešeno“. V tichých hodinách jen PROD_STATES, ostatní ráno souhrnem.
 * @returns {{ text: string|null, alert: string|null, next: { sent, night } }}
 */
export function flowLivePlan({ over, prev, now, timeZone = DEFAULT_TIME_ZONE, who = {} }) {
  const { sent, night: wasNight } = normalizeSent(prev);
  const night = quiet(now, timeZone);
  const next = { ...sent };
  const fresh = [], remind = [], resolved = [];
  let held = false;
  for (const r of over) {
    if (night && !PROD_STATES.includes(r.state)) { held = true; continue; }
    const id = ids(r);
    const s = sent[id];
    if (!s) { fresh.push(r); next[id] = { at: now.toISOString(), state: r.state, target: r.target, owner: r.owner, r: 0 }; } else if (s.r === 0 && now.getTime() - Date.parse(r.since) >= 2 * r.limit * MIN_MS) { remind.push(r); next[id] = { ...s, r: 1 }; }
  }
  const live = new Set(over.map(ids));
  for (const [id, s] of Object.entries(sent)) if (!live.has(id) && (!night || PROD_STATES.includes(s.state))) { resolved.push(s); delete next[id]; }
  const parts = [];
  if (!night && wasNight && fresh.length) parts.push('☀️ Ranní souhrn (ticho 22–07):');
  for (const [st, rows] of byState(fresh)) parts.push(block(st, rows, '', timeZone, who));
  for (const [st, rows] of byState(remind)) parts.push(block(st, rows, '🔁 Připomínka: ', timeZone, who));
  for (const [st, rows] of byState(resolved)) parts.push(`✅ Vyřešeno: ${st} ${rows.map(target).join(', ')}`);
  const pending = [...fresh, ...remind];
  const alert = pending.some((r) => PROD_STATES.includes(r.state)) ? 'nasazeni-selhalo' : pending.some(needsYou) ? 'ceka-na-vlastnika' : null;
  const keys = Object.keys(next).slice(-MAX_SENT);
  return { text: parts.length ? parts.join('\n\n') : null, alert, silent: !alert, next: { sent: Object.fromEntries(keys.map((k) => [k, next[k]])), night: night ? (held || wasNight) : false } };
}

/** Odeslání (live): stav uložen PŘED odesláním; uložení selže = neposílat; odeslání selže = řádek, bez opakování (at-most-once). */
async function flowSend({ over, prev, now, notify, save, timeZone, who }) {
  const plan = flowLivePlan({ over, prev, now, timeZone, who });
  const lines = [];
  const short = (err) => String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 60);
  const prevSent = normalizeSent(prev);
  if (!plan.text) return { sent: plan.next, lines };
  try { save?.(plan.next); } catch (err) { return { sent: prevSent, lines: [`tok: stav nejde uložit (${short(err)}) — zpráva se neposlala, zkusí se příště`] }; }
  try { await notify.send(plan.text, { silent: plan.silent, alert: plan.alert }); } catch (err) { lines.push(`tok: notify selhal (${short(err)}) — zpráva se neopakuje (at-most-once)`); }
  return { sent: plan.next, lines };
}

/**
 * Tick Dispečera: bez zápisu na GitHub. Odeslání jen při `cfg.flowWatch.live === true`, `live` (tick, ne `stav`) a platném `notify`;
 * `save(state)` = okamžité uložení klíče flowWatch do watch.json. Chyba = řádek, tick dál (POUCENI(#1270)).
 * @returns {Promise<{ state: object|null, lines: string[], section: string }>}  `state` se rozprostře do watch.json (klíč flowWatch).
 */
export async function flowTick({ snap, tick, stalls = [], now, prev, cfg, labels, wq, notify = null, live = false, save = null, actors = [], sessionBots = [], labelRules, timeZone = DEFAULT_TIME_ZONE, names = null }) {
  const fc = cfg?.flowWatch;
  const who = { names, actors }; // T2l4: the owner's shown name (owner-names.mjs)
  if (!fc || fc.enabled === false) return { state: null, lines: [], section: '' };
  try {
    // POUCENI(#1640): stalls may be a thunk evaluated here, inside try — an error is a line, the tick goes on.
    const st = typeof stalls === 'function' ? stalls() : stalls;
    const items = detectFlow({ snap, tick, labels, stalls: st, now, limits: fc.limits, actors, sessionBots, labelRules });
    const r = flowWatchStep({ items, now, state: prev, limits: fc.limits });
    let score = () => 0;
    try {
      const tasks = tasksFromIssues(snap?.issues ?? [], wq);
      const prScores = unblockScores(snap?.prs ?? [], tasks);
      score = (x) => (x.state === 'sirotek' || !Number.isInteger(x.target) ? 0 : (prScores.get(x.target) ?? dependentsScore(x.target, tasks)).score ?? 0);
    } catch { /* řazení je jen kosmetika */ }
    const known = new Set(normalizeFlow(prev).reported);
    const fresh = r.over.filter((x) => !known.has(`${x.key}:${x.sha}`));
    const on = fc.live === true;
    const lines = fresh.map((x) => `${on ? 'tok' : 'tok (stín)'}: ${rowSentence(x, timeZone)}`);
    const state = { first: r.state.first, reported: [...new Set([...r.state.reported, ...fresh.map((x) => `${x.key}:${x.sha}`)])] };
    if (!on) return { state, lines, section: flowSection(r.over, { score, timeZone, who }) };
    const kept = normalizeSent(prev);
    if (live !== true || !notify?.ok || typeof notify.send !== 'function') return { state: { ...state, ...kept }, lines, section: flowSection(r.over, { score, live: true, timeZone, who }) };
    const out = await flowSend({ over: r.over, prev, now, notify, save: save ? (s) => save({ ...state, ...s }) : null, timeZone, who });
    return { state: { ...state, ...out.sent }, lines: [...lines, ...out.lines], section: flowSection(r.over, { score, live: true, timeZone, who }) };
  } catch (err) {
    return { state: prev ?? null, lines: [`tok (stín): chyba (${String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 80)}) — přeskočeno`], section: '' };
  }
}
