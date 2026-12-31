// Ported from <upstream> scripts/release/rules-drift.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the step "rules and indexes: live vs the default branch" of the deploy job.
// Reads the LIVE Firestore rules, Storage rules and indexes (read only, REST), compares them with the files of the checkout and REPORTS the difference — it NEVER deploys.
//
//   main({ argv: ['--github-output', '--live-json', 'live.json', '--expect-zero', '--scope', 'rules|indexes|storage|all'], env, deps })  (the bin wrapper with the ADC reader = #11)
//      live.json = { "rules": "<text>", "storage": "<text>", "indexes": [ …REST… ], "fields": [ …REST… ] }
//   Output (--github-output): `drift` (sentences joined by " · ") and `drift_error` (true = the comparison ITSELF failed, not "no change").
//   --expect-zero (after a rules deploy, POUCENI #571): exit 1 when a difference remains OR the comparison failed (the match cannot be proven = fail closed). Without it exit 0 always; 2 = misuse.
// Port: project id, file names and the workflow label come from `adapterOptions.deploy-firebase` (no constants of one project); the live source is INJECTED (`deps.restGetJson`);
// without a reader the comparison reports "se nepovedlo" (a sentence, not a failure of the run). This lib file has no network, no process and no entry point (the adapter scan forbids them).
import { readFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { lineDiff, compareIndexes, driftLines, driftDetails, driftHasError, DEFAULT_RULES_LABEL } from './rules-drift.mjs';
import { resolveOptions, projectRootOf } from './options.mjs';
import { rulesFileMap } from './rules-autodry.mjs';

const RULES_API = 'https://firebaserules.googleapis.com/v1';
const short = (err) => String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 160);

/** All pages of a list (REST Firestore Admin API: nextPageToken). */
async function listAll(restGetJson, url, key) {
  const out = [];
  let token = '';
  for (let page = 0; page < 50; page++) {
    const sep = url.includes('?') ? '&' : '?';
    const data = await restGetJson(`${url}${token ? `${sep}pageToken=${encodeURIComponent(token)}` : ''}`);
    out.push(...(data[key] ?? []));
    token = data.nextPageToken ?? '';
    if (!token) break;
  }
  return out;
}

/** Live state from GCP through `restGetJson`; every part fails on its own (`rulesError`, `storageError`, `indexesError`). */
export async function liveFromGcp(restGetJson, projectId) {
  const storageRelease = `${RULES_API}/projects/${projectId}/releases/firebase.storage/${projectId}.firebasestorage.app`;
  const fsApi = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/collectionGroups/-`;
  const live = {};
  const ruleset = async (releaseUrl, what) => {
    const rel = await restGetJson(releaseUrl);
    const rs = await restGetJson(`${RULES_API}/${rel.rulesetName}`);
    const files = rs.source?.files ?? [];
    if (files.length !== 1) throw new Error(`živý ruleset${what} má ${files.length} souborů, čekám 1`);
    return files[0].content ?? '';
  };
  try { live.rules = await ruleset(`${RULES_API}/projects/${projectId}/releases/cloud.firestore`, ''); } catch (err) { live.rulesError = short(err); }
  try { live.storage = await ruleset(storageRelease, ' Storage'); } catch (err) { live.storageError = short(err); }
  try {
    live.indexes = await listAll(restGetJson, `${fsApi}/indexes`, 'indexes');
    const filter = encodeURIComponent('indexConfig.usesAncestorConfig=false OR ttlConfig:*');
    live.fields = await listAll(restGetJson, `${fsApi}/fields?filter=${filter}`, 'fields');
  } catch (err) { live.indexesError = short(err); }
  return live;
}

const optOf = (argv) => (name, d = null) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };

/** `main({ argv, env, deps })` → exit code. deps: { config, root, restGetJson, log } (tests inject; `config` = teamwain.config.json of the DEFAULT branch). */
export async function main({ argv, env = process.env, deps = {} }) {
  const opt = optOf(argv);
  const flag = (n) => argv.includes(n);
  const log = deps.log ?? console.log;
  const config = deps.config;
  const ctx = { root: deps.root, config };
  const opts = resolveOptions(ctx);
  const root = projectRootOf(ctx);
  let names;
  try { names = rulesFileMap(opts.rulesFiles); } catch (err) { console.error(short(err)); return 2; }
  const scope = opt('--scope', 'all');
  if (!['rules', 'indexes', 'storage', 'all'].includes(scope)) { console.error(`--scope: rules | indexes | storage | all (dostal jsem ${scope})`); return 2; }

  let live;
  if (opt('--live-json')) {
    try { live = JSON.parse(readFileSync(opt('--live-json'), 'utf8')); } catch (err) { console.error(`--live-json: ${short(err)}`); return 2; }
  } else {
    try {
      if (typeof deps.restGetJson !== 'function') throw new Error('živý stav nelze číst (chybí čtečka REST — použijte --live-json, nebo ji dodá obal #11)');
      live = await liveFromGcp(deps.restGetJson, opts.projectId);
    } catch (err) { live = { rulesError: short(err), storageError: short(err), indexesError: short(err) }; }
  }
  const readLocal = (name) => readFileSync(resolve(root, name), 'utf8');
  let rules; let indexes; let storage;
  try { rules = live.rulesError ? { error: live.rulesError } : lineDiff(readLocal(names.rules), live.rules); } catch (err) { rules = { error: short(err) }; }
  try { indexes = live.indexesError ? { error: live.indexesError } : compareIndexes(JSON.parse(readLocal(names.indexes)), live); } catch (err) { indexes = { error: short(err) }; }
  try { storage = live.storageError ? { error: live.storageError } : typeof live.storage === 'string' ? lineDiff(readLocal(names.storage), live.storage) : undefined; } catch (err) { storage = { error: short(err) }; }
  // review #675: `--scope storage` without live Storage rules is not a match but a comparison error.
  if (scope === 'storage' && storage === undefined) storage = { error: 'chybí živá pravidla Storage (klíč storage)' };
  if (scope !== 'all') {
    if (scope !== 'rules') rules = undefined;
    if (scope !== 'indexes') indexes = undefined;
    if (scope !== 'storage') storage = undefined;
  }
  const label = opts.rulesWorkflowLabel ?? DEFAULT_RULES_LABEL;
  const lines = driftLines({ rules, indexes, storage }, { workflowLabel: label });
  const head = lines.length ? lines : ['✅ Pravidla a indexy Firestore: master = živé.'];
  const text = [...head, ...driftDetails({ rules, indexes, storage })].join('\n');
  log(text);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### Pravidla, Storage a indexy: živé vs výchozí větev (jen hlášení, nic se nenasazuje)\n\`\`\`\n${text}\n\`\`\`\n`);
  // Output only on a difference / error (empty = a match → the window summary adds nothing). Sentences joined by " · " (one-line output).
  if (flag('--github-output') && env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `drift=${lines.join(' · ').replace(/[\r\n]+/g, ' ')}\ndrift_error=${String(driftHasError({ rules, indexes, storage }))}\n`);
  }
  // POUCENI(#571): after a rules deploy "rc 0" is not enough — the live state is read again and must equal the branch. A read error (403) = exit 1 too.
  if (flag('--expect-zero') && lines.length) { console.error('❌ --expect-zero: po nasazení zůstal rozdíl nebo se porovnání nepovedlo (viz výše).'); return 1; }
  return 0;
}
