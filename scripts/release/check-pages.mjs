// scripts/release/check-pages.mjs — T42 (#511): the LAST step of a release. The install wizard (GitHub Pages of the public repo) must answer 200 and serve the released version.
//   node scripts/release/check-pages.mjs --tag vX.Y.Z [--url <wizard url>] [--tries 10] [--wait 30]
// A release is not done until this is green (publish-public.mjs prints it as the last command). It only READS (two GETs, no token).
// Why (#511): the snapshot is a force push of a commit without common history, so a `paths` filter of pages.yml never fired (v0.3.0: wizard 404). The deploy runs on the release / tag now and this checks it.
import { parseArgs } from 'node:util';
import { isDirectRun } from './direct-run.mjs';
import { PUBLIC_REPO, WIZARD_URL } from './repos.mjs';

/** The file pages.yml writes next to the page (`{ "version": "X.Y.Z" }` from package.json); one source of the name. */
export const VERSION_FILE = 'version.json';
/** The workflow of the public repo that deploys the wizard (the fallback command when the check fails). */
export const PAGES_WORKFLOW = 'pages.yml';

/** One look at the wizard. `get(url)` resolves `{ status, text }` (injectable: no network in tests). @returns {Promise<string[]>} problems (empty = green) */
export async function pagesProblems({ url, version, get }) {
  const page = await get(url).catch((e) => ({ status: 0, text: String(e?.message ?? e) }));
  if (page.status !== 200) return [`${url} answered ${page.status || 'nothing'} (expected 200)`];
  const stampUrl = new URL(VERSION_FILE, url).href;
  const stamp = await get(stampUrl).catch(() => ({ status: 0, text: '' }));
  if (stamp.status !== 200) return [`${stampUrl} answered ${stamp.status || 'nothing'} (expected 200; pages.yml writes it)`];
  let served;
  try { served = JSON.parse(stamp.text).version; } catch { return [`${stampUrl} is not JSON`]; }
  return served === version ? [] : [`the wizard serves version ${served ?? '(none)'}, the release is ${version} (the deploy of the release did not run or is not finished)`];
}

/** Retries `tries` times `waitMs` apart (a Pages deploy takes a minute or two after the push). */
export async function waitForPages({ url, version, get, tries = 10, waitMs = 30000, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), log = () => {} }) {
  let problems = [];
  for (let i = 1; i <= tries; i++) {
    problems = await pagesProblems({ url, version, get });
    if (!problems.length) return [];
    log(`⏳ ${i}/${tries}: ${problems[0]}`);
    if (i < tries) await sleep(waitMs);
  }
  return problems;
}

const httpGet = async (url) => { const r = await fetch(url, { redirect: 'follow', headers: { 'cache-control': 'no-cache' } }); return { status: r.status, text: await r.text() }; };

export async function main(argv = process.argv.slice(2), log = console.log, err = console.error, opts = {}) {
  const { values: v } = parseArgs({ args: argv, options: { tag: { type: 'string' }, url: { type: 'string', default: WIZARD_URL }, repo: { type: 'string', default: PUBLIC_REPO }, tries: { type: 'string', default: '10' }, wait: { type: 'string', default: '30' } } });
  const version = /^v(\d+\.\d+\.\d+)$/.exec(v.tag ?? '')?.[1];
  if (!version) { err('✗ --tag vX.Y.Z is required'); return 1; }
  const problems = await waitForPages({ url: v.url, version, get: opts.get ?? httpGet, tries: Math.max(1, Number(v.tries) || 1), waitMs: Math.max(0, Number(v.wait) || 0) * 1000, sleep: opts.sleep, log });
  if (problems.length) {
    for (const p of problems) err(`✗ ${p}`);
    err(`✗ the release ${v.tag} is NOT done: the wizard does not serve it. Deploy it and run this check again:`);
    err(`  gh workflow run ${PAGES_WORKFLOW} --repo ${v.repo} --ref main`);
    return 1;
  }
  log(`✓ the wizard ${v.url} answers 200 and serves ${version}: the release ${v.tag} is done`);
  return 0;
}

if (isDirectRun(import.meta.url)) process.exitCode = await main();
