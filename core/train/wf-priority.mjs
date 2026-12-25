// Ported from <upstream> scripts/release/lib/wf-priority.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Port generalisation: the ship-workflows file name is a parameter (`names.shipWorkflows` of the release-train data, default of the templates).
// scripts/release/lib/wf-priority.mjs — KAPITAN-WF-SCHVALENI-NEPROPADNE (#1265):
//   A. přednost schváleného PR s workflow: `approvedWorkflowWaiting(gh)` = čeká běh workflow „ship workflows“ (queued/pending/waiting).
//   B. schválení platí pro obsah PR, ne pro pozici masteru: `staleVerdict` rozhodne, zda se po pohybu masteru smí udělat nová brána
//      (`regate`) nad testovacím sloučením GitHubu (refs/pull/N/merge = [aktuální master, schválená hlava]), nebo schválení propadá.
// Čisté funkce + tenký adaptér nad vloženým klientem GitHubu (testy: __tests__/wf-approval-keep.test.mjs). Základní větev a její SHA jen z API.

import { DEFAULT_TRAIN_NAMES } from './names.mjs';

/** Default name only; the project's own comes from `trainNames(cfg).names.shipWorkflows`. */
export const SHIP_WORKFLOWS_FILE = DEFAULT_TRAIN_NAMES.shipWorkflows;
export const WAITING_STATES = ['queued', 'pending', 'waiting'];
export const MAX_REGATES = 2;
const COMPARE_CAP = 300;
const SHA_RE = /^[0-9a-f]{40}$/;
const WF_RE = /^\.github\/workflows\//;
const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (e) => String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 120);

/** Čeká v seznamu běhů některý ve stavu queued / pending / waiting? */
export const runsWaiting = (runs) => (runs ?? []).some((r) => WAITING_STATES.includes(r?.status));

/** Slot N (1 = první) se přeskočí, jen když N ≥ 2 a schválené PR s workflow čeká. */
export const skipSlot = ({ slot, waiting }) => Number(slot) >= 2 && waiting === true;

/** Adaptér: běhy release-ship-workflows.yml ve stavech čekání. Chyba API = false (kapitán jede jako dřív, nic se neslučuje navíc). */
export async function approvedWorkflowWaiting(gh, { file = SHIP_WORKFLOWS_FILE } = {}) {
  try {
    for (const s of WAITING_STATES) {
      const d = await gh.call('GET', `/actions/workflows/${encodeURIComponent(file)}/runs?status=${s}&per_page=20`);
      if (runsWaiting(d?.workflow_runs)) return { waiting: true, reason: `běh ${file} ve stavu ${s}` };
    }
    return { waiting: false, reason: 'žádné schválené PR s workflow nečeká' };
  } catch (err) { return { waiting: false, reason: `běhy nejde přečíst (${short(err)})` }; }
}

/** Testovací sloučení GitHubu musí být přesně [aktuální master, schválená hlava]; vrací jeho strom. */
export function checkTestMerge(commit, { master, head }) {
  const p = (commit?.parents ?? []).map((x) => x?.sha);
  if (p.length !== 2 || p[0] !== master || p[1] !== head) return { ok: false, reason: `testovací sloučení nemá rodiče [master ${String(master).slice(0, 8)}, hlava ${String(head).slice(0, 8)}]` };
  const tree = commit?.commit?.tree?.sha;
  return SHA_RE.test(tree ?? '') ? { ok: true, tree } : { ok: false, reason: 'testovací sloučení nemá strom' };
}

/**
 * Rozhodnutí po pohybu masteru (čistá funkce). `defer` = schválení propadá (failure + nová žádost v dalším okně) jako dřív.
 * POUCENI(#1265): pohyb masteru sám schválení neruší (klepnutí propadalo po 1,5 h ve frontě vlaku) — propadá jen při jiné hlavě,
 * konfliktu, změně TÝCHŽ souborů .github/workflows/ na masteru, nečitelném výpisu nebo po MAX_REGATES přebranách.
 */
export function staleDecision({ headSha, gatedSha, mergeable, mergeableState, prFiles, masterFiles, complete, regatesLeft }) {
  const defer = (reason) => ({ action: 'defer', how: 'workflows-stale', reason: `odloženo (workflow; ${reason})` });
  if (headSha !== gatedSha) return { action: 'block', reason: `hlavička PR se změnila po bráně (${String(gatedSha).slice(0, 8)} → ${String(headSha).slice(0, 8)})` };
  if (mergeable === false || mergeableState === 'dirty') return defer('master se pohnul a PR má s ním konflikt');
  if (mergeable !== true) return defer('GitHub nespočítal, zda jde PR sloučit s novým masterem');
  if (!complete) return defer('výpis změn masteru je oříznutý nebo nečitelný');
  const mine = new Set((prFiles ?? []).filter((f) => WF_RE.test(f)));
  const same = (masterFiles ?? []).filter((f) => mine.has(f));
  if (same.length) return defer(`master mezitím změnil tentýž workflow (${[...new Set(same)].slice(0, 3).join(', ')})`);
  if (!(Number(regatesLeft) > 0)) return defer(`master se pohnul znovu a přebrany jsou vyčerpané (max ${MAX_REGATES} na jedno klepnutí)`);
  return { action: 'regate', reason: 'master se pohnul → nová brána (schválení platí)' };
}

// POUCENI(#1651): druhé schválené PR s workflow startuje ve chvíli, kdy první sloučí; přepočet refs/pull/N/merge trvá > 15 s,
// proto čekáme až ~60 s (20 × 3 s). Výsledek dál jen regate / defer / block.
export const STALE_POLL_MS = 3000;
export const STALE_TRIES = 20;

/**
 * Adaptér: master SHA (API), mergeable, soubory PR a změny masteru od `since` (bez `since` = od rozvětvení hlavy), testovací sloučení.
 * @returns { action: 'regate', reason, master, testMerge, tree } | { action: 'defer'|'block', reason, how? }
 */
export async function staleVerdict(gh, { n, gatedSha, base, since = null, regatesLeft, sleepFn = sleepDefault, pollMs = STALE_POLL_MS, tries = STALE_TRIES }) {
  try {
    const now = (await gh.call('GET', `/git/ref/heads/${base}`))?.object?.sha;
    if (!SHA_RE.test(now ?? '')) return { action: 'defer', how: 'workflows-stale', reason: 'odloženo (workflow; master nejde přečíst)' };
    let pull = await gh.call('GET', `/pulls/${n}`);
    for (let i = 1; i < tries && (pull.mergeable == null || pull.head?.sha !== gatedSha); i += 1) { await sleepFn(pollMs); pull = await gh.call('GET', `/pulls/${n}`); }
    // POUCENI(#1265): přejmenovaný workflow v PR nese starou cestu jen v previous_filename — bez ní by kolize se změnou masteru unikla.
    const prFiles = (await gh.paginate(`/pulls/${n}/files`)).flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
    const cmp = await gh.call('GET', `/compare/${since ?? gatedSha}...${now}`);
    const files = Array.isArray(cmp?.files) ? cmp.files : null;
    const masterFiles = (files ?? []).flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
    const d = staleDecision({ headSha: pull.head?.sha, gatedSha, mergeable: pull.mergeable, mergeableState: pull.mergeable_state, prFiles, masterFiles, complete: !!files && files.length < COMPARE_CAP, regatesLeft });
    if (d.action !== 'regate') return d;
    let tm = { ok: false, reason: 'GitHub nevydal testovací sloučení' };
    for (let i = 0; i < tries; i += 1) {
      if (SHA_RE.test(pull.merge_commit_sha ?? '')) { tm = checkTestMerge(await gh.call('GET', `/commits/${pull.merge_commit_sha}`), { master: now, head: gatedSha }); if (tm.ok) break; }
      await sleepFn(pollMs);
      pull = await gh.call('GET', `/pulls/${n}`);
    }
    if (!tm.ok) return { action: 'defer', how: 'workflows-stale', reason: `odloženo (workflow; ${tm.reason})` };
    return { ...d, master: now, testMerge: pull.merge_commit_sha, tree: tm.tree };
  } catch (err) { return { action: 'defer', how: 'workflows-stale', reason: `odloženo (workflow; stav po pohybu masteru nejde přečíst: ${short(err)})` }; }
}

/** Oznámení: přebrana místo tichého propadnutí. */
export const regateNote = (n) => `🟡 #${Number(n)}: master se pohnul → nová brána (schválení platí)`;
