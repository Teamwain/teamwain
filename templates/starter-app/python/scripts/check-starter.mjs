// Checks the Python starter without installing anything: `node scripts/check-starter.mjs [dir] [--template]` (exit 1 = problems).
// Default = a finished project (the project name is already filled in). `--template` = the raw teamwain template, where the placeholder must still be there.
// Self-contained (no dependency, no TOML / pip library), so it runs in the generated project as well as in the teamwain tests. Pure functions return problem lists; only `checkDir` reads files.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const LIMITS = Object.freeze({ readmeLangs: ['en', 'cs', 'de'], pythonRange: '>=3.12,<3.13', requiredTools: ['pytest', 'ruff', 'streamlit'], runtimeDeps: 0, themePath: '.streamlit/config.toml', themeKeys: Object.freeze({ primaryColor: '__COLOR_PRIMARY__', backgroundColor: '__COLOR_SURFACE__', secondaryBackgroundColor: '__COLOR_ACCENT_SURFACE__', textColor: '__COLOR_TEXT__' }) });
const problem = (code, message) => ({ code, message });
const walk = (dir, skip) => (existsSync(dir) ? readdirSync(dir).sort().flatMap((n) => (skip.includes(n) ? [] : statSync(join(dir, n)).isDirectory() ? walk(join(dir, n), skip) : [join(dir, n)])) : []);
/** A version without a range operator: `1.2.3` (no `>=`, `~=`, `*`, URL), so two installs give the same tools. */
export const isPinned = (v) => typeof v === 'string' && /^\d+(?:\.\d+)+$/.test(v);
/** A valid project name: letters, digits, `.`, `_`, `-`, starts and ends with a letter or digit (PEP 508). */
export const isProjectName = (v) => typeof v === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(v);

/** `[project]` of pyproject.toml as `{ name, requiresPython, dependencies: string[] | null }` (only the keys this check needs; comments skipped). */
export function parsePyproject(text) {
  const out = { name: undefined, requiresPython: undefined, dependencies: null };
  let section = '';
  const flat = String(text).split('\n').map((l) => l.replace(/^\s*#.*$/, '').replace(/\s+#.*$/, ''));
  for (let i = 0; i < flat.length; i++) {
    const line = flat[i].trim();
    const head = line.match(/^\[([^\]]+)\]$/);
    if (head) { section = head[1]; continue; }
    if (section !== 'project') continue;
    const kv = line.match(/^([A-Za-z-]+)\s*=\s*(.*)$/);
    if (!kv) continue;
    const [, key, rest] = kv;
    if (key === 'name') out.name = rest.replace(/^["']|["']$/g, '');
    else if (key === 'requires-python') out.requiresPython = rest.replace(/^["']|["']$/g, '');
    else if (key === 'dependencies') {
      let body = rest;
      while (!body.includes(']') && i + 1 < flat.length) body += ` ${flat[++i].trim()}`;
      out.dependencies = [...body.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
    }
  }
  return out;
}

/** pyproject.toml: a named project (the placeholder only in the template), Python 3.12 only, no runtime dependency (the starter uses the standard library; a tool with dependencies pins them in requirements.txt). */
export function pyprojectProblems(py, { template = false } = {}) {
  const out = [];
  if (template ? py.name !== '__APP_PACKAGE__' : !isProjectName(py.name) || py.name.startsWith('__')) out.push(problem('pyproject-name', template ? 'name must still be the placeholder __APP_PACKAGE__' : 'name must be a valid project name (letters, digits, . _ -)'));
  if (py.requiresPython !== LIMITS.pythonRange) out.push(problem('pyproject-python', `requires-python must be "${LIMITS.pythonRange}" (the build job runs Python 3.12)`));
  if (py.dependencies === null) out.push(problem('pyproject-dependencies', 'dependencies must be listed (an empty list is fine)'));
  else if (py.dependencies.length > LIMITS.runtimeDeps) out.push(problem('pyproject-dependencies', `dependencies lists ${py.dependencies.join(', ')}: a runtime dependency also needs an exact version with hashes in requirements.txt (change LIMITS.runtimeDeps knowingly)`));
  return out;
}

/** Packages of requirements.txt (`pip compile --generate-hashes`): `{ name: { version, hashes: n } }` plus the lines that are not a package, a hash, a comment or a continuation. */
export function parseRequirements(text) {
  const packages = {};
  const other = [];
  let current = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const hash = line.match(/^--hash=sha256:([0-9a-f]{64})\s*\\?$/);
    if (hash && current) { current.hashes += 1; continue; }
    const pkg = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s;\\]+)\s*(?:;[^\\]*)?\\?$/);
    if (pkg) { current = packages[pkg[1].toLowerCase()] = { version: pkg[2], hashes: 0 }; continue; }
    other.push(line);
  }
  return { packages, other };
}

/** requirements.txt: only `name==exact` with at least one sha256 hash, from the default index (no `-e`, no URL, no git, no other index, no `-r` include). */
export function requirementsProblems(text) {
  if (typeof text !== 'string' || text.trim() === '') return [problem('requirements-missing', 'requirements.txt is missing: compile it once on your computer (see the README) and commit it')];
  const out = [];
  const { packages, other } = parseRequirements(text);
  for (const line of other) out.push(problem('requirements-source', `requirements.txt: "${line.slice(0, 60)}" is not an exact pinned package with hashes (no URL, git, editable, other index or range)`));
  for (const [name, p] of Object.entries(packages)) {
    if (!isPinned(p.version)) out.push(problem('requirements-unpinned', `${name}==${p.version} is not an exact version`));
    if (p.hashes === 0) out.push(problem('requirements-integrity', `${name} has no sha256 hash`));
  }
  for (const t of LIMITS.requiredTools) if (packages[t] === undefined) out.push(problem('requirements-tool', `${t} is missing in requirements.txt`));
  return out;
}

/** requirements.in names the tools directly; each must be exact and the same version as the lock file says. */
export function inputProblems(inText, lockText) {
  const out = [];
  const lock = parseRequirements(lockText).packages;
  for (const line of String(inText ?? '').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'))) {
    const m = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)==(\S+)$/);
    if (!m) { out.push(problem('input-unpinned', `requirements.in: "${line}" must be name==exact version`)); continue; }
    if (lock[m[1].toLowerCase()]?.version !== m[2]) out.push(problem('lock-stale', `requirements.txt has ${m[1]} ${lock[m[1].toLowerCase()]?.version ?? '(none)'}, requirements.in pins ${m[2]}; compile it again`));
  }
  return out;
}

/** src/app/core is the logic layer: no input or output, no network, no process, no import from the command line part. `files` = `[{ path, text }]`. */
const BANNED = [
  [/^\s*(?:import|from)\s+(?:os|sys|io|pathlib|socket|ssl|http|urllib|ftplib|smtplib|subprocess|shutil|tempfile|requests|httpx|aiohttp|sqlite3|argparse|logging|streamlit)\b/m, 'I/O, network, process or UI library'],
  [/^\s*(?:import|from)\s+app\.main\b|^\s*from\s+app\s+import\s+main\b|^\s*from\s+\.\.main\b/m, 'import from the command line part'],
  [/(?<![\w.])(?:open|print|input|exec|eval|__import__)\s*\(/, 'open / print / input / exec / eval call'],
];
export function coreProblems(files) {
  const out = [];
  for (const f of files) {
    const code = f.text.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, '').replace(/#.*$/gm, '');
    for (const [re, what] of BANNED) if (re.test(code)) out.push(problem('core-purity', `${f.path}: ${what} in src/app/core (logic must stay free of input and output)`));
  }
  return out;
}

/**
 * T17d: the dashboard takes its colours from the design tokens (written into .streamlit/config.toml by the bootstrap), never from the code: no hex colour in a .py file.
 * The theme file carries the four placeholders in the raw template and four hex colours in a finished project. `files` = `[{ path, text }]`.
 */
const HEX_COLOR = /["']#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})["']/; // a colour in a string (a `#` in a comment is not one)
export function dashboardProblems(files, { template = false } = {}) {
  const out = [];
  if (!files.some((f) => f.path === 'src/app/dashboard.py')) out.push(problem('dashboard-missing', 'src/app/dashboard.py is missing'));
  for (const f of files) if (/\.py$/.test(f.path) && HEX_COLOR.test(f.text)) out.push(problem('dashboard-colour', `${f.path}: a hex colour in code (colours come from design/tokens.json through ${LIMITS.themePath})`));
  const theme = files.find((f) => f.path === LIMITS.themePath);
  if (!theme) return [...out, problem('theme-missing', `${LIMITS.themePath} is missing (the colours of the dashboard)`)];
  for (const [key, placeholder] of Object.entries(LIMITS.themeKeys)) {
    const m = theme.text.match(new RegExp(`^${key}\\s*=\\s*"([^"\\n]*)"\\s*$`, 'm'));
    if (!m) out.push(problem('theme-key', `${LIMITS.themePath}: ${key} is missing`));
    else if (template ? m[1] !== placeholder : !/^#[0-9a-f]{6}$/.test(m[1])) out.push(problem('theme-colour', `${LIMITS.themePath}: ${key} must be ${template ? `the placeholder ${placeholder}` : 'a #rrggbb colour from design/tokens.json'}`));
  }
  return out;
}

/** No token, password or key written into a file of the project (the name of a variable is fine, a value is not). */
const SECRET = /(?:ACCESS_TOKEN|API_KEY|SECRET|PASSWORD|PRIVATE_KEY|BOT_TOKEN)['"]?\s*[:=]\s*['"]?[A-Za-z0-9_\-./+=]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
export const secretProblems = (files) => files.filter((f) => SECRET.test(f.text)).map((f) => problem('secret', `${f.path} contains what looks like a secret value`));

/** README in en + cs + de, each with the test and lint commands. Only the raw template must still carry the title placeholder. */
export function readmeProblems(readmes, { template = false } = {}) {
  const out = [];
  for (const l of LIMITS.readmeLangs) {
    const t = readmes[l];
    if (typeof t !== 'string') { out.push(problem('readme-missing', `README.${l}.md is missing`)); continue; }
    const wanted = [[/pytest/, 'pytest'], [/ruff check/, 'ruff check'], [/--require-hashes/, '--require-hashes'], [/streamlit run/, 'streamlit run']];
    if (template) wanted.unshift([/__APP_NAME__/, 'the title placeholder __APP_NAME__']);
    for (const [re, what] of wanted) if (!re.test(t)) out.push(problem('readme-content', `README.${l}.md lacks ${what}`));
  }
  return out;
}

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };

/** Runs every check on a starter directory: a finished project by default, the raw template with `{ template: true }`. */
export function checkDir(root, { template = false } = {}) {
  const out = [];
  const pyText = read(join(root, 'pyproject.toml'));
  if (pyText === null) out.push(problem('pyproject-read', 'pyproject.toml is missing'));
  else out.push(...pyprojectProblems(parsePyproject(pyText), { template }));
  const lockText = read(join(root, 'requirements.txt'));
  out.push(...requirementsProblems(lockText), ...(lockText === null ? [] : inputProblems(read(join(root, 'requirements.in')), lockText)));
  const files = walk(root, ['.venv', 'venv', '__pycache__', '.git', '.pytest_cache', '.ruff_cache', 'node_modules']).filter((p) => /\.(py|toml|txt|in|mjs|md)$/.test(p)).map((p) => ({ path: relative(root, p).split('\\').join('/'), text: readFileSync(p, 'utf8') }));
  const core = files.filter((f) => /^src\/app\/core\/.+\.py$/.test(f.path));
  if (!core.some((f) => !f.path.endsWith('__init__.py'))) out.push(problem('core-missing', 'src/app/core has no module'));
  if (!files.some((f) => /^tests\/test_.+\.py$/.test(f.path))) out.push(problem('tests-missing', 'tests/ has no test_*.py file'));
  out.push(...dashboardProblems(files, { template }), ...coreProblems(core), ...secretProblems(files.filter((f) => f.path !== 'scripts/check-starter.mjs')));
  out.push(...readmeProblems(Object.fromEntries(LIMITS.readmeLangs.map((l) => [l, files.find((f) => f.path === `README.${l}.md`)?.text])), { template }));
  return out;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const args = process.argv.slice(2);
  const problems = checkDir(args.find((a) => !a.startsWith('--')) ?? '.', { template: args.includes('--template') });
  for (const p of problems) console.error(`${p.code}: ${p.message}`);
  console.log(problems.length ? `check-starter: ${problems.length} problem(s)` : 'check-starter: ok');
  process.exit(problems.length ? 1 : 0);
}
