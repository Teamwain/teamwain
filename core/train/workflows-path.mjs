// Ported from <upstream> scripts/release/lib/workflows-path.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Port: names of the environment / workflow come from config (names.mjs), the default branch from `project.defaultBranch`; `checkEnvironment` stays fail closed.
// scripts/release/lib/workflows-path.mjs — cesta „workflow“ kapitána (CAPTAIN-WF-1): PR, které mění .github/workflows/
// (v dávce i PR, jehož update-branch by z masteru přinesl změnu workflow; v sériovém toku ho od CAPTAIN-STALE-WF-1 brána sloučí
// s masterem lokálně — `prepareMode`), kapitán nezpracuje tokenem běhu (github.token právo `workflows`
// nemá a mít nemá, #438), ale identitou s tímto právem — a sloučí ho JEN po schválení vlastníkem v kanálu schvalování.
//
// Jak to jde (docs/platform/release-train.md § 2.4b):
//   1. plán kapitána PR označí (`workflows`), z běžného pořadí ho vyjme; nejvýš 1 takové PR na okno,
//   2. job `workflows` kapitána (po slotech) volá release-ship-one.yml s `workflows: true`: job `route` ověří environment
//      `captain-workflows` (existuje + nasazení JEN z větve master) a rozhodne, jestli update-branch potřebuje identitu s právem
//      workflows (prepare_wf); brána (gate, kód z PR) token nikdy nedostane a environment nemá,
//   3. po zelené bráně job await_wf zapíše žádost o schválení a pošle žádost do kanálu schvalování (lib/workflows-approval.mjs);
//      sloučí až release-ship-workflows.yml, který po klepnutí spustí webhook schválení.
// Povinného schvalovatele environmentu (GitHub Pro v soukromém repu ho neumí) nahrazuje schválení v kanálu schvalování; ochranu
// secretů environmentu drží omezení nasazení na master. Bez environmentu = chování jako dřív: odloženo + komentář s postupem.
//
// Čisté funkce + funkce nad vloženým klientem GitHubu (testy: __tests__/workflows-path.test.mjs).

import { isWorkflowPath } from '#core/merge/conflict-allowlist.mjs';
import { APPROVAL_CONTEXT, APPROVAL_CREATOR, APPROVAL_TTL_MS } from '#core/approval/workflows-approval.mjs';
import { applyRiskGate } from '#core/risk/pr-risk.mjs';
import { DEFAULT_TRAIN_NAMES, trainNames, validBranch } from './names.mjs';

// Port: the names below are only the DEFAULTS of the teamwain templates; the project's own come from the release-train data (`names`, see names.mjs).
export const WORKFLOWS_ENV = DEFAULT_TRAIN_NAMES.environment;
export const WORKFLOWS_SECRET = DEFAULT_TRAIN_NAMES.secret;
export const SHIP_WORKFLOWS_FILE = DEFAULT_TRAIN_NAMES.shipWorkflows;
export const MAX_WORKFLOW_PRS_PER_WINDOW = 1;

/** Mění některý soubor .github/workflows/? */
export const touchesWorkflows = (files) => files.some((f) => isWorkflowPath(f));

/**
 * Co PR potřebuje: `prChanges` = PR sám mění workflow (squash merge tokenem bez `workflows` GitHub odmítne),
 * `masterBrings` = master od rozvětvení změnil workflow (update-branch / push vyřešeného konfliktu by ho přinesl do větve → 403).
 * Compare head...base vrací změny na masteru od merge-base. Selže-li compare, bere se `masterBrings` = false: prepare pak
 * dostane 403 a PR se odloží jako dřív (#438) — horší jen o jeden běh, ne nebezpečnější.
 */
export async function workflowNeeds(gh, n, pull = null, base = null) {
  const p = pull ?? await gh.call('GET', `/pulls/${n}`);
  const files = (await gh.paginate(`/pulls/${n}/files`)).map((f) => f.filename);
  let masterFiles = [];
  try {
    const cmp = await gh.call('GET', `/compare/${p.head.sha}...${base ?? p.base.ref}`);
    masterFiles = (cmp.files ?? []).map((f) => f.filename);
  } catch { /* viz komentář výše */ }
  return { prChanges: touchesWorkflows(files), masterBrings: touchesWorkflows(masterFiles), files };
}

/** Identita pro jednotlivé joby: `workflows` (environment + schválení) jen tam, kde ji opravdu potřeba. */
export function pickIdentity({ prChanges, masterBrings }) {
  return { prepare: masterBrings ? 'workflows' : 'default', finish: prChanges ? 'workflows' : 'default' };
}

/** PR patří na cestu „workflow“? (z plánu: soubory PR + příznak, že master přináší změnu workflow) */
export const needsWorkflowsPath = (pr) => touchesWorkflows(pr.files ?? []) || pr.masterWorkflows === true;

const SHA_RE = /^[0-9a-f]{40}$/;

/**
 * CAPTAIN-STALE-WF-1: jak připravit PR, které je pozadu za masterem.
 *   'local-merge'   PR workflow samo NEMĚNÍ a master ho přináší → žádný update-branch (token bez `workflows` by dostal 403);
 *                   brána otestuje lokálně sloučený strom (hlava PR + přesné SHA masteru) a `finish` sloučí squash přes API.
 *   'update-branch' vše ostatní beze změny (PR mění workflow = cesta „workflow“ se schválením; identita s právem workflows).
 */
// POUCENI(#842): po sloučení PR se změnou workflow padala VŠECHNA ostatní PR na cestu „workflow“ (1 za okno + klepnutí) jen kvůli update-branch.
// Ruleset masteru aktuální větev nevyžaduje (strict=false), stačí otestovat sloučený strom a před mergem ověřit, že se master nepohnul.
// Test: __tests__/captain.test.mjs („CAPTAIN-STALE-WF-1 (a)–(e)“).
export function prepareMode({ prChanges, masterBrings, workflowsAllowed = false }) {
  return !workflowsAllowed && prChanges === false && masterBrings === true ? 'local-merge' : 'update-branch';
}

/**
 * CAPTAIN-STALE-WF-1, sériový tok: PR, kterému workflow jen přinesl master, jde do běžných slotů (i v hodinovém běhu) — příznak
 * `masterWorkflows` se mu shodí. Dávka (AD, `batch`) lokální sloučení nemá → beze změny (dávka má masterOnlyToBatch, #1262).
 */
export const masterOnlyToNormal = (prs, { batch = false } = {}) => (batch ? prs
  : prs.map((p) => (p.masterWorkflows === true && !touchesWorkflows(p.files ?? []) ? { ...p, masterWorkflows: false, localMerge: true } : p)));

/**
 * KAPITAN-DAVKA-PO-WORKFLOW (#1262): PR, kterému workflow jen přinesl master, jde v dávce do dávky — příznak `masterWorkflows` se shodí
 * a položka dostane `needsWf` (větev dávky pushne job `push_wf` a `syncHead` ve `finish` token s právem workflows). PR, které workflow
 * samo mění, zůstává beze změny (cesta „workflow“ mimo dávku).
 */
export const masterOnlyToBatch = (prs) => prs.map((p) => (p.masterWorkflows === true && !touchesWorkflows(p.files ?? []) ? { ...p, masterWorkflows: false, needsWf: true } : p));

/**
 * DLUH-126 / #1262: režim dávky pro jeden běh kapitána. Bez `batchVar === true` (proměnná CAPTAIN_BATCH) vždy `batch: false`.
 * Jinak dávka běží VŽDY; PR „workflow jen z masteru“ ji nevypíná, jen nastaví `needsWf` (masterOnlyToBatch). PR, které workflow samo mění,
 * volbu nemění (jde cestou „workflow“ mimo dávku).
 * POUCENI(#1262): dřív jedno PR „workflow přinesl master“ vypnulo dávku pro celý běh a kapitán slučoval po jednom (~20 min/PR, 13. 11.).
 * Test: __tests__/batch-for-run.test.mjs.
 * @returns { batch: boolean, needsWf: boolean, reason: string }
 */
export function batchForRun({ batchVar, prs = [] }) {
  if (batchVar !== true) return { batch: false, needsWf: false, reason: 'dávka není povolena (CAPTAIN_BATCH)' };
  const hits = [...prs].sort((a, b) => a.number - b.number).filter((p) => p.masterWorkflows === true && !touchesWorkflows(p.files ?? []));
  return hits.length
    ? { batch: true, needsWf: true, reason: `workflow přinesl master (${hits.map((p) => `#${p.number}`).join(', ')}) → dávka s tokenem s právem workflows` }
    : { batch: true, needsWf: false, reason: 'žádné PR s workflow jen z masteru' };
}

/**
 * DROBNOSTI-2 (bod 116): řádek upozornění na neplatnou hodnotu proměnné CAPTAIN_BATCH (`raw` = process.env.BATCH kroku plánu).
 * Platné jsou jen undefined, '', 'true', 'false' — přesná shoda bez trim, jako `[ "$BATCH" = true ]` ve workflow. Jinak null = bez upozornění.
 * POUCENI(#1221): 11. 11. `true:` (s dvojtečkou) tiše vypnulo dávku; kapitán slučoval po jednom. Test: __tests__/batch-for-run.test.mjs.
 * @returns {string|null}
 */
export function batchVarWarning(raw) {
  if (raw === undefined || raw === null || raw === '' || raw === 'true' || raw === 'false') return null;
  const shown = JSON.stringify(String(raw).slice(0, 20).replace(/[`\r\n]/g, '?'));
  return `⚠️ CAPTAIN_BATCH má neplatnou hodnotu ${shown} — platí jen true / false / prázdná; dávka v tomto běhu NEBĚŽÍ`;
}

/**
 * Konflikt lokálního sloučení hlavy PR s masterem (`git merge-tree --write-tree`, bez pracovního stromu). `git` = makeGit nad klonem
 * s oběma commity. @returns { ok: true, tree } | { ok: false, conflict: true, files } | { ok: false, reason }
 */
export function localMergeCheck(git, { head, master }) {
  const mt = git(['merge-tree', '--write-tree', '--name-only', '-z', head, master], { allowFail: true });
  const [tree, ...rest] = String(mt.stdout ?? '').split('\0');
  const files = [];
  for (const f of rest) { if (f === '') break; files.push(f); }
  if (mt.code === 1) return { ok: false, conflict: true, files };
  if (mt.code !== 0 || !SHA_RE.test((tree ?? '').trim())) return { ok: false, reason: `merge-tree ${head.slice(0, 8)} + ${master.slice(0, 8)} selhal` };
  return { ok: true, tree: tree.trim() };
}

/**
 * CAPTAIN-STALE-WF-1 v přípravě (jen token bez `workflows`): připne SHA masteru a rozhodne `prepareMode`. U 'local-merge' ověří
 * vloženým `checkLocalMerge({ head, master, ref })` (captain-prepare.mjs: localMergeCheck v klonu bez checkoutu), že sloučení nemá konflikt.
 * Chyba čtení masteru / compare = 'update-branch' jako dřív (403 → odloženo, #438): horší jen o běh, ne nebezpečnější.
 * @returns { mode: 'update-branch' } | { mode: 'local-merge', master } | { mode: 'skip', reason } | { mode: 'defer', files, reason }
 */
export async function planLocalMerge(gh, n, pull, { checkLocalMerge = null } = {}) {
  let master = null;
  try { master = (await gh.call('GET', `/git/ref/heads/${pull.base.ref}`))?.object?.sha ?? null; } catch { /* viz výše */ }
  if (!SHA_RE.test(master ?? '')) return { mode: 'update-branch' };
  const needs = await workflowNeeds(gh, n, pull, master);
  if (prepareMode(needs) !== 'local-merge') return { mode: 'update-branch' };
  if (typeof checkLocalMerge !== 'function') return { mode: 'skip', reason: 'nezpracováno (běh skončil dřív): lokální sloučení s masterem nejde ověřit (chybí kontrola, CAPTAIN-STALE-WF-1)' };
  let c;
  try { c = await checkLocalMerge({ head: pull.head.sha, master, ref: pull.head.ref }); } catch (err) {
    return { mode: 'skip', reason: `nezpracováno (běh skončil dřív): lokální sloučení s masterem nejde ověřit (${String(err?.message ?? err).slice(0, 120)})` };
  }
  if (c?.conflict) return { mode: 'defer', files: c.files ?? [], reason: 'odloženo (master přináší workflow a sloučení s ním má konflikt — ruční merge masteru)' };
  if (!c?.ok) return { mode: 'skip', reason: `nezpracováno (běh skončil dřív): lokální sloučení s masterem nejde ověřit (${c?.reason ?? '?'})` };
  return { mode: 'local-merge', master };
}

/**
 * SHIP-B-1: PR, kterému workflow jen PŘINESL master (samo je nemění), na cestě „workflow“ nemá vlastní klepnutí Schválit (`finish` je běžný) →
 * bránu rizika B musí projít jako běžné PR. Odložená (`kind: 'risk-b'`) jdou do žádosti o klepnutí. PR, které workflow samo mění, se nemění:
 * jejich klepnutí `wfa` je zároveň schválením B.
 * @returns { rest, deferred }
 */
export function gateMasterOnlyWorkflowPrs(prs, cfg) {
  const masterOnly = (p) => needsWorkflowsPath(p) && !touchesWorkflows(p.files ?? []);
  const gated = applyRiskGate(prs.filter(masterOnly), cfg);
  return { rest: prs.filter((p) => !masterOnly(p) || gated.kept.includes(p)), deferred: gated.deferred };
}

/**
 * Rozdělí kandidáty kapitána: běžná PR jdou do planWindow beze změny, PR s workflow mimo pořadí slotů (nejvýš `max` na okno,
 * nejnižší číslo první), ostatní s workflow = odloženo na další okno.
 * VLAK-DROBNE-1 (13): místo „nejvýš 1 PR se změnou workflow“ zabírá jen PR, které workflow MĚNÍ SAMO. PR, kterému workflow jen přinesl master
 * (`masterWorkflows`), má přednost vlastník změny: jde na cestu „workflow“ jen tehdy, když na ní nečeká žádné PR se změnou workflow (21. 10. #637
 * zabralo místo a #638 / #640 se odložila — podruhé už by master-only PR nevytlačilo PR, které workflow opravdu mění).
 */
export function splitWorkflowPrs(prs, { max = MAX_WORKFLOW_PRS_PER_WINDOW } = {}) {
  const normal = prs.filter((p) => !needsWorkflowsPath(p));
  const byNumber = (a, b) => a.number - b.number;
  const own = prs.filter((p) => needsWorkflowsPath(p) && touchesWorkflows(p.files ?? [])).sort(byNumber);
  const masterOnly = prs.filter((p) => needsWorkflowsPath(p) && !touchesWorkflows(p.files ?? [])).sort(byNumber);
  const workflows = [...own.slice(0, max), ...masterOnly].slice(0, max);
  const reason = `v okně smí být nejvýš ${max} PR se změnou workflow (schvaluje vlastník) — odloženo na další okno`;
  return {
    normal,
    workflows,
    deferred: [...own, ...masterOnly].filter((p) => !workflows.includes(p)).map((p) => ({ ...p, kind: 'workflows', reason })),
  };
}

/**
 * VLAK-HODINY-1: čeká PR na klepnutí? Nejnovější status `release-train/workflows-approval` na AKTUÁLNÍ hlavě je pending od kapitána
 * a mladší než 24 h (čas zapisuje GitHub). Takové PR kapitán v dalším běhu nepouští znovu bránou (nový nonce by zneplatnil starší
 * tlačítko a vlastníkovi by chodila nová zpráva každou hodinu); tlačítko platí, dokud ho vlastník nepoužije nebo nevyprší. Otisk HMAC tu
 * záměrně neověřuje (plán klíč nemá): podvržený pending status může nejvýš odložit PR o ≤ 24 h, nic neschválí ani nesloučí.
 * `statuses` = GET /commits/{sha}/statuses (nejnovější první).
 */
export function approvalPending(statuses, { now = Date.now() } = {}) {
  const latest = (statuses ?? []).find((s) => s?.context === APPROVAL_CONTEXT);
  if (!latest || latest.state !== 'pending' || latest.creator?.login !== APPROVAL_CREATOR) return false;
  const created = Date.parse(latest.created_at ?? '');
  return Number.isFinite(created) && now - created <= APPROVAL_TTL_MS && created - now <= 5 * 60 * 1000;
}

/** PR cesty „workflow“ s čekající žádostí (`approvalPending`) pryč z kandidátů; zvlášť jako odložená s důvodem. */
export function partitionAwaitingApproval(prs) {
  const waits = (p) => needsWorkflowsPath(p) && p.approvalPending === true;
  return {
    rest: prs.filter((p) => !waits(p)),
    awaiting: prs.filter(waits).map((p) => ({ ...p, kind: 'workflows', reason: 'čeká na schválení (žádost platí 24 h) — znovu se nepouští bránou' })),
  };
}

/**
 * Hodinový běh kapitána (window=hourly) cestu „workflow“ nepouští: každá další brána by zapsala nový nonce a zneplatnila tlačítko.
 * PR s workflow jdou jen v 11:30 / 19:30 a z ruky (tiše do odložených, jen souhrn běhu).
 * CAPTAIN-WF-HOURLY-1: výjimka pro hodinový slot z `riskB.tapSlots` (`inTapSlot === true`, vlastník je u telefonu): v `workflows` zůstane nejvýš
 * 1 PR (první v pořadí), zbytek se odloží se stejným důvodem. `inTapSlot` false / chybí = dnešní chování (fail closed).
 * POUCENI(#866): je bezpečná, protože PR s živou žádostí už `partitionAwaitingApproval` vyřadil před splitem → nonce se u nich nepřepisuje.
 */
export function deferWorkflowsForHourly(split, { inTapSlot = false } = {}) {
  const keep = inTapSlot === true ? split.workflows.slice(0, 1) : [];
  return {
    ...split,
    workflows: keep,
    deferred: [...split.deferred, ...split.workflows.filter((p) => !keep.includes(p)).map((p) => ({ ...p, kind: 'workflows', reason: 'hodinový běh: PR se změnou workflow jde jen v oknech kapitána nebo z ruky (schválení kanálem schvalování)' }))],
  };
}

/**
 * Je environment nastavený tak, aby jeho secrety (token s právem workflows, klíč HMAC) dostal jen běh z výchozí větve?
 * Podmínka: Deployment branches → Selected branches a v seznamu PRÁVĚ `defaultBranch` (typ branch). Povinný schvalovatel se nevyžaduje
 * (GitHub Pro v soukromém repu ho neumí) — schvaluje se kanálem schvalování (adapter approve, core/approval/workflows-approval.mjs). Neexistující environment by GitHub
 * při prvním použití v jobu založil BEZ omezení — proto se kontroluje PŘED spuštěním jobu s environmentem.
 * `policies` = výpis GET /environments/{env}/deployment-branch-policies (branch_policies).
 * Port: jméno environmentu z `names.environment` a výchozí větev z `defaultBranch`; chybí-li / je neplatné jedno z nich = `ok: false` (fail closed, žádné přepsání výchozí větví `master`).
 * @returns { ok: true, warnings: string[] } | { ok: false, reason }
 */
export function envReady(env, policies = [], { names = DEFAULT_TRAIN_NAMES, defaultBranch } = {}) {
  const branch = validBranch(defaultBranch);
  if (!branch) return { ok: false, reason: 'výchozí větev projektu chybí nebo je neplatná (project.defaultBranch)' };
  const name = names?.environment;
  if (typeof name !== 'string' || name === '') return { ok: false, reason: 'jméno environmentu workflow cesty chybí (names.environment)' };
  if (!env || env.name !== name) return { ok: false, reason: `environment ${name} neexistuje` };
  const dbp = env.deployment_branch_policy;
  if (!dbp || dbp.custom_branch_policies !== true) return { ok: false, reason: `environment ${name} není omezený na větev ${branch} (Deployment branches → Selected branches → ${branch})` };
  const found = policies.map((p) => `${p.type ?? 'branch'}:${p.name}`);
  if (found.length !== 1 || found[0] !== `branch:${branch}`) return { ok: false, reason: `environment ${name} smí nasazovat jen z větve ${branch} (teď: ${found.join(', ') || 'nic'})` };
  const warnings = [];
  const reviewers = (env.protection_rules ?? []).filter((r) => r.type === 'required_reviewers');
  if (reviewers.length) warnings.push(`environment ${name} má povinného schvalovatele — joby s environmentem budou navíc čekat na schválení v GitHubu (schvaluje se kanálem schvalování, schvalovatele smažte)`);
  return { ok: true, warnings };
}

/**
 * GET environmentu a jeho seznamu větví tokenem běhu (`actions: read`). 404 i jiná chyba = není připraveno (fail closed).
 * `opts` = { names (trainNames), defaultBranch } z configu projektu; bez nich (nebo s neplatnými) `ok: false` ještě před čtením z GitHubu.
 */
export async function checkEnvironment(gh, { names = DEFAULT_TRAIN_NAMES, defaultBranch } = {}) {
  if (!validBranch(defaultBranch)) return { ok: false, reason: 'výchozí větev projektu chybí nebo je neplatná (project.defaultBranch)' };
  const name = names?.environment;
  if (typeof name !== 'string' || name === '') return { ok: false, reason: 'jméno environmentu workflow cesty chybí (names.environment)' };
  const path = `/environments/${encodeURIComponent(name)}`;
  const r = await gh.raw('GET', path);
  if (r.status === 404) return { ok: false, reason: `environment ${name} neexistuje` };
  if (r.status !== 200) return { ok: false, reason: `environment ${name} nejde ověřit (HTTP ${r.status})` };
  let policies = [];
  if (r.data?.deployment_branch_policy?.custom_branch_policies === true) {
    const p = await gh.raw('GET', `${path}/deployment-branch-policies?per_page=100`);
    if (p.status !== 200) return { ok: false, reason: `seznam větví environmentu ${name} nejde ověřit (HTTP ${p.status})` };
    policies = p.data?.branch_policies ?? [];
  }
  return envReady(r.data, policies, { names, defaultBranch });
}

/**
 * Funkce `checkEnvironment(gh) → { ok, reason }`, jakou čeká `verifyVeto` (core/approval/wf-veto-verify.mjs): jména a výchozí větev jsou už svázané.
 * Neplatná jména v configu (`trainNames`) = funkce, která vždy vrací `ok: false` (fail closed).
 */
export function makeCheckEnvironment({ cfg, defaultBranch }) {
  const t = trainNames(cfg);
  if (!t.ok) return async () => ({ ok: false, reason: t.reason });
  return (gh) => checkEnvironment(gh, { names: t.names, defaultBranch });
}

/**
 * Job `route` workflow „ship one“ (jen `workflows: true`): environment ověřit znovu (běh jde spustit i ručně) a rozhodnout identitu.
 * @returns { proceed, prepare, finish, reason? }
 */
export async function routeWorkflowsPr(gh, n, opts = {}) {
  const env = await checkEnvironment(gh, opts);
  if (!env.ok) return { proceed: false, reason: env.reason };
  const pull = await gh.call('GET', `/pulls/${n}`);
  if (pull.state !== 'open') return { proceed: false, quiet: true, reason: 'PR už není otevřené' };
  const needs = await workflowNeeds(gh, n, pull);
  return { proceed: true, ...pickIdentity(needs), needs: { prChanges: needs.prChanges, masterBrings: needs.masterBrings }, warnings: env.warnings };
}
