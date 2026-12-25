// Ported from <upstream> scripts/release/newfn-run.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// DEPLOY-AUTO-3 upstream (#958) + #1084: první nasazení schváleného seznamu nových funkcí JEDNÍM během workflow nových funkcí. Logika a důvody: core/train/newfn-run.mjs.
// Volá ho tap workflow po klepnutí; ručně jen se seznamem a otiskem ze žádosti.
//   newfn-run --functions a,b,c --list-hash <16 hex> --request-sha <40 hex> [--deadline-min 320] [--plan]
//   --functions   seznam ze žádosti; každé jméno musí být podle evidence v checkoutu pořád nová funkce (adaptér `newFunctions`), jinak se nespustí NIC (schválení platí jen na celý seznam, #1084).
//                 Bez parametru = všichni kandidáti (jen s --plan).
//   --list-hash, --request-sha   otisk a SHA schválené žádosti (výstup jobu tap) — workflow nových funkcí je ověří proti gitu.
//   Výstup kroku `ok=true|false` (GITHUB_OUTPUT): false = tap workflow › settle zapíše `error` na žádost (bod 6).
//   --plan        jen vypíše, co by spustil (bez GitHubu, bez oznámení) — simulace pro review.
//   --deadline-min  po kolika minutách od startu už další funkci nespouštět (hostovaný job má strop 6 h).
// Exit 0 i při zastavení (výsledek jde do zprávy a souhrnu běhu); exit 1 jen při chybných parametrech nebo pádu skriptu.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs, outputsTo, summaryTo, runUrlOf, clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext, makeRefReader } from './context.mjs';
import { loadDeploy, adapterCtx } from './window-common.mjs';
import { groupWorkflows } from '#core/train/dispatch-deploy.mjs';
import { parseNames, runBatch, runMessage, batchOk } from '#core/train/newfn-run.mjs';

/** Seznam k nasazení: zadaná jména ∩ kandidáti z evidence (pořadí zadané). Jméno mimo kandidáty se NEspustí a jde do `skipped`. */
export function selectNames(requested, candidates) {
  const set = new Set(candidates);
  if (requested == null) return { names: [...candidates], skipped: [] };
  return {
    names: requested.filter((n) => set.has(n)),
    skipped: requested.filter((n) => !set.has(n)).map((name) => ({ name, reason: 'podle evidence na výchozí větvi není nová funkce pro workflow nových funkcí' })),
  };
}

/** Výsledek po pádu skriptu z průběžného stavu: hotové zůstávají, zbytek seznamu = nenasazeno. */
export function crashResult(res, names, err) {
  const done = res.done ?? [];
  return { done, skipped: res.skipped ?? [], unfinished: [], current: null, notStarted: [],
    stopped: { names: names.filter((n) => !done.includes(n)), reason: `skript spadl (${String(err?.message ?? err).slice(0, 100)})`, url: '' } };
}

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  const ctx = await loadTrainContext({ gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef });
  const deploy = await loadDeploy(ctx, deps);
  if (typeof deploy.newFunctions !== 'function') { console.error('❌ deploy adaptér neumí nové funkce (newFunctions)'); return 1; }
  const actx = adapterCtx(ctx, env, deps);
  const cand = await deploy.newFunctions({ ctx: actx, read: async (p) => readFileSync(resolve(actx.root, p), 'utf8') });
  let requested = null;
  const fnArg = opt('--functions');
  if (flag('--functions') && fnArg === null) { console.error('❌ --functions vyžaduje hodnotu'); return 1; }
  if (fnArg !== null) {
    const p = parseNames(fnArg);
    if (p.error) { console.error(`❌ ${p.error}`); return 1; }
    requested = p.names;
  }
  const sel = selectNames(requested, cand.candidates);
  console.log(`Kandidáti z evidence: ${cand.candidates.join(', ') || '(žádní)'}`);
  console.log(`K nasazení jedním během: ${sel.names.join(', ') || '(nic)'}`);
  for (const s of sel.skipped) console.log(`⏭️  ${s.name}: ${s.reason}`);
  if (flag('--plan')) return 0;

  const minutes = Number(opt('--deadline-min', '320'));
  if (!Number.isFinite(minutes) || minutes <= 0) { console.error('❌ --deadline-min musí být kladné číslo'); return 1; }
  const gh = clientOf(deps, env);
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  const runUrl = runUrlOf(env);
  const approval = { h: opt('--list-hash', ''), sha: opt('--request-sha', '') };
  const workflow = ctx.names.newFnWorkflow;
  const refRead = makeRefReader(gh, ctx.defaultBranch);
  const project = {
    branch: ctx.defaultBranch, workflow, workflows: [...new Set([...groupWorkflows(ctx.cfg), workflow])],
    readMigrated: async () => new Set((await deploy.newFunctions({ ctx: actx, read: deps.readRef ?? refRead })).migrated),
    recordsPrefix: await deploy.recordsBranchPrefix(actx),
  };
  // Recenze #986 upstream (bod 4): runBatch zapisuje průběžný stav do `res` → po pádu je vidět, co už prošlo.
  const res = {};
  if (sel.skipped.length) {
    // POUCENI(#1084 upstream): podmnožinu schváleného seznamu nenasazovat — otisk by ve workflow stejně nesedl; nová žádost.
    Object.assign(res, { done: [], skipped: [], unfinished: [], notStarted: [], current: null,
      stopped: { names: requested, reason: `seznam se od schválení změnil (${sel.skipped.map((s) => s.name).join(', ')} už není nová funkce)`, url: '' } });
  } else {
    try {
      await runBatch(gh, sel.names, approval, { ...project, ...(deps.batchOpts ?? {}), result: res, deadline: (deps.now ?? Date.now)() + minutes * 60_000, log: (m) => console.log(m) });
    } catch (err) {
      Object.assign(res, crashResult(res, sel.names, err));
    }
  }
  const summary = [`done: ${res.done.join(', ') || '-'}`, `skipped: ${res.skipped.map((s) => `${s.name} (${s.reason})`).join('; ') || '-'}`,
    `stopped: ${res.stopped ? `${res.stopped.names.join(', ')} — ${res.stopped.reason}` : '-'}`, `unfinished: ${(res.unfinished ?? []).join(', ') || '-'}`].join('\n');
  console.log(summary);
  summaryTo(env)(`### Postupné nasazení nových funkcí\n${'```'}\n${summary}\n${'```'}`);
  const text = runMessage(res, { runUrl });
  if (text) await notify(text, { level: batchOk(res) ? 'info' : 'warn' });
  outputsTo(env)({ ok: String(batchOk(res)) });
  return 0;
}
