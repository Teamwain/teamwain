// Ported from <upstream> scripts/ops/lib/state-issue.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T2l4): the time zone, the models, the owner's shown name and the default branch are parameters (no fixed city or first name in the text);
// the source word of values set by the bot is CONTROL_SOURCE; the metrics file is the path from the config (`metricsFile`); the write client is the identity writer of dispatch-identity.mjs (writerFor).
// SAMOCHOD-2 (#1120): stav Teamwain do těla jednoho issue — Chat ho čte bez vlastníka. Čistá funkce renderStateBody + krok ticku stateIssueStep.
// Zapisuje se JEN tělo jednoho konfigurovaného issue (dispatch data › stateIssue.number; null = vypnuto), nejvýš 1 PATCH za tick.
// Z GitHubu jde ven jen oříznutý titul PR (bez < > backticků); žádný token, žádný komentář.
import { createHash } from 'node:crypto';
import { redactSecrets } from '#core/redact/index.mjs';
import { readOnlyGh } from '#core/approval/recenzent-signer.mjs';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';
import { severalAis } from './accounts.mjs';
import { buildState, loadFactorySnapshot, prague } from './factory-state.mjs';
import { metricsHeading, metricsLines, metricsStep } from './factory-metrics.mjs';
import { criticalLine } from './unblock-score.mjs';
import { fmtUntil, validSafetyOverride } from './token-watch.mjs';
import { CONTROL_SOURCE, stropCeiling, TEMPO_LEVELS } from './dispatch-control.mjs';
import { DEFAULT_MODELS } from './model-tier.mjs';
import { commandResultLines, commandsStatePath, readCommandsState } from './dispatch-commands.mjs';

export const MAX_BODY = 60_000;
const MAX_TITLE = 80;
// POUCENI(#1203): tokeny se maskují před oříznutím, ať se nerozpůlí; testuje state-issue.test.mjs.
/** The state issue is PUBLIC: every secret shape (core/redact, one source) is covered, not only a handful of prefixes. */
export const mask = (s) => redactSecrets(s, { marker: '[skryto]' });
const clean = (s, n = MAX_TITLE) => mask(s).replace(/[<>`\r\n]/g, '').trim().slice(0, n);
const sha = (s) => createHash('sha256').update(s).digest('hex');

/** Řádky pro dashboard (`typ: pr|fronta|souhrn`); jen data z factory-state a stav. */
export function dashboardRows({ stav, tokens, stage, factoryState, now }) {
  const unrunnable = new Map([...String(stav).matchAll(/^• nespustitelne #(\d+)/gm)].map((m) => [Number(m[1]), 'nespustitelne']));
  const prs = (factoryState?.prs ?? []).map((p) => ({ typ: 'pr', cislo: p.number, titul: clean(p.title), stav: `${p.draft ? 'draft' : 'open'}${p.labels?.length ? ` [${p.labels.map((l) => clean(l, 40)).join(', ')}]` : ''}`, dalsiKrok: clean(p.next, 120) }));
  const queue = (factoryState?.queue ?? []).map((q) => ({ typ: 'fronta', cislo: q.number, label: clean(q.label, 40), model: q.model ?? null, priorita: q.priority ?? null, duvod: unrunnable.get(q.number) ?? null }));
  return [...prs, ...queue, { typ: 'souhrn', stupen: stage, tokeny: clean(tokens, 300), cas: new Date(now).toISOString() }];
}

/**
 * PULPIT-V2-RIZENI-1 (#1704): řádek „Řízení“ z control.json (bot Teamwain) a konfigurace — jen čísla, slova z výčtu a datum, žádný text z chatu.
 * Formát: `Řízení: pauza ano|ne[ (control.json nečitelný)] · strop <N>|auto (<zdroj>[, do D. M. HH:MM]) · pojistka <N> % (<zdroj>[, do D. M. HH:MM])`,
 * zdroj = `konfigurace|bot` (CONTROL_SOURCE). Strop z bota platí do dalšího `/strop` (bez data); pojistka z bota do resetu týdne (`safetyPctOverride.until`).
 * Strop z konfigurace = `auto` při zapnutém `adaptive` (plovoucí strop), jinak `limits.maxParallelSessions`.  Port change (T2l4): the source word is CONTROL_SOURCE; the parser of a project dashboard must accept it.
 */
export function controlLine({ control, cfg, wq, now }) {
  const pause = control?.corrupt ? 'pauza ano (control.json nečitelný)' : `pauza ${control?.paused ? 'ano' : 'ne'}`;
  const tgCap = control?.corrupt ? null : control?.maxParallelSessions;
  const capOk = Number.isInteger(tgCap) && tgCap >= 1 && tgCap <= stropCeiling(cfg);
  const cfgCap = cfg?.adaptive?.enabled === true ? 'auto' : Number.isInteger(wq?.limits?.maxParallelSessions) ? String(wq.limits.maxParallelSessions) : 'auto';
  const strop = capOk ? `strop ${tgCap} (${CONTROL_SOURCE})` : `strop ${cfgCap} (konfigurace)`;
  const ov = control?.corrupt ? null : validSafetyOverride(control?.safetyPctOverride, now);
  const base = Number.isInteger(cfg?.tokenWatch?.safetyPct) ? cfg.tokenWatch.safetyPct : 90;
  const guard = ov ? `pojistka ${ov.pct} % (${CONTROL_SOURCE}, do ${fmtUntil(ov.until, cfg?.tokenWatch?.weekReset?.timezone)})` : `pojistka ${base} % (konfigurace)`;
  return `Řízení: ${pause} · ${strop} · ${guard}`;
}

/**
 * PULPIT-AKCE-3 (#1713): `Tempo Teamwain: <usporne|normalne|naplno> (ručně, do D. M. HH:MM)` z control.tempo (platné `until`),
 * jinak `(konfigurace)` = adaptive.defaultTempo. Jen slova z výčtu a datum.
 */
export function tempoLine({ control, cfg, now }) {
  const t = control?.corrupt ? null : control?.tempo;
  if (t && TEMPO_LEVELS.includes(t.level) && Date.parse(t.until) > new Date(now).getTime()) return `Tempo Teamwain: ${t.level} (ručně, do ${fmtUntil(t.until, cfg?.tokenWatch?.weekReset?.timezone)})`;
  const def = TEMPO_LEVELS.includes(cfg?.adaptive?.defaultTempo) ? cfg.adaptive.defaultTempo : 'naplno';
  return `Tempo Teamwain: ${def} (konfigurace)`;
}

/** Řádky pulpitu pod řádkem Řízení: tempo + výsledky příkazů z pulpitu (commands-state.json, jen se zapnutým `commands`). */
export function pulpitLines({ control, cfg, now, commands = undefined, controlFile = null }) {
  const st = commands !== undefined ? commands : cfg?.commands?.enabled === true ? readCommandsState(commandsStatePath(controlFile)) : null;
  return [tempoLine({ control, cfg, now }), ...(st ? commandResultLines(st) : [])];
}

/**
 * Markdown tělo issue. Deterministické pro fixní vstup; max MAX_BODY znaků (řádky JSON se ořezávají, blok zůstane platný).
 * `control` = hotový řádek z `controlLine` (formát viz tam) — vloží se do bloku stavu hned pod řádek `Teamwain: …` (chybí-li, na začátek bloku);
 * `pulpit` (#1713) = řádky z `pulpitLines` hned pod ním.
 */
export function renderStateBody({ stav, tokens, stage, factoryState, now, metrics = null, control = null, pulpit = [], timeZone = DEFAULT_TIME_ZONE, models = DEFAULT_MODELS, who = {} }) {
  const iso = new Date(now).toISOString();
  const head = [`# 🏭 Stav Teamwain (generováno)`, '', `Poslední tick: ${iso} UTC · ${prague(iso, timeZone)} ${timeZone} · stupeň ${stage ?? '—'}`, tokens ? clean(tokens, 300) : 'Tokeny: —', '', ...(criticalLine(factoryState?.critical) ? [criticalLine(factoryState.critical), ''] : [])]; // DIRIGENT-1 (#1552)
  const text = mask(stav).split('\n').filter((l) => !l.startsWith('Tokeny:') && !l.startsWith('Řízení:') && !l.startsWith('Tempo Teamwain:') && !l.startsWith('Příkaz z pulpitu:'));
  if (control) text.splice(text.findIndex((l) => l.startsWith('Teamwain:')) + 1, 0, control, ...pulpit.map((l) => mask(l)));
  const mk = metrics ? [metricsHeading(metrics, timeZone), ...metricsLines(metrics, models, who), ''] : [];
  const build = (rows, note) => [...head, '```', ...text, '```', '', ...mk, '```json', JSON.stringify(rows, null, 1), '```', ...(note ? ['', note] : []), '', '_Generováno Dispečerem (SAMOCHOD-2 #1120), tělo se přepisuje každým tickem._'].join('\n');
  let rows = dashboardRows({ stav, tokens, stage, factoryState, now });
  if (metrics) rows[rows.length - 1] = { ...rows[rows.length - 1], metriky: metrics };
  let body = build(rows);
  if (body.length <= MAX_BODY) return body;
  const summary = rows[rows.length - 1];
  rows = rows.slice(0, -1);
  while (rows.length && build([...rows, summary], 'ořezáno').length > MAX_BODY) rows = rows.slice(0, Math.floor(rows.length / 2));
  body = build([...rows, summary], '_Seznam řádků ořezán na limit 60 000 znaků._');
  return body.length > MAX_BODY ? `${body.slice(0, MAX_BODY - 40)}\n… (ořezáno)` : body;
}

/**
 * Krok ticku: přepíše tělo issue stavem, když se změnilo proti otisku `prevHash`. Živě max 1 PATCH `{ body }`; shadow jen řádek.
 * Chyba (403 / 5xx / snímek) = řádek, tick dál, bez zprávy do kanálu. Vrací `{ lines, hash }` (hash k uložení do watch.json).
 */
async function stateIssueCore({ client, writer = null, cfg, wq = null, control = undefined, commands = undefined, stav, tokens, stage, now, live, prevHash = null, entries = [], metricsFile = null, controlFile = null, lines = null, actors = [], names = null, timeZone = DEFAULT_TIME_ZONE, models = cfg?.models ?? DEFAULT_MODELS, defaultBranch, buildOptions = {}, factory = (gh, n) => loadFactorySnapshot(gh, { now: n, actors, defaultBranch, several: severalAis(cfg) }) }) {
  const n = cfg?.stateIssue?.number;
  if (!Number.isInteger(n) || n <= 0) return { lines: [], hash: prevHash };
  // IDENTITA-AGENTU-2 (#1694): write client from writerFor('state-issue') (dispatch-identity.mjs) only for a live write; reads stay on `client` (PAT).
  let out = client, idLines = [];
  if (live && writer) { const w = await writer(); out = w?.client ?? client; if (w?.line) idLines = [w.line]; }
  if (idLines.length) stav = `${stav}\n${idLines.map((l) => `• ${l}`).join('\n')}`;
  let body;
  try {
    const snap = await factory(readOnlyGh(client), now);
    const metrics = await metricsStep({ client, cfg, file: metricsFile, entries, now, lines, actors, models, timeZone }); // V1-METRIKY-A #1471; port: `file` = metricsFile(config, root)
    body = renderStateBody({ stav, tokens, stage, factoryState: buildState(snap, { actors, timeZone, models, ...buildOptions }), now, metrics, timeZone, models, who: { names, actors }, control: control === undefined ? null : controlLine({ control, cfg, wq, now }), pulpit: control === undefined ? [] : pulpitLines({ control, cfg, now, commands, controlFile }) });
  } catch (err) { return { lines: [...idLines, `stav issue #${n}: snímek selhal (${String(err?.status ?? 'chyba')})`], hash: prevHash }; }
  const hash = sha(body);
  if (hash === prevHash) return { lines: idLines, hash };
  if (!live) return { lines: [`stín: stav issue #${n} by se přepsal (${body.length} znaků)`], hash: prevHash };
  try {
    await out.call('PATCH', `/issues/${n}`, { body });
    return { lines: [...idLines, `stav issue #${n} přepsán (${body.length} znaků${out.via === 'app' ? ', App' : ''})`], hash };
  } catch (err) { return { lines: [...idLines, `stav issue #${n}: zápis selhal (HTTP ${err?.status ?? '?'}) — tick běží dál`], hash: prevHash }; }
}

/** Totéž co jádro; řádky navíc připojí do `lines` (pole ticku), ať dispatcher.mjs zůstane ≤ 350 řádků. */
export async function stateIssueStep({ lines = null, ...rest }) {
  const r = await stateIssueCore({ ...rest, lines });
  lines?.push(...r.lines);
  return r;
}
