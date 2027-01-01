// Ported from <upstream> scripts/release/lib/newfn-run.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// DEPLOY-AUTO-3 upstream (#958, řez 1) + #1084 (bod 7): první nasazení schváleného SEZNAMU nových funkcí JEDNÍM během workflow nových funkcí (vstup function=a,b,c + list_hash + request_sha;
// běh ověří otisk proti gitu na SHA žádosti a funkce nasadí jednu po druhé uvnitř jobu deploy; otisky všech jdou do jednoho PR).
//
// Proč ne souběžně: workflow je ve skupině nasazení (concurrency, cancel-in-progress: false). GitHub drží ve skupině nejvýš JEDEN čekající běh a novější dispatch čekající běh ZRUŠÍ — souběžné
// spuštění tří funkcí by dvě z nich tiše zahodilo (a jejich schválení by zůstalo nevyužité). Proto jeden dispatch se seznamem: před ním volná skupina a žádné PR se záznamy nasazení (guard by odmítl,
// SMYČKA-2 #927), po něm čekání na konec běhu a na sloučení otisků. Neúspěch = co se stihlo je v seznamu build účtů, zbytek do zprávy; volající zapíše `error` (bod 6).
//
// Zobecnění: workflow, výchozí větev, skupina workflowů, předpona větví se záznamy a čtení seznamu build účtů jsou PARAMETRY (data projektu / adapter), ne konstanty. Funkce jsou nad vloženým klientem
// GitHubu (ghClient: call/raw), hodiny a spánek jdou vložit → testy bez sítě. Schválení tu NIKDO nečte ani nespotřebovává: běh workflow ho ověří sám.

import { clip } from '#core/messages/pr-ref.mjs';
import { BUSY_STATUSES } from '#core/train/dispatch-deploy.mjs';
import { openRecordsPrs } from '#core/train/deploy-precheck.mjs';

/** Výchozí soubor workflow nových funkcí (volající workflow projektu, šablona `deploy-new-fn.yml`); projekt může jmenovat jiný (`cfg.newFn.workflow`). */
export const NEWFN_WORKFLOW = 'deploy-new-fn.yml';
/** Přípona názvu běhu (run-name) ostrého běhu: `<něco> (deploy) fn=<seznam>`; dry-run má `(dry-run) fn=…`. Hlídá test proti šabloně (T2g4b4). */
export const NEWFN_RUN_TITLE_TAIL = '(deploy) fn=';
const NAME_RE = /^[A-Za-z0-9_]+$/;
const MIN = 60_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const DEFAULTS = Object.freeze({
  pollMs: MIN, // čtení stavu běhu / skupiny
  busyWaitMs: 90 * MIN, // jak dlouho čekat, než se uvolní skupina nasazení (okno, hosting, admin)
  findMs: 5 * MIN, // do kdy se po dispatchi musí objevit běh
  runWaitMs: 170 * MIN, // job deploy má timeout 150 min + guard, approval, smoke, records
  mergeWaitMs: 15 * MIN, // sloučení PR s otisky (records-merge.mjs v jobu records) po konci běhu
});

/**
 * Název běhu deploy-new-fn.yml (run-name) = `Nová funkce (deploy) fn=<seznam>` — tak se pozná OSTRÝ běh téhle dávky; ruční dry-run
 * (`(dry-run) fn=…`) ani běh jiné dávky se nezamění (recenze #986, bod 6). `name` = jméno nebo seznam `a,b,c` přesně jako ve vstupu.
 */
export const runTitleMatches = (run, name) => String(run?.display_title ?? '').endsWith(`${NEWFN_RUN_TITLE_TAIL}${name}`);

/** Nejhorší čas dávky bez čekání na skupinu: nalezení běhu + běh + sloučení otisků (před i po). Recenze #986, bod 5. */
export const worstCaseMs = (o) => o.findMs + o.runWaitMs + 2 * o.mergeWaitMs;

/** Nejstarší workflow_dispatch běh téhle dávky na výchozí větvi vzniklý od `t0Ms` (tolerance hodin 15 s). */
export function findRunFor(runs, name, t0Ms, branch, skewMs = 15_000) {
  return (runs ?? []).filter((r) => r?.event === 'workflow_dispatch' && r?.head_branch === branch && runTitleMatches(r, name)
    && Date.parse(r?.created_at ?? '') >= t0Ms - skewMs)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0] ?? null;
}

/** Seznam jmen ze vstupu (`a,b,c`) → unikátní, v zadaném pořadí; neplatné jméno = chyba (fail closed, nic se nespustí). */
export function parseNames(csv) {
  const raw = String(csv ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const bad = raw.filter((n) => !NAME_RE.test(n));
  if (bad.length) return { names: [], error: `neplatné jméno funkce: ${clip(bad.join(', '), 80)}` };
  return { names: [...new Set(raw)], error: null };
}

/** Běhy, které drží skupinu nasazení (čekající i běžící), napříč `workflows`. */
export async function busyDeployRuns(gh, workflows) {
  const out = [];
  for (const wf of workflows) {
    for (const st of BUSY_STATUSES) out.push(...((await gh.call('GET', `/actions/workflows/${encodeURIComponent(wf)}/runs?status=${st}&per_page=20`))?.workflow_runs ?? []));
  }
  return out;
}

/** Otevřená PR se záznamy nasazení (větev začíná `prefix`) → [čísla]. */
export async function openRecords(gh, prefix) {
  return openRecordsPrs(await gh.call('GET', '/pulls?state=open&per_page=100'), prefix);
}

/** Čeká, dokud `check()` nevrátí true, nejvýš `waitMs`. @returns true = splněno */
async function waitUntil(check, { waitMs, pollMs, sleepFn, now }) {
  const t0 = now();
  for (;;) {
    if (await check()) return true;
    if (now() - t0 >= waitMs) return false;
    await sleepFn(pollMs);
  }
}

/**
 * POUCENI(#1084): schválení platí na PŘESNÝ seznam (otisk `listHash`) → nasazuje se jedním dispatchem celý seznam, nikdy podmnožina.
 * Je-li některá funkce mezitím nasazená (v seznamu build účtů), seznam už neodpovídá → stop bez dispatche, kapitán pošle novou
 * žádost. Neúspěch běhu: hotové = jména, která se po sloučení otisků objevila v seznamu. Test: __tests__/newfn-run.test.mjs.
 * `approval` = { h, sha } z tapu (vstupy list_hash, request_sha). `opts.result` = průběžný stav pro případ pádu skriptu (recenze #986, bod 4).
 * POVINNÉ `opts` (data projektu): `branch` (výchozí větev), `workflow` (workflow nových funkcí), `workflows` (všechny workflowy skupiny nasazení), `readMigrated` (async () => Set jmen v seznamu build účtů
 * na výchozí větvi; chyba čtení = stop, fail closed), `recordsPrefix` (předpona větví se záznamy; '' = adaptér žádné nepíše).
 * @returns {{ done: string[], skipped: [], stopped: null | {names, reason, url}, notStarted: [], unfinished: string[], current: string|null }}
 */
export async function runBatch(gh, names, approval, opts = {}) {
  const o = { ...DEFAULTS, sleepFn: sleep, now: Date.now, deadline: Infinity, log: () => {}, ...opts };
  if (!o.branch || !o.workflow || !Array.isArray(o.workflows) || !o.workflows.includes(o.workflow) || typeof o.readMigrated !== 'function' || typeof o.recordsPrefix !== 'string') {
    throw new Error('runBatch: chybí branch, workflow, workflows (včetně workflow nových funkcí), readMigrated nebo recordsPrefix');
  }
  const res = Object.assign(opts.result ?? {}, { done: [], skipped: [], stopped: null, notStarted: [], unfinished: [], current: null });
  if (!names.length) return res;
  const csv = names.join(',');
  const stop = (reason, url = '') => {
    res.stopped = { names: names.filter((n) => !res.done.includes(n)), reason: clip(reason, 160), url };
    res.current = null;
    return res;
  };
  const worst = worstCaseMs(o);
  const left = o.deadline - o.now();
  if (left < worst) { res.unfinished = [...names]; return res; }
  res.current = csv;
  if (!/^[0-9a-f]{16}$/.test(String(approval?.h ?? '')) || !/^[0-9a-f]{40}$/.test(String(approval?.sha ?? ''))) return stop('chybí otisk schválené žádosti (h, SHA) — nic se nespouští');
  let migrated;
  try { migrated = await o.readMigrated(); } catch (err) { return stop(`nejde přečíst seznam build účtů na větvi ${o.branch} (${err.status ? `HTTP ${err.status}` : clip(err.message, 80)})`); }
  const already = names.filter((n) => migrated.has(n));
  if (already.length) return stop(`seznam se od schválení změnil (${already.join(', ')} už nasazené) — schválení platí jen na celý seznam`);

  let busy = [];
  const free = await waitUntil(async () => { busy = await busyDeployRuns(gh, o.workflows); return busy.length === 0; }, { waitMs: Math.max(0, Math.min(o.busyWaitMs, left - worst)), pollMs: o.pollMs, sleepFn: o.sleepFn, now: o.now });
  if (!free) return stop(`skupina nasazení je obsazená déle než ${Math.round(o.busyWaitMs / MIN)} min (${busy.map((r) => r.html_url ?? `#${r.id}`).slice(0, 2).join(', ')})`);
  let rec = [];
  const noRecords = await waitUntil(async () => { rec = await openRecords(gh, o.recordsPrefix); return rec.length === 0; }, { waitMs: o.mergeWaitMs, pollMs: o.pollMs, sleepFn: o.sleepFn, now: o.now });
  if (!noRecords) return stop(`čeká neslité PR s otisky (${rec.map((n) => `#${n}`).join(' ')}) — slijte ho nebo zavřete`);

  const t0 = o.now();
  const d = await gh.raw('POST', `/actions/workflows/${encodeURIComponent(o.workflow)}/dispatches`, { ref: o.branch, inputs: { function: csv, dry_run: 'false', list_hash: approval.h, request_sha: approval.sha } });
  if (d.status !== 204) return stop(`dispatch ${o.workflow} selhal (HTTP ${d.status})`);
  o.log(`🎯 ${csv}: dispatch ${o.workflow} (jeden běh)`);
  let run = null;
  await waitUntil(async () => {
    run = findRunFor((await gh.call('GET', `/actions/workflows/${encodeURIComponent(o.workflow)}/runs?event=workflow_dispatch&branch=${encodeURIComponent(o.branch)}&per_page=20`))?.workflow_runs, csv, t0, o.branch);
    return Boolean(run);
  }, { waitMs: o.findMs, pollMs: Math.max(5_000, Math.round(o.pollMs / 4)), sleepFn: o.sleepFn, now: o.now });
  if (!run) return stop(`běh po dispatchi se do ${Math.round(o.findMs / MIN)} min neobjevil`);
  const url = run.html_url ?? '';
  const ended = await waitUntil(async () => { run = await gh.call('GET', `/actions/runs/${run.id}`); return run.status === 'completed'; }, { waitMs: o.runWaitMs, pollMs: o.pollMs, sleepFn: o.sleepFn, now: o.now });
  if (!ended) return stop(`běh neskončil do ${Math.round(o.runWaitMs / MIN)} min`, url);
  // Po konci (i neúspěšném) počkat na sloučení otisků: co je v seznamu build účtů, je nasazené.
  let why = '';
  const merged = await waitUntil(async () => {
    const [m, r] = [await o.readMigrated(), await openRecords(gh, o.recordsPrefix)];
    res.done = names.filter((n) => m.has(n));
    const missing = names.filter((n) => !m.has(n));
    why = r.length ? `čeká PR s otisky ${r.map((n) => `#${n}`).join(' ')}` : run.conclusion === 'success' && missing.length ? `${missing.join(', ')} není v seznamu build účtů na větvi ${o.branch}` : '';
    return !why;
  }, { waitMs: o.mergeWaitMs, pollMs: o.pollMs, sleepFn: o.sleepFn, now: o.now }).catch((err) => { why = `kontrola sloučení selhala (${err.message})`; return false; });
  if (run.conclusion !== 'success') {
    let failed = [];
    try { failed = ((await gh.call('GET', `/actions/runs/${run.id}/jobs?per_page=100`))?.jobs ?? []).filter((j) => j.conclusion === 'failure').map((j) => j.name); } catch { /* jen doplněk důvodu */ }
    return stop(`běh skončil ${run.conclusion}${failed.length ? ` (${failed.slice(0, 3).join(', ')})` : ''}${merged ? '' : `; ${why}`}`, url);
  }
  if (!merged) return stop(`nasazeno, ale otisky se nesloučily: ${why}`, url);
  o.log(`✅ ${csv}: nasazeno, otisky sloučené`);
  res.current = null;
  return res;
}

/** Hotovo = žádné zastavení ani nestihnuté funkce (volající podle toho zapíše `error` na žádost, bod 6). */
export const batchOk = (res) => !res.stopped && !(res.unfinished?.length);

/**
 * Zpráva do kanálu `notify` (TG-1): verdikt na prvním řádku, jedna akce na 🟡/🔴 řádek, nejvýš jeden odkaz (běh, který selhal, jinak běh skriptu).
 * POUCENI(#1084): po selhání žádné „spusť znovu“ — re-run deploy-new-fn je (správně) zakázaný; další krok je nová žádost od kapitána
 * (status `error` → coveredBy → nová zpráva s tlačítkem) nebo nový běh přes Run workflow. Test: newfn-run.test.mjs (bod 8).
 * Prázdný výsledek (nic k nasazení) = '' (nic se neposílá).
 */
export function runMessage(res, { runUrl = '' } = {}) {
  const list = (ns) => ns.join(', ');
  const lines = [];
  if (res.stopped) {
    const n = res.stopped.names ?? [];
    lines.push(`🔴 ${n.length === 1 ? `Nová funkce ${n[0]} se nenasadila` : `Nové funkce ${list(n)} se nenasadily`}: ${clip(res.stopped.reason, 140)}`);
    if (res.done.length) lines.push(`✅ Nasazeno: ${list(res.done)}`);
    lines.push('🟡 Nová žádost s tlačítkem přijde s dalším během kapitána (Re-run nejde) → když nepřijde, založte nový běh přes Run workflow');
  } else if (res.done.length) {
    lines.push(`✅ Nasazeno ${res.done.length} ${res.done.length === 1 ? 'nová funkce' : res.done.length < 5 ? 'nové funkce' : 'nových funkcí'} jedním během: ${list(res.done)} — otisky sloučené, příště je nasadí okno`);
  }
  if (res.unfinished?.length) lines.push(`🟡 Nestihnuto (limit běhu): ${list(res.unfinished)} — nová žádost přijde s dalším během kapitána`);
  if (!lines.length) return '';
  const url = String(res.stopped?.url || runUrl).replace(/[^A-Za-z0-9_.:/#-]/g, '').slice(0, 200);
  if (url) lines.push(url);
  return lines.join('\n');
}
