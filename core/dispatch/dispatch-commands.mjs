// Ported from <upstream> scripts/ops/lib/dispatch-commands.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T2l4): the key file is `commands.keyFile` (no server path in the code), the wire tag is COMMAND_TAG,
// the commands go through the general core (dispatch-control.mjs), the reply is redacted by core/adapters/redact.mjs.
// dispatch-commands — PULPIT-AKCE-3 (#1713, varianta A): příkazy řízení Dispečera z pulpitu.
// Pulpit (a dashboard of the project) → a signed comment in the state issue (#1210)
// → tady (jednotka bota, každou minutu, PŘED pollStep) přečtení stávajícím čtecím PAT, ověření HMAC a průchod STEJNÝM jádrem
// jako bot (`applyCommand`). control.json má dál jediného zapisovatele (tuto jednotku); výsledky do commands-state.json, tick je přepíše do #1210.
// 🔒 Autor komentáře NENÍ důkaz (vše na GitHubu může psát jeden účet) — platí jen podpis vlastním klíčem příkazů (soubor z `commands.keyFile`, ne klíč schvalování).
// Fail closed: chybí klíč / čtení GitHubu selže / vypnuto → control.json beze změny, jen řádek journalu.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { redactSecrets } from '#core/adapters/redact.mjs';
import { applyCommand, readControl, TEMPO_DEFAULT, vetoReply, writeControl } from './dispatch-control.mjs';

/**
 * Formát řádku (jediný, v1) — zapisuje ho pulpit projektu; shodu hlídá testovací vektor (dispatch-commands.test.mjs):
 *   `<!-- dispatch-cmd v1 id=<uuid> cmd=<cmd> value=<v> at=<epoch ms> sig=<hex> -->`   (tag = COMMAND_TAG)
 *   sig = HMAC-SHA256(klíč, "dispatch-cmd|v1|<id>|<cmd>|<value>|<at>") v hex; `value` = `-` u pause/start.
 * Port change (T2l4): the wire tag is the neutral constant COMMAND_TAG (upstream named its product); a project writer must use the same tag.
 */
export const COMMAND_TAG = 'dispatch-cmd';
export const COMMANDS = ['pause', 'start', 'cap', 'guard', 'tempo', 'veto', 'unveto'];
const LINE_RE = /<!-- dispatch-cmd v1 id=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) cmd=(pause|start|cap|guard|tempo|veto|unveto) value=([a-z0-9-]{1,12}) at=([0-9]{13}) sig=([0-9a-f]{64}) -->/g;
export const MAX_PER_PASS = 20;
export const FUTURE_MS = 5 * 60_000;
const SEEN_MS = 7 * 86_400_000;
const MAX_RESULTS = 20;
const ID_RE = /^[0-9a-f-]{36}$/;

export const signingString = ({ id, cmd, value, at }) => `${COMMAND_TAG}|v1|${id}|${cmd}|${value}|${at}`;
export const signCommand = (key, c) => createHmac('sha256', key).update(signingString(c)).digest('hex');
export const commandLine = (key, c) => `<!-- ${COMMAND_TAG} v1 id=${c.id} cmd=${c.cmd} value=${c.value} at=${c.at} sig=${signCommand(key, c)} -->`;

/** Podpis sedí? Porovnání v konstantním čase; prázdný klíč = nikdy. */
export function verifyCommand(key, c) {
  if (!key || typeof c?.sig !== 'string') return false;
  const want = Buffer.from(signCommand(key, c), 'hex');
  const got = Buffer.from(c.sig, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Všechny řádky `dispatch-cmd v1` z textu komentáře (jiný text se ignoruje). */
export const parseCommands = (body) => [...String(body ?? '').matchAll(LINE_RE)].map((m) => ({ id: m[1], cmd: m[2], value: m[3], at: Number(m[4]), sig: m[5] }));

/** Příkaz pulpitu → text příkazu bota (pak `applyCommand` rozhodne stejně jako v botu); nesmyslná dvojice → null. */
export function commandText(cmd, value) {
  if (cmd === 'pause' || cmd === 'start') return value === '-' ? `/teamwain ${cmd === 'pause' ? 'pauza' : 'start'}` : null;
  if (cmd === 'cap') return value === 'auto' ? '/strop' : `/strop ${value}`;
  if (cmd === 'guard') return value === 'clear' ? '/pojistka' : `/pojistka ${value}`;
  if (cmd === 'tempo') return value === 'clear' ? '/tempo' : `/tempo ${value}`;
  if (cmd === 'veto' || cmd === 'unveto') return /^[1-9][0-9]{0,6}$/.test(value) ? `/${cmd}_${value}` : null;
  return null;
}

/** Klíč: soubor 600, vlastník = proces, ≥ 32 znaků; jinak '' (fail closed). */
export function readCommandKey(file, { uid = process.getuid?.() } = {}) {
  try {
    const st = statSync(file);
    if ((st.mode & 0o777) !== 0o600 || (uid !== undefined && st.uid !== uid)) return '';
    const k = readFileSync(file, 'utf8').trim();
    return k.length >= 32 ? k : '';
  } catch { return ''; }
}

/** Soubor stavu příkazů vedle control.json (`controlFile` = controlFile(config, root) of ledger-path.mjs, inside the project). */
export const commandsStatePath = (controlFile) => (typeof controlFile === 'string' && controlFile !== '' ? join(dirname(controlFile), 'commands-state.json') : null);

/** commands-state.json → `{ since, seen: { id: at }, results: [] }`; chybí / nečitelný = prázdný (seen chrání i okno `maxAgeMin`). */
export function readCommandsState(file) {
  const empty = { since: null, seen: {}, results: [] };
  if (!file || !existsSync(file)) return empty;
  try {
    const s = JSON.parse(readFileSync(file, 'utf8'));
    return {
      since: typeof s?.since === 'string' && !Number.isNaN(Date.parse(s.since)) ? s.since : null,
      seen: s?.seen && typeof s.seen === 'object' ? Object.fromEntries(Object.entries(s.seen).filter(([k, v]) => ID_RE.test(k) && Number.isFinite(v))) : {},
      results: Array.isArray(s?.results) ? s.results.filter((r) => r && ID_RE.test(r.id ?? '')).slice(-MAX_RESULTS) : [],
    };
  } catch { return empty; }
}

export function writeCommandsState(file, s) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify({ since: s.since, seen: s.seen, results: s.results.slice(-MAX_RESULTS) }), { mode: 0o640 });
  renameSync(`${file}.tmp`, file);
}

/** Proč příkaz zahodit bez provedení (null = smí): okno platnosti a opakované `id`. */
export function staleReason(c, { nowMs, maxAgeMs, seen }) {
  if (seen[c.id] !== undefined) return 'opakované id';
  if (nowMs - c.at > maxAgeMs) return 'starší než okno';
  if (c.at - nowMs > FUTURE_MS) return 'z budoucnosti';
  return null;
}

/**
 * Jeden průchod (jednotka bota): komentáře issue stavu novější než `since` (nejvýš okno `maxAgeMin`), nejvýš MAX_PER_PASS příkazů.
 * Zahodí: špatný podpis, mimo okno, opakované id. Platný → `applyCommand` → `writeControl`; veto / unveto přes `onVeto` / `onUnveto` (jako bot).
 * Nikdy nehází. @returns {{ lines: string[], applied: number, dropped: number }}
 */
export async function commandsStep({ cfg, client, now, onVeto = null, onUnveto = null, strop, readKey = readCommandKey, controlFile, stateFile = commandsStatePath(controlFile) }) {
  const c = cfg?.commands;
  if (c?.enabled !== true || !Number.isInteger(c.issue) || !controlFile || !stateFile) return { lines: [], applied: 0, dropped: 0 };
  const key = typeof c.keyFile === 'string' && c.keyFile !== '' ? readKey(c.keyFile) : '';
  if (!key) return { lines: ['pulpit: klíč příkazů chybí / nejde číst — příkazy z pulpitu se nečtou (nic se nemění)'], applied: 0, dropped: 0 };
  if (!client) return { lines: ['pulpit: čtecí token GitHubu chybí — příkazy z pulpitu se nečtou (nic se nemění)'], applied: 0, dropped: 0 };
  const nowMs = now.getTime();
  const maxAgeMs = (Number.isInteger(c.maxAgeMin) && c.maxAgeMin > 0 ? c.maxAgeMin : 60) * 60_000;
  const st = readCommandsState(stateFile);
  const floor = new Date(nowMs - maxAgeMs).toISOString();
  const since = st.since && st.since > floor ? st.since : floor;
  let comments;
  try { comments = await client.call('GET', `/issues/${c.issue}/comments?since=${encodeURIComponent(since)}&per_page=100`); } catch (err) {
    return { lines: [`pulpit: čtení komentářů #${c.issue} selhalo (HTTP ${err?.status ?? '?'}) — nic se nemění`], applied: 0, dropped: 0 };
  }
  if (!Array.isArray(comments)) return { lines: [`pulpit: komentáře #${c.issue} nemají tvar seznamu — nic se nemění`], applied: 0, dropped: 0 };
  let control = readControl(controlFile);
  const seen = Object.fromEntries(Object.entries(st.seen).filter(([, at]) => nowMs - at < SEEN_MS));
  const results = [...st.results];
  let nextSince = st.since, applied = 0, dropped = 0, budget = MAX_PER_PASS;
  const ctx = { now, stav: () => '', strop, tempo: { def: TEMPO_DEFAULT } };
  for (const cm of comments) {
    const cmds = parseCommands(cm?.body);
    // Recenze #1846 bod 2: komentář, který sám přesahuje strop, by kanál zastavil navždy → celý zahodit a since posunout.
    if (cmds.length > MAX_PER_PASS) { dropped += cmds.length; if (typeof cm?.updated_at === 'string') nextSince = cm.updated_at; continue; }
    if (cmds.length > budget) break; // zbytek v dalším průchodu (since se neposune)
    budget -= cmds.length;
    for (const cmd of cmds) {
      if (!verifyCommand(key, cmd) || staleReason(cmd, { nowMs, maxAgeMs, seen })) { dropped += 1; continue; }
      seen[cmd.id] = cmd.at;
      const text = commandText(cmd.cmd, cmd.value);
      const r = text ? applyCommand(text, control, ctx) : null;
      if (r) control = r.control;
      let reply = r?.reply ?? '⚠️ neplatná hodnota příkazu; nic se nezměnilo.';
      if (r && r.veto !== null) reply = await vetoReply(r.veto, onVeto, false, redactSecrets);
      if (r && r.unveto !== null) reply = await vetoReply(r.unveto, onUnveto, true, redactSecrets);
      const ok = Boolean(r) && !r.ignored && !/^(⚠️|❓)/u.test(reply);
      results.push({ id: cmd.id, cmd: cmd.cmd, value: cmd.value, ok, reply: redactSecrets(String(reply)).split('\n')[0].slice(0, 160), at: now.toISOString() });
      applied += 1;
    }
    if (typeof cm?.updated_at === 'string') nextSince = cm.updated_at;
  }
  // POUCENI(#1713): control.json PŘED stavem — pád mezi nimi příkaz zopakuje (nastavení je idempotentní, veto se smí opakovat), neztratí ho.
  if (applied) writeControl(controlFile, control);
  // Recenze #1846 bod 3: stav jen při změně (bot běží každou minutu).
  const changed = nextSince !== st.since || results.length !== st.results.length || JSON.stringify(seen) !== JSON.stringify(st.seen);
  if (changed) writeCommandsState(stateFile, { since: nextSince, seen, results });
  const lines = applied || dropped ? [`pulpit: ${applied} příkazů provedeno, ${dropped} zahozeno (podpis / okno / opakování)`] : [];
  return { lines, applied, dropped };
}

/** Řádky „Příkaz z pulpitu: …“ (posledních `n`, nejnovější první) do bloku stavu #1210 — parser pulpitu: ControlBar.tsx › parsePulpitResults. */
export function commandResultLines(state, n = 5) {
  return (state?.results ?? []).slice(-n).reverse().map((r) => `Příkaz z pulpitu: ${r.id.slice(0, 8)} · ${r.cmd} ${r.value} · ${r.ok ? 'ok' : 'odmítnuto'} · ${String(r.reply ?? '').replace(/[\r\n`<>]/g, ' ').slice(0, 120)}`);
}
