// Tests of the template FILES (templates/routines, rules, hooks, settings.json): they render, carry no PM facts, name only commands teamwain has.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { render, listVariables } from '../render.mjs';
import { buildContext } from '../context.mjs';
import { VARIABLES } from '../variables.mjs';
import { ROOT, SAMPLE_CONFIG, SAMPLE_VARS, sampleContext, templateFiles } from './sample.mjs';

const files = templateFiles();
const ctx = sampleContext();
const ADAPTER_FILE = 'rules/deploy-firebase.md'; // under the Firebase adapter: may name the vendor tools (never a project identity)
// T9b (#236): no copy of the upstream lives in this repo; the comparison with its `.claude/` runs only against a clone (TEAMWAIN_UPSTREAM_DIR, npm run parity:tests).
const UPSTREAM = process.env.TEAMWAIN_UPSTREAM_DIR ? join(process.env.TEAMWAIN_UPSTREAM_DIR, '.claude') : null;
const SKIP_NO_UPSTREAM = UPSTREAM && existsSync(UPSTREAM) ? false : 'needs a clone of the upstream (TEAMWAIN_UPSTREAM_DIR, npm run parity:tests)';
const repoFile = (...p) => pathToFileURL(join(ROOT, ...p)).href; // computed on purpose: a literal relative import out of core/ is coupling
const { loadPatterns } = await import(repoFile('scripts', 'coupling', 'coupling-check.mjs'));
/** upstream file -> template (the only rename: the Firebase part of `deploy-funkce` lives under the adapter) */
export const UPSTREAM_MAP = { 'deploy-funkce.md': 'deploy-firebase.md' };
// names of the source project, assembled from fragments so this file itself stays free of them
const EXTRA_FORBIDDEN = [new RegExp('part' + 'ner', 'i'), /mood\s?al/i, /vel\u00edn/i, /\bfil\u0069p/i, new RegExp('pm-' + 'arm64'), new RegExp('aif' + '-server'), /\bPM\b/, /Premium/, /promo kód/i];

describe('templates render', () => {
  test('every template renders with the sample project and leaves no placeholder behind', () => {
    for (const f of files) {
      const out = render(f.text, ctx, f.path);
      assert.ok(!out.includes('{{'), `${f.path}: placeholder left`); // `}}` is legal text (JSON, JS)
      assert.ok(out.length > 100, f.path);
    }
  });
  test('a project without optional files / the Firebase adapter renders every template except the adapter rule', () => {
    const minimal = { schemaVersion: 1, project: { repo: 'acme/min', defaultBranch: 'trunk', timezone: 'UTC' }, trust: { actors: ['boss'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' } };
    const { context, missing } = buildContext(minimal, { vars: { teamwainDir: '/srv/t' } });
    assert.deepEqual(missing, []);
    for (const f of files.filter((x) => x.path !== ADAPTER_FILE)) {
      const out = render(f.text, context, f.path);
      assert.ok(out.includes('trunk') || !f.text.includes('{{defaultBranch}}'), f.path);
    }
    assert.throws(() => render(files.find((x) => x.path === ADAPTER_FILE).text, context, ADAPTER_FILE), /firebase\./);
  });
  test('a missing variable fails the render of a real template (no silent empty value)', () => {
    const broken = structuredClone(ctx);
    delete broken.owner;
    assert.throws(() => render(files.find((f) => f.path === 'routines/opravar.md').text, broken, 'opravar.md'), /unknown variable: owner/);
  });
  test('the variable table and the templates agree: every used variable is listed, every listed variable is used', () => {
    const used = new Set(files.flatMap((f) => listVariables(f.text)));
    const listed = new Set(VARIABLES.map((v) => v.name));
    assert.deepEqual([...used].filter((n) => !listed.has(n)), [], 'used but not in variables.mjs');
    assert.deepEqual([...listed].filter((n) => !used.has(n)), [], 'listed but unused');
  });
  test('every upstream routine and rule has a template, nothing else was added', { skip: SKIP_NO_UPSTREAM }, () => {
    // only what scripts/sync/import-list.txt takes from the upstream (the mirror used to hold exactly that): routines/** and the listed rules / hooks
    const listed = readFileSync(join(ROOT, 'scripts', 'sync', 'import-list.txt'), 'utf8').split('\n').map((l) => l.trim());
    const pick = (dir) => listed.filter((l) => l.startsWith(`.claude/${dir}/`) && !l.includes('*')).map((l) => l.slice(`.claude/${dir}/`.length));
    const expectedIn = { routines: readdirSync(join(UPSTREAM, 'routines')), rules: pick('rules'), hooks: pick('hooks') };
    for (const dir of ['routines', 'rules']) {
      const expected = expectedIn[dir].map((f) => UPSTREAM_MAP[f] ?? f).sort();
      assert.deepEqual(readdirSync(join(ROOT, 'templates', 'cs', dir)).sort(), expected, dir);
    }
    assert.deepEqual(readdirSync(join(ROOT, 'templates', 'hooks')), expectedIn.hooks);
  });
  test('size: every template file stays within 350 lines (the code limit; the Markdown prompts fit it too)', () => {
    for (const f of files) assert.ok(f.text.split('\n').length <= 350, `${f.path}: ${f.text.split('\n').length}`);
  });
});

describe('no project facts in the templates (coupling patterns of docs/vazby.json + the names of the source project)', () => {
  const { cats } = loadPatterns();
  const hits = (path, text) => {
    const out = [];
    text.split('\n').forEach((line, i) => {
      for (const [cat, rs] of Object.entries(cats)) {
        if (path === ADAPTER_FILE && cat === 'gcp-firebase') continue;
        if (rs.some((r) => r.test(line))) out.push(`${path}:${i + 1} [${cat}]`);
      }
      if (EXTRA_FORBIDDEN.some((r) => r.test(line))) out.push(`${path}:${i + 1} [extra]`);
    });
    return out;
  };
  test('the raw templates contain none (every project fact is a placeholder)', () => {
    assert.deepEqual(files.flatMap((f) => hits(f.path, f.text)), []);
  });
  test('the rendered templates (neutral sample) contain none', () => {
    assert.deepEqual(files.flatMap((f) => hits(f.path, render(f.text, ctx, f.path))), []);
  });
  test('sebetest: the scan finds a planted project fact (it cannot go blind)', () => {
    assert.ok(hits('x.md', `ssh ${'pm'}-arm64`).length >= 1);
    assert.ok(hits('x.md', `${'Fil'}HerCZ/${'partner'}-mood-web`).length >= 1);
    assert.ok(hits('x.md', `uses ${'functions'}/src/index.ts`).length >= 1);
    assert.deepEqual(hits('x.md', 'plain generic text for acme/demo'), []);
    const vendor = `${'fire'}base functions:list`;
    assert.ok(hits(ADAPTER_FILE, vendor).length === 0 && hits('x.md', vendor).length >= 1);
  });
});

describe('commands and scripts named in the templates', () => {
  const MARK = /→ #\d+/;
  const PATH_RE = /\{\{teamwainDir\}\}\/([A-Za-z0-9_./*-]+)/g;
  const refs = files.flatMap((f) => f.text.split('\n').flatMap((line, i) => [...line.matchAll(PATH_RE)].map((m) => ({ file: f.path, line: i + 1, path: m[1].replace(/[.,;:)]+$/, ''), text: line }))));
  test('the templates name teamwain scripts at all', () => assert.ok(refs.length > 30));
  test('every named script exists in teamwain, or its line says which step adds it (→ #N)', () => {
    const bad = refs.filter((r) => !r.path.includes('*') && !existsSync(join(ROOT, r.path)) && !MARK.test(r.text)).map((r) => `${r.file}:${r.line} ${r.path}`);
    assert.deepEqual(bad, []);
  });
  test('a CLI call (`node <teamwain>/…mjs`) goes to a bin/ entry; a library import to core/ — never to scripts of the project', () => {
    for (const r of refs) {
      assert.ok(/^(core|adapters)\//.test(r.path), `${r.file}:${r.line} ${r.path}: not under core/ or adapters/`);
      if (/node\s+\S*\{\{teamwainDir\}\}/.test(r.text) && r.text.includes(`{{teamwainDir}}/${r.path}`) && /node\s+(?:\S+=\S+\s+)*\{\{teamwainDir\}\}\//.test(r.text) && r.path.endsWith('.mjs')) {
        assert.ok(/\/bin\//.test(r.path) || MARK.test(r.text), `${r.file}:${r.line} ${r.path}: a CLI must live in bin/`);
      }
    }
  });
  test('no template calls a script of the project (scripts/, npm run …) — those are variables ({{commands.*}})', () => {
    for (const f of files) {
      assert.ok(!/\bscripts\//.test(f.text), `${f.path}: scripts/`);
      assert.ok(!/\bnpm (run|ci)\b/.test(f.text), `${f.path}: npm`);
    }
  });
  /** T241 (#1535): the read-only question about the second AI, a plain bin and no sub-command of `teamwain`; the file comes with T240 (#1534). */
  const SECOND_REVIEW = 'core/approval/bin/second-review.mjs';
  test('every existing bin named in a template is a documented entry (run-task allowlist or a plain bin of core / adapters)', async () => {
    const { TASKS } = await import(repoFile('scripts', 'workflows', 'run-task.mjs'));
    const allowed = new Set(Object.values(TASKS));
    for (const r of refs.filter((x) => /\/bin\//.test(x.path) && existsSync(join(ROOT, x.path)))) {
      const ok = allowed.has(r.path) || r.path === SECOND_REVIEW || /^core\/(queue|checks|security|dispatch|intake|connections|risk)\/bin\//.test(r.path);
      assert.ok(ok, `${r.file}:${r.line} ${r.path}: neither in TASKS nor a known bin`);
    }
  });
  test('no routine names an unported script (T4c: the Dispatcher scripts are ported, `core/dispatcher/` never existed); the teamwain CLIs are called as `{{teamwainBin}} <subcommand>` (T2i3)', () => {
    const missing = [...new Set(refs.filter((r) => !r.path.includes('*') && !existsSync(join(ROOT, r.path)) && r.path !== SECOND_REVIEW).map((r) => r.path))].sort();
    assert.deepEqual(missing, []);
    assert.deepEqual(refs.filter((x) => x.path.startsWith('core/dispatcher/')).map((r) => `${r.file}:${r.line}`), []);
    assert.deepEqual(refs.filter((x) => /chat-ok|approval\/bin|touches-scope/.test(x.path) && x.path !== SECOND_REVIEW).map((r) => `${r.file}:${r.line}`), [], 'old core/…/bin/*.mjs form of the CLIs');
  });
  test('the CLIs the templates call via `{{teamwainBin}}` exist as sub-commands of `teamwain` (T2i2): chat-ok, approval require, touches-scope', async () => {
    const { run } = await import(repoFile('bin', 'teamwain.mjs'));
    for (const [cmd, tail] of [['chat-ok', ''], ['approval', 'require'], ['touches-scope', '']]) {
      const r = await run([cmd, ...(tail ? [tail] : [])]); // no usable arguments: the usage, not a crash and not "unknown command"
      assert.match(r.lines.join('\n'), new RegExp(`teamwain ${cmd}`), cmd);
      assert.ok(r.code === 1 || r.code === 2, cmd);
    }
  });
  test('sebetest: an unmarked missing script would be found', () => {
    const line = 'node {{teamwainDir}}/core/nothing/bin/x.mjs';
    const [m] = [...line.matchAll(PATH_RE)];
    assert.ok(!existsSync(join(ROOT, m[1])) && !MARK.test(line));
  });
});

describe('hook, settings and rule front matter', () => {
  test('session-start.sh: valid bash, executable, strict mode, only the install and build commands', () => {
    const path = join(ROOT, 'templates', 'hooks', 'session-start.sh');
    assert.ok(statSync(path).mode & 0o100, 'executable');
    const out = render(readFileSync(path, 'utf8'), ctx, 'session-start.sh');
    const r = spawnSync('bash', ['-n'], { input: out, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(out, /set -euo pipefail/);
    assert.match(out, /CLAUDE_CODE_REMOTE/);
  });
  test('settings.json: valid JSON, effort medium, force push / amend / rebase / --no-verify denied, the SessionStart hook points at the template', () => {
    const s = JSON.parse(readFileSync(join(ROOT, 'templates', 'settings.json'), 'utf8'));
    assert.equal(s.effortLevel, 'medium');
    for (const needle of ['git push --force', 'git push -f', 'git push --no-verify', 'git commit --no-verify', 'git commit --amend', 'git rebase']) assert.ok(s.permissions.deny.some((d) => d.startsWith(`Bash(${needle}`)), needle);
    assert.equal(s.hooks.SessionStart[0].hooks[0].command, '$CLAUDE_PROJECT_DIR/.claude/hooks/session-start.sh');
    assert.deepEqual(Object.keys(s.hooks), ['SessionStart', 'PreToolUse', 'ConfigChange']); // T88c, T126: the connector guard and what keeps it, tested in core/init/__tests__/connector-guard.test.mjs
  });
  test('every rule has a `paths:` JSON list in its front matter after rendering', () => {
    for (const f of files.filter((x) => x.path.startsWith('rules/'))) {
      const m = /^---\npaths: (.+)\n---\n/.exec(render(f.text, ctx, f.path));
      assert.ok(m, `${f.path}: front matter`);
      const list = JSON.parse(m[1]);
      assert.ok(Array.isArray(list) && list.length > 0 && list.every((p) => typeof p === 'string'), f.path);
    }
  });
  test('the sample vars cover every variable without a default (the sample is complete)', () => {
    const { missing } = buildContext(SAMPLE_CONFIG, { vars: SAMPLE_VARS });
    assert.deepEqual(missing, []);
  });
});

describe('docs/sablony.md', () => {
  const doc = readFileSync(join(ROOT, 'docs', 'sablony.md'), 'utf8');
  test('lists every template variable', () => {
    const missing = VARIABLES.filter((v) => !doc.includes(`\`{{${v.name}}}\``)).map((v) => v.name);
    assert.deepEqual(missing, []);
  });
  test('maps every template file', () => {
    const lost = files.filter((f) => f.path.endsWith('.md') || f.path.endsWith('.sh') || f.path.endsWith('.json')).filter((f) => !doc.includes(`templates/${/^(routines|rules)\//.test(f.path) ? 'cs/' : ''}${f.path}`)).map((f) => f.path);
    assert.deepEqual(lost, []);
  });
});
