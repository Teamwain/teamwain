// Ported from <upstream> scripts/ops/lib/merge-watch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l3) are listed in docs/rozhodnuti/T2l3-hlidace.md
// Port change (T2l3): the allowed logins are project data (`mergeWatch.allowed`; the default allows only the Actions bot); the time zone of the message is a parameter (default DEFAULT_TIME_ZONE);
// the notify channel is a function `send(text, silent)` (the core does not know its kind). Everything else 1:1.
// scripts/ops/lib/merge-watch.mjs — ALARM-SLOUCENI-MIMO-KAPITANA (#1438): Dispečer pošle do notify kanálu alarm, když se do masteru
// sloučí PR mimo kapitána. Detekce, ne prevence (R3 `pmveto` odložené, vlastník 18. 11.): ruleset masteru nevyžaduje schválení,
// takže token se zápisem může PR se zelenou bránou sloučit přes API. Kdo smí slučovat, říká `deploy/dispatch.json` › `mergeWatch.allowed`.
// Jen GET přes `readOnlyGh`; do zprávy jde číslo, zkrácený titulek (prostý text, bez parse_mode), login a čas — nic z těla PR.
//
// POUCENI(#1438): stav (`since`, `seen`) se ukládá PŘED odesláním a bez uložení se neposílá (vzor #1220); první běh bez stavu
// jen zapíše `since` = teď — historie se nehlásí. Test: scripts/ops/__tests__/merge-watch.test.mjs.

import { readOnlyGh } from '#core/approval/recenzent-signer.mjs';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';

const MAX_ROWS = 8;
const MAX_SEEN = 200;
const LIST_SIZE = 30;
const RUN_SLACK_MS = 120_000;
const RUN_LOOKBACK_MS = 2 * 3600_000;
/** `since` se posouvá nejvýš na „teď − 24 h“: starší sloučení už nehlásí, novější chrání `seen` (200 čísel ≫ sloučení za den). */
const SINCE_WINDOW_MS = 24 * 3600_000;
/** Výchozí povolení: login → `any` nebo název souboru workflow, jehož běh musí sloučení obklopovat. Jen Actions bot; lidé a jejich workflow jsou data projektu (`mergeWatch.allowed`). */
export const DEFAULT_ALLOWED = Object.freeze({ 'github-actions[bot]': 'any' });

const ms = (iso) => Date.parse(iso ?? '');
const WORKFLOW_RE = /^[\w.-]+\.ya?ml$/;
const plain = (s, max) => {
  const t = String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * Čistá funkce: smělo se PR sloučit tímto loginem? `workflowRuns` = běhy workflow, které `allowed[login]` jmenuje (jiné se ignorují).
 * @returns {{ ok: boolean, reason: string }}
 */
export function classifyMerge({ pr, workflowRuns = [], allowed = DEFAULT_ALLOWED }) {
  const login = pr?.merged_by?.login;
  if (typeof login !== 'string' || !login) return { ok: false, reason: 'chybí merged_by' };
  const rule = Object.prototype.hasOwnProperty.call(allowed ?? {}, login) ? allowed[login] : undefined;
  if (rule === 'any') return { ok: true, reason: 'povolený login' };
  if (typeof rule !== 'string' || !WORKFLOW_RE.test(rule)) return { ok: false, reason: `login ${plain(login, 40)} není povolený` };
  const merged = ms(pr.merged_at);
  const wf = rule.replace(/\.ya?ml$/, '');
  const hit = Number.isFinite(merged) && (workflowRuns ?? []).some((r) => (!r?.path || String(r.path).endsWith(`/${rule}`))
    && ms(r?.created_at) <= merged && merged <= ms(r?.updated_at) + RUN_SLACK_MS);
  return hit ? { ok: true, reason: `běh ${wf}` } : { ok: false, reason: `sloučil ${plain(login, 40)} mimo ${wf} (ruční brána?)` };
}

/** Stav z watch.json: `since` = ISO čas, `seen` = čísla už posouzených PR; ostatní zahodit. */
export function normalizeMerge(raw) {
  const since = typeof raw?.since === 'string' && Number.isFinite(ms(raw.since)) ? raw.since : null;
  const seen = (Array.isArray(raw?.seen) ? raw.seen : []).filter((n) => Number.isInteger(n) && n > 0).slice(0, MAX_SEEN);
  return { since, seen };
}

const hhmm = (iso, timeZone = DEFAULT_TIME_ZONE) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('cs-CZ', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute}`;
};
const rowText = (a, timeZone) => `🚨 Sloučeno mimo kapitána: #${a.number} „${plain(a.title, 60)}“ — sloučil ${plain(a.login ?? '?', 40)} v ${hhmm(a.mergedAt, timeZone)} (${a.reason}). Pokud jste to sloučili ručně vy, nic nedělejte.`;
/** Zpráva: jedna na tick, nejvýš MAX_ROWS řádků (poslední může být „… a N dalších“). */
export const mergeMessage = (alarms, timeZone = DEFAULT_TIME_ZONE) => {
  const rows = alarms.slice(0, alarms.length > MAX_ROWS ? MAX_ROWS - 1 : MAX_ROWS).map((a) => rowText(a, timeZone));
  if (alarms.length > MAX_ROWS) rows.push(`🚨 … a ${alarms.length - rows.length} dalších sloučení mimo kapitána`);
  return rows.join('\n');
};

/**
 * Krok hlídače v ticku. `gh` = klient GitHubu (obalí se `readOnlyGh`), `send(text, silent)` = notify channel (null = jen vyhodnotit, stav se neposune),
 * `save(state)` = okamžité uložení stavu. Volání API za tick: 1 výpis + 1 na nové PR + nejvýš 1 výpis běhů na workflow z `allowed`.
 * @returns {Promise<{ state: object|undefined, lines: string[], alarms: object[] }>}
 */
export async function mergeWatchStep({ gh, now, state: raw, cfg, send = null, save = null, timeZone = DEFAULT_TIME_ZONE }) {
  if (!cfg || cfg.enabled === false) return { state: raw, lines: [], alarms: [] };
  const allowed = cfg.allowed && typeof cfg.allowed === 'object' ? cfg.allowed : DEFAULT_ALLOWED;
  const st = normalizeMerge(raw);
  const short = (err) => String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 60);
  if (!st.since) {
    const fresh = { since: now.toISOString(), seen: [] };
    if (!send) return { state: raw, lines: ['hlídač sloučení: bez stavu — začne prvním tickem'], alarms: [] };
    if (save) { try { save(fresh); } catch (err) { return { state: raw, lines: [`hlídač sloučení: stav nejde uložit (${short(err)}) — zkusí se příště`], alarms: [] }; } }
    return { state: fresh, lines: ['hlídač sloučení: start (historie se nehlásí)'], alarms: [] };
  }
  const ro = readOnlyGh(gh);
  const seen = new Set(st.seen);
  const list = await ro.call('GET', `/pulls?state=closed&sort=updated&direction=desc&per_page=${LIST_SIZE}`);
  const fresh = (Array.isArray(list) ? list : [])
    .filter((p) => Number.isInteger(p?.number) && p.merged_at && ms(p.merged_at) > ms(st.since) && !seen.has(p.number))
    .sort((a, b) => ms(a.merged_at) - ms(b.merged_at));
  const prs = [];
  for (const p of fresh) prs.push(await ro.call('GET', `/pulls/${p.number}`));
  const runsBy = {};
  for (const pr of prs) {
    const rule = allowed[pr?.merged_by?.login];
    if (typeof rule !== 'string' || !WORKFLOW_RE.test(rule) || runsBy[rule]) continue;
    const from = new Date(Math.min(...prs.map((x) => ms(x.merged_at)).filter(Number.isFinite)) - RUN_LOOKBACK_MS).toISOString();
    const data = await ro.call('GET', `/actions/workflows/${rule}/runs?created=${encodeURIComponent(`>=${from}`)}&per_page=20`);
    runsBy[rule] = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
  }
  const alarms = [];
  for (const pr of prs) {
    const c = classifyMerge({ pr, workflowRuns: runsBy[allowed[pr?.merged_by?.login]] ?? [], allowed });
    if (!c.ok) alarms.push({ number: pr.number, title: pr.title, login: pr?.merged_by?.login ?? null, mergedAt: pr.merged_at, reason: c.reason });
  }
  const lines = [`hlídač sloučení: ok (nová sloučení ${prs.length}, alarm ${alarms.length})`];
  if (!send) return { state: raw, lines, alarms };
  const floor = new Date(now.getTime() - SINCE_WINDOW_MS).toISOString();
  const next = { since: ms(floor) > ms(st.since) ? floor : st.since, seen: [...prs.map((p) => p.number), ...st.seen].slice(0, MAX_SEEN) };
  // POUCENI(#1438): stav se uloží PŘED odesláním (at-most-once, vzor #1220); stav nejde uložit = neposílat, PR se posoudí příští tick.
  if (save && (prs.length || next.since !== st.since)) {
    try { save(next); } catch (err) { return { state: raw, lines: [`hlídač sloučení: stav nejde uložit (${short(err)}) — zkusí se příště`], alarms }; }
  }
  if (alarms.length) {
    try { await send(mergeMessage(alarms, timeZone), false); lines.push(`hlídač sloučení: alarm ${alarms.map((a) => `#${a.number}`).join(', ')}`); } catch (err) {
      lines.push(`hlídač sloučení: notify selhal (${short(err)}) — alarm ${alarms.map((a) => `#${a.number}`).join(', ')} se neopakuje`);
    }
  }
  return { state: next, lines, alarms };
}
