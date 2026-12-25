// scripts/release/sbom.mjs — T88o (#1062): the list of components of a release (SBOM, CycloneDX 1.5 JSON), attached to the GitHub Release as a file.
//   node scripts/release/sbom.mjs --tag vX.Y.Z --file <sbom> --dir <snapshot>     offline, before the push: the file belongs to this snapshot
//   node scripts/release/sbom.mjs --tag vX.Y.Z --file <sbom> [--repo owner/name]  online, after the release: the same file (sha256) is attached to it
// publish-public.mjs writes the file (buildSbom) and prints both checks. It only READS. exit 0 = fine, 1 = a problem, 2 = bad input.
// Sources = the locked versions in the snapshot: every package-lock.json, every requirements*.txt and every `uses:` of a foreign action. A library without a lock is not listed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isDirectRun } from './direct-run.mjs';
import { tagsOf } from './plan.mjs';
import { PUBLIC_REPO } from './repos.mjs';

export const SBOM_SPEC = '1.5';
export const sbomName = (tag) => `teamwain-${tag}.cdx.json`;
/** Folders whose YAML may start an action. */
const ACTION_DIRS = ['.github/workflows', 'actions', 'templates'];
const SKIP_DIRS = new Set(['node_modules', '.git', '__tests__']);
/** How much a component is needed; the same library in two folders keeps the stronger one. */
const SCOPES = ['excluded', 'optional', 'required'];
/** Python libraries of the app templates run in the app of the customer; the other lists are tools of the checks. */
const APP_TEMPLATES = 'templates/starter-app/';
const MAX_LISTED = 10;

function filesOf(dir, wanted, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) filesOf(p, wanted, base, out); } else if (wanted(e.name)) out.push(relative(base, p).split('\\').join('/'));
  }
  return out.sort();
}

const licensesOf = (license) => (typeof license !== 'string' || !license ? undefined : [/^(SEE |UNLICENSED)/i.test(license) ? { license: { name: license } } : { expression: license }]);
const hashOf = (integrity) => { const m = /^sha512-([A-Za-z0-9+/=]+)$/.exec(integrity ?? ''); return m ? [{ alg: 'SHA-512', content: Buffer.from(m[1], 'base64').toString('hex') }] : undefined; };

/** Libraries of one npm lockfile (v2 / v3). A lockfile of another shape throws: a list that silently misses a folder is worse than none. */
export function npmComponents(text, file) {
  const { packages } = JSON.parse(text);
  if (!packages) throw new Error(`${file}: no "packages" (lockfile v1?)`);
  return Object.entries(packages).filter(([path, p]) => path.includes('node_modules/') && !p.link).map(([path, p]) => {
    const name = p.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (!p.version) throw new Error(`${file}: ${path} has no version`);
    return { name, version: p.version, purl: `pkg:npm/${name.replace(/^@/, '%40')}@${p.version}`, scope: p.dev ? 'excluded' : p.optional || p.devOptional ? 'optional' : 'required', licenses: licensesOf(p.license), hashes: hashOf(p.integrity) };
  });
}

/** Python libraries pinned by `name==version`. Only comments and hash options are skipped; any other line (no exact version, `-r`, `-e`, a link to a repo or a folder) throws. */
export function pipComponents(text, file) {
  const scope = file.startsWith(APP_TEMPLATES) ? 'required' : 'excluded';
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !/^(#|--hash[=\s]|--require-hashes\b)/.test(l)).map((l) => {
    const m = /^([A-Za-z0-9._-]+)(?:\[[^\]]*\])?==([^\s;\\]+)/.exec(l);
    if (!m) throw new Error(`${file}: "${l.slice(0, 60)}" is not pinned to one version`);
    const name = m[1].toLowerCase().replace(/[._]+/g, '-');
    return { name, version: m[2], purl: `pkg:pypi/${name}@${m[2]}`, scope };
  });
}

/** Actions of other owners; Teamwain itself and local paths are part of the release, not a component of it. */
export function actionComponents(text) {
  return text.split('\n').map((l) => /^\s*(?:-\s+)?uses:\s*['"]?([^\s'"/.]+)\/([^\s'"/@]+)[^\s'"@]*@([^\s'"#]+)/.exec(l)).filter((m) => m && m[2].toLowerCase() !== 'teamwain')
    .map(([, owner, repo, ref]) => ({ name: `${owner}/${repo}`, version: ref, purl: `pkg:github/${owner.toLowerCase()}/${repo.toLowerCase()}@${ref}`, scope: 'required' }));
}

/** The document for the snapshot in `dir`; `date` = date of the source commit, so the same commit gives the same file. */
export function buildSbom(dir, { tag, date }) {
  const found = new Map();
  const add = (file, list) => {
    for (const c of list) {
      const old = found.get(c.purl) ?? { ...c, files: new Set() };
      if (SCOPES.indexOf(c.scope) > SCOPES.indexOf(old.scope)) old.scope = c.scope;
      old.files.add(file);
      found.set(c.purl, old);
    }
  };
  const read = (f) => readFileSync(join(dir, f), 'utf8');
  for (const f of filesOf(dir, (n) => n === 'package-lock.json')) add(f, npmComponents(read(f), f));
  for (const f of filesOf(dir, (n) => /^requirements.*\.txt$/.test(n))) add(f, pipComponents(read(f), f));
  for (const d of ACTION_DIRS) for (const f of filesOf(join(dir, d), (n) => /\.ya?ml$/.test(n), dir)) add(f, actionComponents(read(f)));
  const components = [...found.values()].sort((a, b) => (a.purl < b.purl ? -1 : 1)).map(({ files, name, version, purl, scope, licenses, hashes }) => ({
    type: 'library', 'bom-ref': purl, name, version, scope, ...(hashes && { hashes }), ...(licenses && { licenses }), purl,
    properties: [...files].sort().map((value) => ({ name: 'teamwain:locked-in', value })),
  }));
  const version = tag.replace(/^v/, '');
  return {
    bomFormat: 'CycloneDX', specVersion: SBOM_SPEC, version: 1,
    metadata: { timestamp: new Date(date).toISOString(), component: { type: 'application', 'bom-ref': `pkg:github/${PUBLIC_REPO}@${tag}`, name: 'teamwain', version, purl: `pkg:github/${PUBLIC_REPO}@${tag}` } },
    components,
  };
}

/** Does `text` (the file) describe the snapshot in `dir`? @returns {string[]} problems (empty = yes) */
export function sbomProblems(text, { dir, tag }) {
  let doc;
  try { doc = JSON.parse(text); } catch { return ['the SBOM is not JSON']; }
  if (doc?.bomFormat !== 'CycloneDX' || !Array.isArray(doc.components)) return ['the SBOM is not a CycloneDX document'];
  if (doc.components.length === 0) return ['the SBOM lists no component'];
  const problems = [];
  if (`v${doc.metadata?.component?.version}` !== tag) problems.push(`the SBOM is of version ${doc.metadata?.component?.version ?? '(none)'}, the release is ${tag}`);
  let want;
  try { want = buildSbom(dir, { tag, date: 0 }).components; } catch (e) { return [...problems, `the components of the snapshot cannot be read: ${e.message}`]; }
  const text1 = (c) => JSON.stringify(c);
  const have = new Set(doc.components.map(text1));
  const wanted = new Set(want.map(text1));
  const diff = [...want.filter((c) => !have.has(text1(c))), ...doc.components.filter((c) => !wanted.has(text1(c)))].map((c) => c?.purl);
  const names = [...new Set(diff)];
  if (names.length) problems.push(`the SBOM differs from the snapshot in ${names.length} components: ${names.slice(0, MAX_LISTED).join(', ')}`);
  return problems;
}

/** `gh api` GET (injectable for tests: no network there). */
const ghGet = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }));

/** Is exactly this file attached to the published release? Anything unreadable is a problem (fails closed). @returns {string[]} problems */
export function releaseSbomProblems({ repo, tag, name, bytes, api = ghGet }) {
  let release;
  try { release = api(`repos/${repo}/releases/tags/${tag}`); } catch (e) { return [`the release ${tag} cannot be read in ${repo} (${String(e.message).split('\n')[0].slice(0, 100)})`]; }
  const asset = (release?.assets ?? []).find((a) => a.name === name);
  if (!asset || asset.state !== 'uploaded') return [`the release ${tag} has no file ${name}`];
  const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  return asset.digest === digest ? [] : [`${name} of the release ${tag} is another file (${asset.digest ?? 'no digest'}, expected ${digest})`];
}

export function main(argv = process.argv.slice(2), log = console.log, err = console.error, opts = {}) {
  let v;
  try { ({ values: v } = parseArgs({ args: argv, options: { tag: { type: 'string' }, file: { type: 'string' }, dir: { type: 'string' }, repo: { type: 'string', default: PUBLIC_REPO } } })); } catch (e) { err(`✗ ${e.message}`); return 2; }
  if (!String(v.tag).startsWith('v') || !tagsOf(String(v.tag).slice(1))) { err('✗ --tag vX.Y.Z is required'); return 2; }
  if (!v.file) { err('✗ --file <sbom> is required'); return 2; }
  if (v.dir && !existsSync(v.dir)) { err(`✗ --dir ${v.dir} does not exist`); return 2; }
  if (!existsSync(v.file)) { err(`✗ the release has no SBOM: ${v.file} does not exist (publish-public.mjs writes it)`); return 1; }
  const bytes = readFileSync(v.file);
  const problems = v.dir ? sbomProblems(bytes.toString('utf8'), { dir: resolve(v.dir), tag: v.tag }) : releaseSbomProblems({ repo: v.repo, tag: v.tag, name: basename(v.file), bytes, api: opts.api });
  if (problems.length) { for (const p of problems) err(`✗ ${p}`); return 1; }
  log(`✓ SBOM ${basename(v.file)} ${v.dir ? 'matches the snapshot' : `is attached to ${v.repo} ${v.tag}`}`);
  return 0;
}

if (isDirectRun(import.meta.url)) process.exitCode = main();
