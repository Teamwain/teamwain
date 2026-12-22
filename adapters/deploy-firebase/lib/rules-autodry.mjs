// Ported from <upstream> scripts/release/lib/rules-autodry.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — DLUH-2B: a rules / index drift after the window starts a DRY RUN of the rules workflow. Port: workflow and file names are parameters.
// Nikdy ostře: ostré nasazení dál jen po /schvaluji a ručním běhu. Čisté funkce + jedna async s vloženým `gh` (node --test, bez sítě).

import { BOT_ACTOR } from '#core/train/probe.mjs';

export const DEFAULT_RULES_WORKFLOW = 'deploy-rules.yml';
/** Stavy běhu, ve kterých by nový dispatch ve skupině workflow pravidel zrušil čekající běh. */
export const ACTIVE_STATUSES = ['queued', 'in_progress', 'waiting', 'pending', 'requested'];
export const DEDUPE_MS = 24 * 3_600_000;
export const DEFAULT_RULES_FILES = ['firestore.rules', 'firestore.indexes.json', 'storage.rules'];

const RULES_PATH_RE = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._\/-]+$/;
/**
 * Port fix (review PR #75): ONE merged map of the rules files for both the drift CLI and the dry-run dedupe (defaults + `rulesFiles` from config);
 * a partial `rulesFiles` must not narrow the dedupe. Paths are repo-relative without `..` (defence in depth). Invalid entry → throws.
 */
export function rulesFileMap(rulesFiles) {
  const map = { rules: DEFAULT_RULES_FILES[0], indexes: DEFAULT_RULES_FILES[1], storage: DEFAULT_RULES_FILES[2], ...(rulesFiles ?? {}) };
  for (const [k, v] of Object.entries(map)) if (typeof v !== 'string' || !RULES_PATH_RE.test(v)) throw new Error(`rulesFiles.${k}: neplatná relativní cesta`);
  return map;
}

/** Věty RULES_DRIFT (oddělené „ · “, tvar z driftLines) → '' | firestore-rules | storage-rules | firestore-indexes | all. Cokoli nejasného → '' (fail closed). */
export function driftWhat(rulesDrift) {
  const parts = String(rulesDrift ?? '').split(' · ').map((x) => x.trim()).filter(Boolean);
  const found = new Set();
  for (const x of parts) {
    const storage = /Pravidla Storage v masteru ≠ živá: (\d+) řádků/.exec(x);
    const rules = /Pravidla v masteru ≠ živá: (\d+) řádků/.exec(x);
    const idx = /Indexy v masteru ≠ živé: (\d+) jen v masteru, (\d+) jen živě(?:; výjimky polí: (\d+) jen v masteru, (\d+) jen živě)?/.exec(x);
    if (storage) { if (Number(storage[1]) > 0) found.add('storage-rules'); } else if (rules) { if (Number(rules[1]) > 0) found.add('firestore-rules'); } else if (idx) {
      // „jen živě“ nasazení bez --force neopraví → nespouštět; počítá se jen „jen v masteru“.
      if (Number(idx[1]) > 0 || Number(idx[3] ?? 0) > 0) found.add('firestore-indexes');
    } else return ''; // porovnání se nepovedlo / neznámá věta
  }
  if (found.size === 0) return '';
  return found.size === 1 ? [...found][0] : 'all';
}

/** Dispatch jen z okna, ostře, na masteru, bez chyby porovnání a s rozpoznaným rozdílem. */
export function decideRulesDry({ origin, dryRun, onMaster, driftError, what }) {
  if (origin !== 'window') return { action: 'skip', status: `nespouští se (původ ${origin})` };
  if (dryRun) return { action: 'skip', status: 'přeskočeno — dry-run' };
  if (!onMaster) return { action: 'skip', status: 'přeskočeno — běh není z master' };
  if (driftError === true) return { action: 'skip', status: 'přeskočeno — porovnání se nepovedlo' };
  if (!what) return { action: 'skip', status: 'bez rozdílu k nasazení' };
  return { action: 'dispatch', status: `🧪 zkouška spuštěna (${what})` };
}

/** Pojistky před dispatchem: žádný aktivní běh; dedupe 24 h (bot dispatch + compare bez souborů pravidel). Chyba API = ok:false. */
export async function rulesDryGuard({ gh, sha, now = Date.now(), workflow = DEFAULT_RULES_WORKFLOW, files = DEFAULT_RULES_FILES }) {
  try {
    for (const st of ACTIVE_STATUSES) {
      const r = await gh.call('GET', `/actions/workflows/${workflow}/runs?status=${st}&per_page=20`);
      if ((r.workflow_runs ?? []).length > 0) return { ok: false, reason: `běh ${workflow} už ${st === 'in_progress' ? 'běží' : 'čeká'} (${st})` };
    }
    const data = await gh.call('GET', `/actions/workflows/${workflow}/runs?event=workflow_dispatch&per_page=30`);
    const last = (data.workflow_runs ?? [])
      .filter((r) => r.event === 'workflow_dispatch' && r.triggering_actor?.login === BOT_ACTOR && now - Date.parse(r.created_at) < DEDUPE_MS)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    if (!last) return { ok: true, reason: '' };
    const cmp = await gh.call('GET', `/compare/${last.head_sha}...${sha}`);
    const changed = (cmp.files ?? []).some((f) => files.includes(f.filename));
    return changed ? { ok: true, reason: '' } : { ok: false, reason: 'zkouška už běžela (pravidla beze změny, < 24 h)' };
  } catch (err) {
    return { ok: false, reason: `kontrola selhala: ${String(err.message).slice(0, 160)}` };
  }
}

/** Celé rozhodnutí + dispatch (dispatch vložený kvůli testům). @returns { status, dispatched, what } */
export async function runRulesDry({ gh, dispatch, sha, now, workflow = DEFAULT_RULES_WORKFLOW, files = DEFAULT_RULES_FILES, ...decision }) {
  const what = driftWhat(decision.rulesDrift);
  const d = decideRulesDry({ ...decision, what });
  if (d.action !== 'dispatch') return { status: d.status, dispatched: false, what: '' };
  const g = await rulesDryGuard({ gh, sha, now, workflow, files });
  if (!g.ok) return { status: `přeskočeno — ${g.reason}`, dispatched: false, what: '' };
  try {
    await dispatch(gh, workflow, { what, dry_run: 'true' });
    return { status: d.status, dispatched: true, what };
  } catch (err) {
    return { status: `⚠️ dispatch selhal: ${String(err.message).slice(0, 200)}`, dispatched: false, what: '' };
  }
}
