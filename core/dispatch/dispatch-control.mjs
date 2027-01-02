// Ported from <upstream> scripts/ops/lib/dispatch-t{elegram}.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the GENERAL part (commands and control state); the transport is in the notify adapter (lib/bot.mjs). Split of the upstream file: docs/rozhodnuti/T2l4-stav-ovladani.md; the brace in the file name only keeps the channel name out of core (docs/vazby.json), `{elegram}` is a one-item brace of the stamp syntax.
// Port change (T2l4): the core knows no chat service. The adapter (`notify.poll`) hands over only messages of an AUTHORISED sender as items `{ text, replyTo, date }`; this module turns commands into changes of
// control.json (pause, ceiling of parallel sessions, token guard, tempo, /limit measurements) and into veto / unveto numbers. The control file keeps the upstream format (`offset` = opaque cursor of the adapter).
// Commands only by exact regexes (nothing else of the text is used). control.json has ONE writer (the Dispatcher unit); the tick only reads it. Fail closed: an unreadable control file = paused.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { redactSecrets } from '#core/redact/index.mjs';
import { parseUnvetoCommand, parseVetoCommand } from './veto-bot.mjs';

export const CMD_TEAMWAIN = /^\/teamwain (pauza|start|stav)$/;
export const CMD_STROP = /^\/strop(?: (\S{1,12}))?$/;
export const CMD_POJISTKA = /^\/pojistka(?: (\S{1,12}))?$/;
export const CMD_TEMPO = /^\/tempo(?: (\S{1,12}))?$/;
export const CMD_LIMIT = /^\/limit (100|[1-9]?[0-9])$/;
export const ANSWER_LIMIT = /^(100|[1-9]?[0-9])$/;
/** Source word of a value set through the bot (state issue line `Řízení:`); upstream printed the name of its chat service here. */
export const CONTROL_SOURCE = 'bot';
const MAX_MEASUREMENTS = 50;
const DEFAULT_CEILING = 6;
const validCap = (v, ceiling) => (Number.isInteger(v) && v >= 1 && v <= ceiling ? v : null);
/** Ceiling of the ceiling set by the bot: `dispatch.bot.maxParallelSessionsCeiling` (missing = 6). */
export const stropCeiling = (cfg) => (Number.isInteger(cfg?.bot?.maxParallelSessionsCeiling) && cfg.bot.maxParallelSessionsCeiling >= 1 ? cfg.bot.maxParallelSessionsCeiling : DEFAULT_CEILING);
/**
 * SAMOCHOD-4 (#1125): work queue with the ceiling of parallel sessions overridden from control.json (`/strop N`). POUCENI(#1125): a value outside 1–ceiling, an unreadable control file
 * and a missing key = the configuration of the work queue (fail closed - the bot never raises the ceiling above its ceiling). `limits.stropBot` only for `stav`.
 */
export function withStrop(wq, cfg, control) {
  const cap = validCap(control?.maxParallelSessions, stropCeiling(cfg));
  const tempo = tempoOfControl(control); // DISPECER-TEMPO-1 (#1780): the tempo goes to planCaps through wq.limits.tempo
  const capChanged = cap !== null && cap !== wq.limits.maxParallelSessions;
  if (!capChanged && !tempo) return wq;
  return { ...wq, limits: { ...wq.limits, ...(capChanged ? { maxParallelSessions: cap, stropBot: true } : {}), ...(tempo ? { tempo } : {}) } };
}
const ASK_OPEN_MS = 3 * 3_600_000;
/** Tempo levels (#1780) - the enumeration; a value from the bot comes only from here. Diacritics and case are dropped (`úsporně` = `usporne`). */
export const TEMPO_LEVELS = ['usporne', 'normalne', 'naplno'];
/** Default level only for the text of the bot reply (= dispatch defaults › adaptive.defaultTempo; the match is pinned by dispatch-control.test). */
export const TEMPO_DEFAULT = 'naplno';
const TEMPO_LABEL = { usporne: 'úsporně', normalne: 'normálně', naplno: 'naplno' };
export const tempoLevel = (arg) => { const k = String(arg ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); return TEMPO_LEVELS.includes(k) ? k : null; };
const tempoOfControl = (c) => (c?.tempo && TEMPO_LEVELS.includes(c.tempo.level) && typeof c.tempo.until === 'string' && !Number.isNaN(Date.parse(c.tempo.until)) ? { level: c.tempo.level, until: c.tempo.until } : null);
const overrideOf = (c) => (c?.safetyPctOverride && Number.isInteger(c.safetyPctOverride.pct) && typeof c.safetyPctOverride.until === 'string' ? { pct: c.safetyPctOverride.pct, until: c.safetyPctOverride.until } : null);
const askFields = (c) => ({
  safetyPctOverride: overrideOf(c),
  askedAt: typeof c?.askedAt === 'string' && !Number.isNaN(Date.parse(c.askedAt)) ? c.askedAt : null,
  askId: Number.isInteger(c?.askId) ? c.askId : null,
  askWindow: typeof c?.askWindow === 'string' ? c.askWindow.slice(0, 40) : null,
  maxParallelSessions: Number.isInteger(c?.maxParallelSessions) ? c.maxParallelSessions : null,
  tempo: tempoOfControl(c),
});

/** control.json → object; missing = empty; unreadable = { corrupt: true, paused: true } - a manual pause is not lost (fail closed, #947); only `/teamwain start` clears it. */
export function readControl(file) {
  if (!existsSync(file)) return { measurements: [], paused: false, offset: 0 };
  try {
    const c = JSON.parse(readFileSync(file, 'utf8'));
    if (!c || typeof c !== 'object' || !Array.isArray(c.measurements ?? [])) throw new Error('shape');
    return { measurements: c.measurements ?? [], paused: c.paused === true, offset: Number.isInteger(c.offset) ? c.offset : 0, ...askFields(c) };
  } catch { return { measurements: [], paused: true, offset: 0, corrupt: true }; }
}

export function writeControl(file, c) {
  mkdirSync(dirname(file), { recursive: true });
  const out = { measurements: (c.measurements ?? []).slice(-MAX_MEASUREMENTS), paused: Boolean(c.paused), offset: c.offset ?? 0, ...askFields(c) };
  writeFileSync(`${file}.tmp`, JSON.stringify(out), { mode: 0o640 });
  renameSync(`${file}.tmp`, file);
}

/**
 * Normalisation of the command NAME only: the first word starting with `/` → lower case without the `@<bot>` suffix, spaces before the argument → one; arguments unchanged.
 * POUCENI(#1673): a phone capitalises the first letter (`/Pojistka 99` was dropped silently); called only AFTER the sender was authorised (by the adapter).
 */
export function normalizeCommand(text) {
  if (!text.startsWith('/')) return text;
  const m = /^(\S+)\s+([\s\S]*)$/.exec(text);
  const name = (m ? m[1] : text).toLowerCase().replace(/@\S*$/, '');
  return m ? `${name} ${m[2]}` : name;
}

/** Is a bare number the answer to the open question of the bot? (`item` is already authorised) `replyTo` = id of the answered message, `date` = epoch seconds. */
function isAnswer(item, text, c, now) {
  if (!ANSWER_LIMIT.test(text) || !c.askedAt || !Number.isInteger(c.askId)) return false;
  const askedMs = Date.parse(c.askedAt);
  if (now.getTime() - askedMs >= ASK_OPEN_MS || now.getTime() < askedMs) return false;
  if (item.replyTo !== null && item.replyTo !== undefined) return item.replyTo === c.askId;
  return Number.isFinite(item.date) && item.date * 1000 >= askedMs - 5000;
}

/**
 * A batch of authorised messages (pure function). `stav()` = the text of the reply to `/teamwain stav` (supplied by the caller). `nextOffset` = the cursor to store (the adapter's).
 * `/veto_N` → `vetoes: [N]` and `/unveto_N` → `unvetoes: [N]` - the write is done by the caller (`pollStep` › onVeto / onUnveto). `ignored` = messages the adapter dropped + those that are not commands.
 * @returns {{ control, replies: string[], ignored: number, vetoes: number[], unvetoes: number[] }}
 */
export function processCommands(items, control, { now, stav, nextOffset = null, ignored: dropped = 0, strop = { def: 5, ceiling: DEFAULT_CEILING }, pojistka = null, tempo = null }) {
  let next = { ...control, measurements: [...(control.measurements ?? [])] };
  if (Number.isInteger(nextOffset)) next.offset = Math.max(next.offset ?? 0, nextOffset);
  const replies = [], vetoes = [], unvetoes = [];
  let ignored = Number.isInteger(dropped) ? dropped : 0;
  for (const item of items ?? []) {
    const rawText = typeof item?.text === 'string' ? item.text.trim() : '';
    const text = normalizeCommand(rawText);
    // POUCENI(#983): a bare number 0-100 is valid only as the answer to the open question of the bot (within 3 h, a reply to it or the first message after it); otherwise dropped.
    const l = CMD_LIMIT.exec(text) ?? (isAnswer(item, text, next, now) ? ANSWER_LIMIT.exec(text) : null);
    if (l) { next.measurements.push({ ts: now.toISOString(), pct: Number(l[1] ?? l[0]) }); next.askedAt = null; next.askId = null; replies.push(`📏 Uloženo: ${Number(l[1] ?? l[0])} % týdenního limitu.`); continue; }
    const r = applyCommand(text, next, { now, stav, strop, pojistka, tempo, rawText });
    next = r.control;
    if (r.reply !== null) replies.push(r.reply);
    if (r.veto !== null && !vetoes.includes(r.veto)) vetoes.push(r.veto);
    if (r.unveto !== null && !unvetoes.includes(r.unveto)) unvetoes.push(r.unveto);
    if (r.ignored) ignored += 1;
  }
  return { control: next, replies, ignored, vetoes, unvetoes };
}

/**
 * PULPIT-AKCE-3 (#1713): the core of the commands (pause/start/stav, strop, pojistka, tempo, veto, unveto) - the same regexes, replies and ranges for the bot and for signed comments
 * (dispatch-commands.mjs). `/limit` and a bare number stay only in processCommands. Changes only a copy of `control`; the veto is written by the caller.
 * @returns {{ control, reply: string|null, veto: number|null, unveto: number|null, ignored: boolean }}
 */
export function applyCommand(text, control, { now, stav, strop = { def: 5, ceiling: DEFAULT_CEILING }, pojistka = null, tempo = null, rawText = text }) {
  const next = { ...control };
  const out = (reply, extra = {}) => ({ control: next, reply, veto: null, unveto: null, ignored: false, ...extra });
  const t = CMD_TEAMWAIN.exec(text), sp = CMD_STROP.exec(text), pj = CMD_POJISTKA.exec(text), tp = CMD_TEMPO.exec(text);
  const v = parseVetoCommand(text), uv = parseUnvetoCommand(text);
  if (t?.[1] === 'pauza') { next.paused = true; return out('⛔ Teamwain: ruční pauza — Dispečer nic nespouští. /teamwain start = zpět.'); }
  if (t?.[1] === 'start') { next.paused = false; return out('▶️ Teamwain: pauza zrušena (stupeň z měření platí dál).'); }
  if (t?.[1] === 'stav') return out(stav(next));
  if (sp) return out(stropReply(next, sp[1], strop));
  if (pj) return out(pojistkaReply(next, pj[1], now, pojistka));
  if (tp) return out(tempoReply(next, tp[1], now, { ...(tempo ?? {}), weekReset: tempo?.weekReset ?? pojistka?.weekReset }));
  if (v !== null) return out(null, { veto: v });
  if (uv !== null) return out(null, { unveto: uv });
  return out(text.startsWith('/') ? unknownReply(rawText) : null, { ignored: true });
}

/** Reply to an unknown command; foreign text only the first 20 characters and without control characters. */
function unknownReply(rawText) {
  const shown = Array.from(rawText.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')).slice(0, 20).join('');
  return `❓ Neznámý příkaz „${shown}“. Znám: /teamwain pauza|start|stav, /limit N, /strop N, /pojistka N, /tempo usporne|normalne|naplno, /veto_N, /unveto_N.`;
}

/** `/strop N` (integer 1-ceiling) or `/strop` (back to the configuration). An invalid value = a reply with the range, nothing is stored. */
function stropReply(next, arg, { def, ceiling }) {
  const before = next.maxParallelSessions ?? def;
  if (arg === undefined) { next.maxParallelSessions = null; return `Strop souběhu: ${def} (dřív ${before}) — zpět na konfiguraci.`; }
  const n = /^[0-9]{1,2}$/.test(arg) ? Number(arg) : NaN;
  if (validCap(n, ceiling) === null) return `⚠️ Strop souběhu: povoleno 1–${ceiling} (konfigurace ${def}); nic se nezměnilo.`;
  next.maxParallelSessions = n;
  return `Strop souběhu: ${n} (dřív ${before})`;
}

const when = (until, wr) => until.toLocaleString('cs-CZ', { timeZone: wr.timezone, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/**
 * `/pojistka N` (integer 80-99) → override of the token guard until the next reset of the week; `/pojistka` without a number = delete. Outside the range = a reply with the range, nothing stored.
 * POUCENI(#1617): the owner wanted to change the threshold without a PR. Pure writes to control.json; token-watch ignores the override after `until` (fail safe = the guard of the configuration).
 */
function pojistkaReply(next, arg, now, pojistka) {
  const wr = pojistka?.weekReset ?? POJISTKA_DEFAULT.weekReset;
  const base = Number.isFinite(pojistka?.safetyPct) ? pojistka.safetyPct : POJISTKA_DEFAULT.safetyPct;
  if (arg === undefined) { next.safetyPctOverride = null; return `Pojistka tokenů: ${base} % (konfigurace) — override smazán.`; }
  const n = /^[0-9]{1,2}$/.test(arg) ? Number(arg) : NaN;
  if (!(n >= 80 && n <= 99)) return `⚠️ Pojistka tokenů: povoleno 80–99 % (konfigurace ${base} %); nic se nezměnilo.`;
  const until = nextResetAfter(now, wr);
  if (!until) return '⚠️ Pojistka tokenů: reset týdne v konfiguraci je nečitelný; nic se nezměnilo.';
  next.safetyPctOverride = { pct: n, until: until.toISOString() };
  return `Pojistka tokenů: ${n} % do resetu ${when(until, wr)}`;
}

/**
 * `/tempo usporne|normalne|naplno` (also `úsporně`, `normálně`) → control.tempo `{ level, until: next reset of the week }`; `/tempo` = delete (back to the default).
 * Outside the enumeration = a reply with the enumeration, nothing stored. `tempo.def` = adaptive.defaultTempo.
 * POUCENI(#1780): the owner wanted to switch the speed of the factory without a PR; valid until the reset of the week, an expired `until` is ignored by adaptive-cap.
 */
function tempoReply(next, arg, now, { def = TEMPO_DEFAULT, weekReset } = {}) {
  const defLabel = TEMPO_LABEL[def] ?? def;
  if (arg === undefined) { next.tempo = null; return `Tempo: ${defLabel} (výchozí z konfigurace) — ruční stupeň smazán.`; }
  const level = tempoLevel(arg);
  if (!level) return `⚠️ Tempo: povoleno usporne | normalne | naplno (výchozí ${defLabel}); nic se nezměnilo.`;
  const wr = weekReset ?? POJISTKA_DEFAULT.weekReset;
  const until = nextResetAfter(now, wr);
  if (!until) return '⚠️ Tempo: reset týdne v konfiguraci je nečitelný; nic se nezměnilo.';
  next.tempo = { level, until: until.toISOString() };
  const effect = { usporne: 'nejvýš 1 Implementátor', normalne: 'spodní mez 3 Implementátoři hluboko pod plánem', naplno: 'Implementátoři bez stropu pod plánem (drží jen kolize, pojistka, Hlídač, /strop)' }[level];
  return `Tempo: ${TEMPO_LABEL[level]} — ${effect}, do resetu ${when(until, wr)}`;
}

// POUCENI(#1617): no import of token-watch / dispatch-model (the file stays dependency-free). Defaults = dispatch defaults › tokenWatch (pinned by dispatch-control.test).
const POJISTKA_DEFAULT = { safetyPct: 90, weekReset: { weekday: 1, time: '22:00', timezone: 'UTC' } };
const WEEKDAY_IDX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
/** The first moment of the week reset (weekday + `HH:MM` in the zone) STRICTLY after `now`; searches by minutes up to 8 days, invalid = null. */
export function nextResetAfter(now, wr) {
  if (!wr || !Number.isInteger(wr.weekday) || !/^\d\d:\d\d$/.test(wr.time ?? '') || typeof wr.timezone !== 'string') return null;
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: wr.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const [h, m] = wr.time.split(':').map(Number);
    for (let t = Math.floor(now.getTime() / 60_000) * 60_000 + 60_000, i = 0; i <= 8 * 24 * 60; i += 1, t += 60_000) {
      const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
      if (WEEKDAY_IDX[p.weekday] === wr.weekday && Number(p.hour) === h && Number(p.minute) === m) return new Date(t);
    }
  } catch { return null; }
  return null;
}

/** Write of a veto / unveto (`onVeto` / `onUnveto`) → reply text; an error or a missing writer does not throw (⚠️). Shared by the bot and by signed comments (#1713). `redact` cleans the error text. */
export async function vetoReply(n, fn, unveto = false, redact = (s) => redactSecrets(s)) {
  const [verb, tail] = unveto ? ['NEZRUŠENO', 'předejte to správci Dispečera'] : ['NEZAPSÁNO', 'vypněte vlak (vlak-off) a předejte to správci Dispečera'];
  try { return fn ? await fn(n) : `⚠️ Veto #${n} ${verb} (bot nemá zapisovač) → ${tail}`; } catch (err) { return `⚠️ Veto #${n} ${verb} (${redact(String(err?.message ?? err)).slice(0, 80)}) → ${tail}`; }
}
