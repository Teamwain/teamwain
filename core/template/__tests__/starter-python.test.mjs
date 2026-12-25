// T17b (#382): the Python starter (profile python-data): the checks of scripts/check-starter.mjs (with mutations), the logic layer free of input and output,
// the lock file with hashes, README in three languages, and the real run of ruff + pytest when the tools exist on this machine (never the network: the tools are only used if already installed).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const DIR = join(ROOT, 'templates', 'starter-app', 'python');
const { LIMITS, checkDir, coreProblems, dashboardProblems, inputProblems, isPinned, parsePyproject, parseRequirements, pyprojectProblems, readmeProblems, requirementsProblems, secretProblems } = await import(pathToFileURL(join(DIR, 'scripts', 'check-starter.mjs')).href);
const read = (p) => readFileSync(join(DIR, p), 'utf8');
const codes = (l) => l.map((p) => p.code);
const py = () => parsePyproject(read('pyproject.toml'));
const LOCK = () => read('requirements.txt');

describe('the Python starter as shipped', () => {
  test('the raw template passes every check with `{ template: true }` (the placeholders are still there)', () => {
    assert.deepEqual(checkDir(DIR, { template: true }), []);
  });

  test('pyproject.toml: placeholder name, Python 3.12 only, no runtime dependency; requirements.txt: exact versions with hashes for pytest and ruff, in step with requirements.in', () => {
    const p = py();
    assert.deepEqual([p.name, p.requiresPython, p.dependencies], ['__APP_PACKAGE__', '>=3.12,<3.13', []]);
    const { packages, other } = parseRequirements(LOCK());
    assert.deepEqual(other, []);
    assert.ok(Object.keys(packages).length >= 5, 'the lock file lists the whole tree');
    for (const t of LIMITS.requiredTools) assert.ok(isPinned(packages[t].version) && packages[t].hashes > 0, t);
    assert.deepEqual(inputProblems(read('requirements.in'), LOCK()), []);
    assert.match(LOCK(), /--generate-hashes/, 'the header says how it was made');
  });

  test('the logic layer (src/app/core) has no input or output; the command line part and the tests exist; tests import the package, not a path', () => {
    const core = readdirSync(join(DIR, 'src', 'app', 'core')).filter((f) => f.endsWith('.py')).sort();
    assert.deepEqual(core, ['__init__.py', 'items.py', 'view.py']);
    assert.deepEqual(coreProblems(core.map((f) => ({ path: `src/app/core/${f}`, text: read(`src/app/core/${f}`) }))), []);
    assert.deepEqual(readdirSync(join(DIR, 'tests')).filter((f) => f.endsWith('.py')).sort(), ['test_dashboard.py', 'test_items.py', 'test_main.py', 'test_view.py']);
    assert.match(read('tests/test_main.py'), /^from app\.main import run$/m);
    assert.match(read('src/app/main.py'), /^from app\.core\.items import /m);
  });

  test('the READMEs exist in en + cs + de, name the same commands, and the only placeholders are __APP_NAME__ (README title), __APP_PACKAGE__ (pyproject.toml) and the four __COLOR_*__ of .streamlit/config.toml (T17d)', () => {
    for (const l of LIMITS.readmeLangs) {
      const t = read(`README.${l}.md`);
      assert.match(t, /^# __APP_NAME__$/m, l);
      for (const re of [/pytest/, /ruff check/, /--require-hashes/, /requirements\.in/, /check-starter\.mjs/, /\.env\.example/]) assert.match(t, re, `${l}: ${re}`);
      assert.doesNotMatch(t, /\$\d|USD|EUR|€/, `${l}: no price in the starter`);
    }
    const found = new Set();
    for (const f of readdirSync(DIR, { recursive: true })) {
      if (!/\.(py|toml|txt|in|md)$/.test(f)) continue;
      for (const m of read(f).matchAll(/__[A-Z][A-Z_]*__/g)) found.add(`${f.endsWith('.md') ? 'md' : 'code'}:${m[0]}`);
    }
    assert.deepEqual([...found].sort(), ['code:__APP_PACKAGE__', 'code:__COLOR_ACCENT_SURFACE__', 'code:__COLOR_PRIMARY__', 'code:__COLOR_SURFACE__', 'code:__COLOR_TEXT__', 'md:__APP_NAME__']);
  });

  test('no network call, no secret, no workflow and no cache or virtual environment in the starter; .env is ignored but .env.example is not', () => {
    const files = readdirSync(DIR, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath ?? e.path, e.name).slice(DIR.length + 1).split('\\').join('/'));
    assert.ok(!files.some((f) => /(^|\/)(\.venv|venv|__pycache__|\.pytest_cache|\.ruff_cache|\.github)(\/|$)/.test(f)), files.join(' '));
    assert.deepEqual(secretProblems(files.filter((f) => /\.(py|toml|txt|in|md)$/.test(f)).map((f) => ({ path: f, text: read(f) }))), []);
    const ignore = read('.gitignore');
    for (const re of [/^\.venv$/m, /^__pycache__$/m, /^\.env$/m, /^\.env\.\*$/m, /^!\.env\.example$/m]) assert.match(ignore, re);
  });

  test('ruff check and pytest are green on the starter when the tools are installed here (skipped, never installed from the network)', (t) => {
    const run = (cmd, args) => spawnSync(cmd, args, { cwd: DIR, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: '' } });
    const have = (cmd) => !run(cmd, ['--version']).error;
    if (!have('ruff') || !have('pytest')) { t.skip('ruff or pytest is not installed on this machine; the app-build job runs them'); return; }
    const lint = run('ruff', ['check', '--no-cache', '.']);
    assert.equal(lint.status, 0, lint.stdout + lint.stderr);
    const tests = run('pytest', ['-q', '-p', 'no:cacheprovider']);
    assert.equal(tests.status, 0, tests.stdout + tests.stderr);
  });
});

describe('the checks of scripts/check-starter.mjs catch what they are for (mutations)', () => {
  test('pyproject.toml: another Python, a runtime dependency, a missing dependencies list, a bad name, the placeholder left in a finished project', () => {
    const base = () => py();
    assert.deepEqual(pyprojectProblems(base(), { template: true }), []);
    assert.deepEqual(codes(pyprojectProblems({ ...base(), requiresPython: '>=3.9' }, { template: true })), ['pyproject-python']);
    assert.deepEqual(codes(pyprojectProblems({ ...base(), dependencies: ['requests>=2'] }, { template: true })), ['pyproject-dependencies']);
    assert.deepEqual(codes(pyprojectProblems({ ...base(), dependencies: null }, { template: true })), ['pyproject-dependencies']);
    assert.deepEqual(codes(pyprojectProblems({ ...base(), name: 'other' }, { template: true })), ['pyproject-name']);
    assert.deepEqual(codes(pyprojectProblems(base(), { template: false })), ['pyproject-name'], 'a finished project must not keep the placeholder');
    assert.deepEqual(pyprojectProblems({ ...base(), name: 'my-tool' }, { template: false }), []);
    assert.deepEqual(parsePyproject('[project]\nname = "x"\nrequires-python = ">=3.12,<3.13"\ndependencies = [\n  "a==1",  # c\n  "b==2",\n]\n').dependencies, ['a==1', 'b==2']);
  });

  test('requirements.txt: missing, a range, no hash, a URL / git / editable / other index / include, a missing tool, a stale lock against requirements.in', () => {
    assert.deepEqual(requirementsProblems(LOCK()), []);
    assert.deepEqual(codes(requirementsProblems(null)), ['requirements-missing']);
    assert.deepEqual(codes(requirementsProblems('')), ['requirements-missing']);
    assert.ok(codes(requirementsProblems(LOCK().replace(/^pytest==[^\s]+/m, 'pytest>=8'))).includes('requirements-source'));
    assert.ok(codes(requirementsProblems(`${LOCK()}\nrequests==2.0.0\n`)).includes('requirements-integrity'));
    for (const bad of ['-e .', 'git+https://example.invalid/x.git', 'https://example.invalid/x.whl', '--index-url https://example.invalid/simple', '--extra-index-url https://example.invalid/simple', '-r other.txt', 'x @ https://example.invalid/x.whl']) {
      assert.ok(codes(requirementsProblems(`${LOCK()}\n${bad}\n`)).includes('requirements-source'), bad);
    }
    assert.ok(codes(requirementsProblems(LOCK().replace(/^ruff==/m, 'ruffx=='))).includes('requirements-tool'));
    assert.ok(codes(requirementsProblems(LOCK().replace(/--hash=sha256:[0-9a-f]{64}/g, '--hash=sha256:nope'))).includes('requirements-integrity'));
    assert.deepEqual(codes(inputProblems('pytest==0.0.1\n', LOCK())), ['lock-stale']);
    assert.deepEqual(codes(inputProblems('pytest>=8\n', LOCK())), ['input-unpinned']);
  });

  test('src/app/core: input / output, a network or process library, an import from the command line part and open / print are caught; a docstring or comment that names them is not', () => {
    const f = (text) => [{ path: 'src/app/core/x.py', text }];
    for (const bad of ['import os', 'import pathlib', 'from urllib.request import urlopen', 'import subprocess', 'import requests', 'import sys', 'import logging', 'from app.main import run', 'from app import main', 'print("x")', 'open("f")', 'x = input()']) {
      assert.deepEqual(codes(coreProblems(f(`${bad}\n`))), ['core-purity'], bad);
    }
    assert.deepEqual(coreProblems(f('"""Uses open() and import os in prose."""\n# import sys\nx = 1\n')), []);
    assert.deepEqual(coreProblems(f('def f(items):\n    return items.open_count\n')), []);
  });

  test('a secret value in a file is caught, the name of a variable is not; a README without the test command, the hash flag or a language is caught', () => {
    assert.deepEqual(codes(secretProblems([{ path: 'src/app/x.py', text: 'API_KEY = "abcdef1234567890abcd"' }])), ['secret']);
    assert.deepEqual(codes(secretProblems([{ path: '.env', text: 'BOT_TOKEN=abcdefghijklmnop1234' }])), ['secret']);
    assert.deepEqual(secretProblems([{ path: 'x.md', text: 'set API_KEY in your environment' }]), []);
    const ok = Object.fromEntries(LIMITS.readmeLangs.map((l) => [l, read(`README.${l}.md`)]));
    assert.deepEqual(readmeProblems(ok, { template: true }), []);
    assert.deepEqual(codes(readmeProblems({ ...ok, cs: ok.cs.replace(/pytest/g, 'x') }, { template: true })), ['readme-content']);
    assert.deepEqual(codes(readmeProblems({ ...ok, de: ok.de.replace(/--require-hashes/g, 'x') }, { template: true })), ['readme-content']);
    assert.deepEqual(codes(readmeProblems({ en: ok.en, cs: ok.cs }, { template: true })), ['readme-missing']);
  });

  // T17d (#435): the dashboard
  test('the dashboard: Streamlit is pinned with hashes like the other tools, and its pin in requirements.in matches the lock', () => {
    assert.ok(LIMITS.requiredTools.includes('streamlit'));
    const { packages } = parseRequirements(LOCK());
    assert.ok(isPinned(packages.streamlit.version) && packages.streamlit.hashes > 0);
    assert.match(read('requirements.in'), new RegExp(`^streamlit==${packages.streamlit.version.replaceAll('.', '\\.')}$`, 'm'));
    assert.ok(codes(requirementsProblems(LOCK().replace(/^streamlit==/m, 'streamlitx=='))).includes('requirements-tool'), 'mutation: without streamlit in the lock the check is red');
    assert.deepEqual(py().dependencies, [], 'the logic stays standard library only: Streamlit is a tool of the dashboard, not a dependency of core');
  });

  test('the dashboard code: logic only in core (a Streamlit import there is caught), no hex colour in code, the theme file has the four colours as placeholders (template) or hex values (project)', () => {
    const files = readdirSync(DIR, { recursive: true }).map((f) => f.split('\\').join('/')).filter((f) => /\.(py|toml)$/.test(f)).map((f) => ({ path: f, text: read(f) }));
    assert.deepEqual(dashboardProblems(files, { template: true }), []);
    assert.deepEqual(codes(coreProblems([{ path: 'src/app/core/x.py', text: 'import streamlit as st\n' }])), ['core-purity']);
    assert.deepEqual(codes(dashboardProblems(files, { template: false })).sort(), ['theme-colour', 'theme-colour', 'theme-colour', 'theme-colour'], 'a finished project must not keep the placeholders');
    const mutate = (path, fn) => files.map((f) => (f.path === path ? { ...f, text: fn(f.text) } : f));
    assert.deepEqual(codes(dashboardProblems(mutate('src/app/dashboard.py', (t) => `${t}\nX = "#2b6cb0"\n`), { template: true })), ['dashboard-colour']);
    assert.deepEqual(codes(dashboardProblems(mutate('src/app/dashboard.py', (t) => `${t}\nX = '#abc'\n`), { template: true })), ['dashboard-colour']);
    assert.deepEqual(dashboardProblems(mutate('src/app/dashboard.py', (t) => `${t}\n# the brand colour #2b6cb0 is in the tokens\n`), { template: true }), [], 'a hex colour named in a comment is not a colour in code');
    assert.deepEqual(codes(dashboardProblems(files.filter((f) => f.path !== '.streamlit/config.toml'), { template: true })), ['theme-missing']);
    assert.deepEqual(codes(dashboardProblems(files.filter((f) => f.path !== 'src/app/dashboard.py'), { template: true })), ['dashboard-missing']);
    assert.deepEqual(codes(dashboardProblems(mutate('.streamlit/config.toml', (t) => t.replace(/^textColor.*$/m, '')), { template: true })), ['theme-key']);
    const project = mutate('.streamlit/config.toml', (t) => t.replace(/"__COLOR_[A-Z_]+__"/g, '"#6b9080"'));
    assert.deepEqual(dashboardProblems(project, { template: false }), []);
    assert.deepEqual(codes(dashboardProblems(mutate('.streamlit/config.toml', (t) => t.replace(/"__COLOR_[A-Z_]+__"/g, '"red"')), { template: false })).length, 4);
  });

  test('the dashboard README sections (en + cs + de): the run command, Streamlit Community Cloud as an optional account, no token, the colours from the tokens', () => {
    for (const l of LIMITS.readmeLangs) {
      const t = read(`README.${l}.md`);
      for (const re of [/streamlit run src\/app\/dashboard\.py/, /streamlit\.io\/cloud/, /design\/tokens\.json/, /Community Cloud/]) assert.match(t, re, `${l}: ${re}`);
    }
  });
});
