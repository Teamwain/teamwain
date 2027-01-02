// Ported from <upstream> scripts/release/lib/dispatch-deploy.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Port generalisation: the dispatch ref / run branch is the default branch of the train context (upstream `master`), the deploy group name is `cfg.deploy.group` (default `deploy`),
// hosting workflows come from `cfg.hosting` when the project has any. A real dispatch only through the injected client (tests never start a workflow).
// scripts/release/lib/dispatch-deploy.mjs — „vystřel a zapomeň“ pro okno a hotfix (T8-2, docs/platform/_proposals/2026-10-11-t8-rizeni-bez-cekani.md
// § 3.1, § 4 R1/R3/R5). Okno a hotfix zkontrolují, že ve skupině nasazení nic neběží ani nečeká, dispatchnou deploy workflow
// s `origin` + `context`, ověří, že běh vznikl (do 5 min), a skončí. Souhrn, hosting a oznámení po nasazení dělá job `after`
// v deploy workflow (upstream T8-1). Samostatný soubor, aby se nepletl s #355 (rollback) v window-run.mjs.

import { validateContext, WAITING_STATUSES } from '#core/train/deploy-context.mjs';
import { declaresInput, dispatchWorkflow, findDispatchedRun, dispatchRunsPath, requireBranch } from '#core/train/window-run.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Stavy, ve kterých běh skupinu nasazení obsazuje: čeká (WAITING_STATUSES) nebo běží. */
export const BUSY_STATUSES = [...WAITING_STATUSES, 'in_progress'];

/**
 * Běhy, kvůli kterým se nesmí dispatchnout (R1): GitHub drží ve skupině nejvýš jeden čekající běh a novější dispatch
 * ho ZRUŠÍ — zrušený běh nespustí ani `after`, takže by se nikdo nedozvěděl, že se nenasadilo. Proto i běžící běh:
 * náš dispatch by po něm čekal a stal by se tím zranitelným čekajícím během. Bez duplicit, nejstarší první.
 */
export function busyRuns(runs) {
  const seen = new Map();
  for (const r of runs) if (BUSY_STATUSES.includes(r.status) && !seen.has(String(r.id))) seen.set(String(r.id), r);
  return [...seen.values()].sort((a, b) => Date.parse(a.created_at ?? 0) - Date.parse(b.created_at ?? 0));
}

/** Name of the concurrency group of the deploy workflows (for texts); `cfg.deploy.group`, default `deploy`. */
export const groupName = (cfg) => cfg.deploy?.group ?? 'deploy';

/** Workflows of the deploy group: the deploy workflow + the hosting workflows of the project (`cfg.hosting`, optional). */
export const groupWorkflows = (cfg) => [...new Set([cfg.deploy.workflow, ...(cfg.hosting ?? []).map((h) => h.workflow)])];

/** Načte běhy skupiny nasazení ve stavech BUSY_STATUSES (GitHub filtruje jen po jednom stavu). */
export async function listBusyRuns(gh, cfg) {
  const runs = [];
  for (const wf of groupWorkflows(cfg)) {
    for (const st of BUSY_STATUSES) runs.push(...(await gh.call('GET', `/actions/workflows/${wf}/runs?status=${st}&per_page=20`)).workflow_runs);
  }
  return busyRuns(runs);
}

/**
 * Vstupy dispatche okna (T8-3): `only` je PRÁZDNÉ — plán okna (window-plan.mjs) počítá až deploy job na serveru nad živým plánem.
 * Okno tak neposílá seznam funkcí a nepotřebuje build. Počet vstupů se nemění (9 + origin/context z T8-1 = jen ty, co už jsou).
 * `dry` = dry-run nasazení (rozhodnutí 6 v návrhu T8).
 */
export function windowDeployInputs({ cfg, workflowText, dry }) {
  const inputs = { codebase: 'all', only: '', dry_run: String(Boolean(dry)), include_critical: String(cfg.deploy.includeCritical) };
  // Plán okna na serveru staví kroky jen v režimu fast (skupiny účtů); deploy workflow jiný režim u origin=window odmítne.
  if (!declaresInput(workflowText, 'mode') || cfg.deploy.mode !== 'fast') throw new Error('Okno vyžaduje deploy workflow se vstupem mode a cfg.deploy.mode=fast (plán okna na serveru, T8-3).');
  inputs.mode = cfg.deploy.mode;
  if (declaresInput(workflowText, 'auto')) inputs.auto = 'true';
  return inputs;
}

const CONTROL = /[\u0000-\u001f\u007f]/g;
const RUN_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/;

/**
 * Context okna pro `after` (schéma validateContext): window, source, runUrl, manualOnly. Seznam „ručně z notebooku“ se ořízne
 * na limity schématu (60 položek, 200 znaků, celek ≤ 8000 znaků) — raději zkrácený seznam s počtem zbytku než okno, které nedispatchne.
 */
export function windowContext({ window, source, runUrl, manual = [] }) {
  const ctx = {};
  if (window) ctx.window = window;
  if (source) ctx.source = source;
  if (runUrl && RUN_URL.test(runUrl)) ctx.runUrl = runUrl;
  const items = manual.map((m) => String(m).replace(CONTROL, ' ').trim().slice(0, 200)).filter(Boolean);
  if (items.length) {
    let keep = Math.min(items.length, 60);
    const build = (n) => (n < items.length ? [...items.slice(0, n - 1), `… a ${items.length - n + 1} dalších (viz běh okna)`] : items.slice(0, n));
    while (keep > 1 && JSON.stringify({ ...ctx, manualOnly: build(keep) }).length > 7900) keep -= 1;
    ctx.manualOnly = build(keep);
  }
  return ctx;
}

/** Context hotfixu pro `after`: důvod (povinný) a odkaz na běh hotfixu. */
export function hotfixContext({ reason, runUrl }) {
  const ctx = { reason: String(reason ?? '').trim() };
  if (runUrl && RUN_URL.test(runUrl)) ctx.runUrl = runUrl;
  return ctx;
}

/**
 * Přidá k vstupům dispatche `origin` a `context` (JSON řetězec). Fail closed: neplatný context nebo workflow bez vstupů
 * origin/context (= `after` by neběžel a souhrn by se ztratil) → chyba, nic se nedispatchne.
 */
export function withOrigin(inputs, { origin, context, workflowText, config = null }) {
  for (const i of ['origin', 'context']) {
    if (!declaresInput(workflowText, i)) throw new Error(`Deploy workflow nedeklaruje vstup ${i} (T8-1) — bez něj by souhrn nikdo neposlal, nedispatchuji.`);
  }
  const text = JSON.stringify(context ?? {});
  const v = validateContext(text, { origin, config });
  if (!v.ok) throw new Error(`Neplatný context pro ${origin}: ${v.errors.join('; ')}`);
  return { ...inputs, origin, context: text };
}

/**
 * #355 (RELEASE-ROLLBACK-1): ROLLBACK_ENABLED=true → `context.rollback=true` (snímek revizí před nasazením, job Rollback po červeném
 * HTTP smoke). Žádný nový vstup workflow — příznak jede v JSON `context` (vstupů zůstává 7) a deploy workflow ho sám potvrdí proti
 * vars.ROLLBACK_ENABLED (job rollback-gate). Vypnuto nebo dry-run = vstupy beze změny. Volat PO withOrigin (context už je řetězec).
 */
export function withRollback(inputs, { enabled, config = null }) {
  if (!enabled || inputs.dry_run !== 'false') return inputs;
  const context = JSON.stringify({ ...JSON.parse(inputs.context ?? '{}'), rollback: true });
  const v = validateContext(context, { origin: inputs.origin ?? 'manual', config });
  if (!v.ok) throw new Error(`Neplatný context s rollbackem: ${v.errors.join('; ')}`);
  return { ...inputs, context };
}

/**
 * Diagnostika nenalezení (#1575): jen do logu jobu — počet běhů v odpovědi, nejnovější běh, t0, rozdíl hodin a HTTP stav posledního volání,
 * aby šel další výskyt „běh nevznikl“ určit (stránkování bylo 21. 11. vyloučeno daty).
 */
export function notFoundDiagnostics(runs, t0Ms, { nowMs, httpStatus = 200 } = {}) {
  const newest = [...(runs ?? [])].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  return [
    `🔎 běh po dispatchi nenalezen: runs=${runs?.length ?? 0}, HTTP=${httpStatus}, t0=${new Date(t0Ms).toISOString()}`,
    `nejnovější: ${newest ? `created_at=${newest.created_at} event=${newest.event} head_branch=${newest.head_branch}` : 'žádný'}`,
    `rozdíl hodin (runner − nejnovější created_at): ${newest ? `${Math.round(((nowMs ?? t0Ms) - Date.parse(newest.created_at)) / 1000)} s` : 'n/a'}`,
  ].join(' · ');
}

/** Záložní výpis bez filtrů `created`/`branch` (OKNO-DETEKCE-1): posledních 30 běhů workflow. */
export const fallbackRunsPath = (workflow) => `/actions/workflows/${workflow}/runs?per_page=30`;

/** Záložní shoda: workflow_dispatch na výchozí větvi (`branch`) vytvořený po `t0 − 15 s`; `anyAfter` = existuje jakýkoli běh po `t0` (jen nepotvrzený). */
export function matchFallbackRun(runs, t0Ms, branch, skewMs = 15_000) {
  const run = (runs ?? []).filter((r) => r.event === 'workflow_dispatch' && r.head_branch === requireBranch(branch) && Date.parse(r.created_at) >= t0Ms - skewMs)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0] ?? null;
  const anyAfter = (runs ?? []).some((r) => Date.parse(r.created_at) >= t0Ms);
  return { run, anyAfter };
}

/**
 * Najde běh vzniklý naším dispatchem; po `findMs` vzdá. Na konec běhu NEČEKÁ.
 * Výjimka z `gh.call` (403/5xx po opakováních klienta) smyčku NEukončí tichým null: jedno selhání se zaloguje a hledá se dál do `findMs`;
 * poslední chyba se pak vloží do diagnostiky (HTTP stav).
 * POUCENI(#1674): příčina V27 se z dat nezjistila → po limitu ještě záložní výpis bez filtrů (po 60 s); zaloguje, která cesta běh našla.
 * @returns {{ run, via: 'filters'|'fallback'|null, unconfirmed: boolean }} unconfirmed = běh téhož workflow po t0, ale ne náš workflow_dispatch na výchozí větev.
 */
export async function locateDispatchedRun(gh, workflow, t0Ms, { branch, findMs = 5 * 60_000, pollMs = 10_000, fallbackWaitMs = 60_000, sleepFn = sleep, now = Date.now, log = console.log } = {}) {
  const tFind = now();
  let last = { runs: [], httpStatus: 200 };
  for (;;) {
    try {
      const data = await gh.call('GET', dispatchRunsPath(workflow, t0Ms, branch));
      last = { runs: data.workflow_runs, httpStatus: 200 };
      const run = findDispatchedRun(data.workflow_runs, t0Ms);
      if (run) { log('✅ běh nalezen výpisem s filtry'); return { run, via: 'filters', unconfirmed: false }; }
    } catch (err) {
      last = { runs: last.runs, httpStatus: err.status ?? 'chyba' };
      log(`⚠️ výpis běhů selhal (HTTP ${last.httpStatus}): ${String(err.message).slice(0, 200)}`);
    }
    if (now() - tFind >= findMs) break;
    await sleepFn(pollMs);
  }
  log(notFoundDiagnostics(last.runs, t0Ms, { nowMs: now(), httpStatus: last.httpStatus }));
  await sleepFn(fallbackWaitMs);
  try {
    const data = await gh.call('GET', fallbackRunsPath(workflow));
    const { run, anyAfter } = matchFallbackRun(data.workflow_runs, t0Ms, branch);
    if (run) { log('✅ běh nalezen záložním výpisem bez filtrů'); return { run, via: 'fallback', unconfirmed: false }; }
    log(`🔎 záložní výpis: běh nenalezen (runs=${data.workflow_runs?.length ?? 0}, běh po t0: ${anyAfter ? 'ano' : 'ne'})`);
    return { run: null, via: null, unconfirmed: anyAfter };
  } catch (err) {
    log(`⚠️ záložní výpis selhal (HTTP ${err.status ?? 'chyba'}): ${String(err.message).slice(0, 200)}`);
    return { run: null, via: null, unconfirmed: false };
  }
}

/** Zpětně kompatibilní tvar: jen běh, nebo null. */
export async function findDispatchedRunWithin(gh, workflow, t0Ms, opts = {}) {
  return (await locateDispatchedRun(gh, workflow, t0Ms, opts)).run;
}

/** The second look, before a person is told to repeat a deployment. */
export const SURE_MS = 45_000;
/** How long after the dispatch the group is read again: a run shows up within seconds (V27: 8 s), and our own must be there too. */
export const SETTLE_MS = 10_000;

async function lookOnce(gh, cfg, t0Ms, branch) {
  const lists = await Promise.all(groupWorkflows(cfg).map(async (wf) => (await gh.call('GET', fallbackRunsPath(wf))).workflow_runs ?? []));
  const busy = busyRuns(lists.flat());
  const recent = lists[0].filter((r) => r.event === 'workflow_dispatch' && r.head_branch === branch && Date.parse(r.created_at) >= t0Ms - 15_000);
  const lost = recent.filter((r) => r.conclusion === 'cancelled');
  return { crowd: busy.length > 1 ? busy : [], lost, sure: lost.length > 0 && lost.length === recent.length && !busy.length };
}

/**
 * T287 (#1652): between `listBusyRuns` and the dispatch there is no lock, so the window and the hotfix may both see an empty group and both dispatch: one runs, the other waits, and a third deployment cancels
 * the waiting one without a word. One more look at the group AFTER our dispatch: whoever dispatched last sees both runs and says so. No lock on purpose: a shared concurrency group would make a hotfix wait
 * for a window that hangs (its runner may be an own server that is down) and GitHub would cancel a waiting run there too.
 * Fail open: the deployment is already started, a failed look only goes to the log.
 * @returns {{ crowd: object[], lost: object[] }} `crowd` = all runs in the group when there is more than one, `lost` = deploy runs from the time of our dispatch that were cancelled, `sure` = all of them were and nothing else runs or waits, so ours too
 */
export async function lookAgain(gh, cfg, t0Ms, { branch, sleepFn = sleep, log = console.log } = {}) {
  try {
    let seen;
    for (const ms of [SETTLE_MS, SURE_MS]) { // "ours was cancelled" is said only after a second look: our own run may show up later than the cancelled one of somebody else
      await sleepFn(ms); seen = await lookOnce(gh, cfg, t0Ms, branch);
      if (!seen.sure) break;
    }
    return seen;
  } catch (err) {
    log(`⚠️ kontrola skupiny po spuštění selhala (HTTP ${err.status ?? 'chyba'}): ${String(err.message).slice(0, 200)}`);
    return { crowd: [], lost: [], sure: false };
  }
}

/**
 * What a person reads after `lookAgain`; null = nothing to say. `what` = "Hotfix" / "Okno 12:00". `code` = exit code of the script: an error only when OUR deployment is surely the cancelled one (`sure`: no other run was dispatched
 * meanwhile). GitHub does not say which run is ours, so with more of them the person opens the link: repeating a deployment that was not lost would do harm.
 */
export function groupNote({ crowd = [], lost = [], sure = false }, what, group = 'deploy') {
  const links = (runs) => runs.map((r) => `${r.html_url ?? `#${r.id}`} (${r.conclusion ?? r.status})`).join(', ');
  if (lost.length && !sure) return { code: 0, text: `🟠 ${what} — jedno z nasazení ve frontě ${group} bylo zrušeno → otevřete odkaz a spusťte znovu jen to zrušené, až fronta doběhne`, detail: `Zrušené nasazení: ${links(lost)}` };
  if (lost.length) return { code: 1, text: `🔴 ${what} — nasazení ve frontě ${group} bylo zrušeno → spusťte ho znovu, až fronta doběhne`, detail: `Zrušené nasazení: ${links(lost)}` };
  if (crowd.length) return { code: 0, text: `🟡 ${what} — ve frontě ${group} se sešlo víc nasazení → než všechna doběhnou, nic dalšího nenasazujte (čekající by se zrušilo)`, detail: `Ve frontě: ${links(crowd)}` };
  return null;
}

/**
 * Celý „vystřel a zapomeň“: R1 kontrola → dispatch → ověření, že běh vznikl (nikdy druhý dispatch).
 * `unconfirmed` jen s `allowUnconfirmed: true` (window-run); jinak `not-found` (hotfix-run to neobsluhuje).
 * @returns {{ status: 'busy', busy } | { status: 'dispatched', run, via, crowd, lost } | { status: 'unconfirmed' } | { status: 'not-found' }}
 */
export async function fireDeploy(gh, cfg, inputs, { defaultBranch, now = Date.now, allowUnconfirmed = false, ...findOpts } = {}) {
  const branch = requireBranch(defaultBranch);                 // fail closed: no default branch = no dispatch (before anything is read or sent)
  const busy = await listBusyRuns(gh, cfg);
  if (busy.length) return { status: 'busy', busy };
  const t0 = now();
  await dispatchWorkflow(gh, cfg.deploy.workflow, inputs, branch);
  const f = await locateDispatchedRun(gh, cfg.deploy.workflow, t0, { branch, now, ...findOpts });
  if (f.run) return { status: 'dispatched', run: f.run, via: f.via, ...(await lookAgain(gh, cfg, t0, { branch, ...findOpts })) };
  return { status: f.unconfirmed && allowUnconfirmed ? 'unconfirmed' : 'not-found' };
}

/** Text „čeká předchozí nasazení“ (R1) s odkazy na běhy, které skupinu drží. */
export function busyNote(busy, group = 'deploy') {
  const links = busy.slice(0, 3).map((r) => `${r.html_url ?? `#${r.id}`} (${r.status})`);
  return `⏸️ Nespuštěno: ve skupině ${group} čeká předchozí nasazení — ${links.join(', ')}. Nový dispatch by čekající běh zrušil; spusťte znovu, až doběhne.`;
}
