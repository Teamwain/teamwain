// core/office/files.mjs - T146 (#1325): `teamwain office files` writes the base of an app for the colleagues (the starter `web-internal`) into a project. A command and not the memory of an AI: the lock has to be ours to the last byte.
// Nothing that is there is ever written over. A lock file with other content = nothing is written at all; anything else is left and named. Then the same guard that stands before every deploy looks at the result.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readText, realRoot, stateOf, writeSafe } from '#core/init/fs-safe.mjs';
import { minimalLockfile, minimalPackageJson, packageNameOf } from '#core/init/node-project.mjs';
import { guardApp, readCard, readToml } from '#core/security/internal-guard.mjs';
import { detectStack, listFiles } from '#core/template/adopt.mjs';
import { ADDRESS_FILE, STARTER_INTERNAL_DIR, starterInternalFiles, starterWebFiles } from '#core/template/starter-web.mjs';
import { mayConvert, saysKind } from './convert.mjs';
import { FILE } from './record.mjs';

const OWN = 'src/app.mjs', MANIFEST = 'public/manifest.webmanifest';
const isLock = (path) => path.startsWith('src/') && path !== OWN;

/** The name people see: what was asked for, else what the app calls itself, else the project. */
function nameOf(root, title, repo) {
  if (title) return title;
  try { const { name } = JSON.parse(readText(root, MANIFEST)); if (typeof name === 'string' && name.trim()) return name.trim(); } catch { /* no manifest, or not ours */ }
  return packageNameOf(repo);
}

/** Files in the root of a project that is not a web app, beside those `detectStack` knows. */
const OTHER_KIND = /^(?:pyproject\.toml|requirements\.txt|Pipfile|pubspec\.yaml|(?:build|settings)\.gradle(?:\.kts)?|Package\.swift|Gemfile|composer\.json|go\.mod|Cargo\.toml|pom\.xml|[^/]+\.(?:py|php|sln|csproj))$/i;
/** What says that this is another kind of app than the settings claim; '' = nothing. */
function otherKind(root) {
  const files = listFiles(root), found = files.filter((f) => OTHER_KIND.test(f)); if (found.length) return found.join(', ');
  const { profile, signals } = detectStack({ files, read: (path) => { try { return readText(root, path); } catch { return undefined; } } });
  return ['web-pwa', 'unsure'].includes(profile) ? '' : signals.join(', ');
}

/** A card where everything is right: one value of the file at a time is put into it and read by the reader of the real card. */
const GOOD = Object.freeze({ app: '.', out: '.', name: 'app', team: 'company.cloudflareaccess.com', aud: 'SET_ACCESS_AUD' }), UNFILLED = /^SET_[A-Z0-9_]+$/;
/** The guard compares the values with the card, here both come from the file. So their shape is checked too; what is not filled in yet may stay. */
function checkShapes(card) {
  for (const [key, field] of [['name', 'name'], ['team', 'TEAM_DOMAIN'], ['aud', 'ACCESS_AUD'], ['d1', 'database_id'], ['r2', 'bucket_name']]) for (const value of [card[key]].flat()) {
    if (UNFILLED.test(value)) continue;
    try { readCard(Object.entries({ ...GOOD, [key]: value }).map(([k, v]) => `--${k}=${v}`)); } catch { throw new Error(`${FILE}: ${field} = ${JSON.stringify(value)} cannot be right, the deploy would refuse it`); }
  }
}

/** Would the guard let this project out? What only the approved card in Cloudflare decides (name, number, databases) is taken from the file here; the guard compares it there again. @returns {string} the first reason why not, '' = it would */
export function whyNot(root) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-office-files-'));
  try {
    const { '': top, vars, d1_databases: d1 = [], r2_buckets: r2 = [] } = readToml(readText(root, FILE));
    const card = { app: root, out: join(dir, 'ready'), branch: 'main', name: top.name, team: vars?.TEAM_DOMAIN, aud: vars?.ACCESS_AUD, d1: [d1].flat().map((e) => e.database_id), r2: [r2].flat().map((e) => ('jurisdiction' in e ? `${e.jurisdiction}/` : '') + e.bucket_name) };
    guardApp(card, { SKIP_DEPENDENCY_INSTALL: '1', WORKERS_CI_BRANCH: 'main' });
    checkShapes(card);
    return '';
  } catch (e) { return String(e.message).split('\n')[0]; } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** CH43: the settings of a personal address, as the starter wrote them (only the name may differ), go away: the guard takes one settings file only. A file somebody changed stays and the guard names it. */
function dropAddress(root) {
  if (stateOf(root, ADDRESS_FILE) === 'missing') return false;
  const plain = (s) => s.replace(/\r\n/g, '\n').replace(/^\/\/ (?:The permanent address|Cloudflare then runs) .*\n/gm, '').replace(/"name": "[a-z0-9-]*"/, '"name": ""').replace(/"compatibility_date": "[\d-]*"/, '"compatibility_date": ""'); // our own notes and the date change between versions
  if (plain(readText(root, ADDRESS_FILE)) !== plain(starterWebFiles({}).get(ADDRESS_FILE).data)) return false;
  rmSync(join(root, ADDRESS_FILE)); return true;
}

/** @param {(word: string, values?: object) => void} log words of ./words.mjs @returns {number} 0 = the app may go out, 1 = something is still in the way and it was said what */
export function officeFiles({ dir, config, title = '', lang }, log) {
  if (!mayConvert(config)) { log(saysKind(config) ? 'filesCannot' : 'filesNoKind'); return 1; }
  const root = realRoot(dir), other = otherKind(root); if (other) { log('filesOtherKind', { what: other }); return 1; }
  const { repo } = config.project, wrote = [], kept = [], missing = [];
  const files = starterInternalFiles({ appName: nameOf(root, title, repo), lang });
  for (const [path, { data }] of files) {
    if (stateOf(root, path) === 'missing') missing.push(path); else if (!readFileSync(join(root, path)).equals(Buffer.from(data))) kept.push(path);
  }
  const lock = kept.filter(isLock);
  if (lock.length) { log('filesLock', { what: lock.join(', ') }); return 1; }
  for (const path of missing) { writeSafe(root, path, files.get(path).data); wrote.push(path); }
  if (dropAddress(root)) log('filesDropped', { what: ADDRESS_FILE });
  if (wrote.length) log('filesWrote', { what: wrote.join(', ') });
  if (kept.length) log('filesKept', { what: kept.join(', ') });
  const why = whyNot(root);
  if (!why) { log('filesReady'); return 0; }
  log('filesWhy', { why });
  if (why.startsWith('package.json')) log('filesPackage', { package: minimalPackageJson(repo), lock: minimalLockfile(repo) });
  log('filesRead', { file: join(STARTER_INTERNAL_DIR, `README.${['cs', 'de'].includes(lang) ? lang : 'en'}.md`) });
  return 1;
}
