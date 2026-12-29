// After the removal nothing that stays may start or load a deleted file. A hook of `.claude/settings.json` whose script is gone refuses every command of the AI in a cloud session.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { existsSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, posix } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { runInit } from '#core/init/init.mjs';
import { mentions, neededBy } from '../references.mjs';
import { applyRemoval, removalPlan } from '../remove.mjs';
import { removeLines } from '../remove-report.mjs';
import { RULE, WORKFLOW, manifestOf, patchManifest, project, put, read, tree } from './remove-helpers.mjs';

const SETTINGS = '.claude/settings.json';
const HOOKS = ['addon-guard.mjs', 'addon-guard-parse.mjs', 'connector-guard.mjs', 'session-start.sh', 'addon-guard-folders.mjs'].map((f) => `.claude/hooks/${f}`);
/** The settings carry the lock against connected apps inside (T126), so they need every script but that one. */
const HELD = HOOKS.filter((h) => !h.endsWith('/connector-guard.mjs'));
const INDEX = '.teamwain/blocks/index.json';
const CONFIG = 'teamwain.config.json';
const kept = (p, path) => p.keep.find((k) => k.path === path);
const installed = (files = {}) => {
  const d = project(files);
  const r = runInit({ dir: d, repo: 'acme/app', packageJson: 'create', sessions: 'claude-routines' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  return d;
};
/** A harmless change of a person: the file stays because of it. */
const edit = (d, path) => put(d, path, path.endsWith('.json') ? `${JSON.stringify({ ...JSON.parse(read(d, path)), mine: 1 }, null, 2)}\n` : `${read(d, path)}\n# mine\n`);

/** Every command in the hooks of the settings, run as in a cloud session with a harmless call. @returns {{ command: string, status: number, stderr: string }[]} */
function runHooks(d) {
  const { SessionStart = [], PreToolUse = [] } = JSON.parse(read(d, SETTINGS)).hooks ?? {}; // `ConfigChange` (T126) refuses by design and needs no file
  const all = [...SessionStart, ...PreToolUse].flatMap((h) => h.hooks);
  const env = { ...process.env, CLAUDE_PROJECT_DIR: d, CLAUDE_CODE_REMOTE: 'true' };
  return all.filter((h) => !/session-start/.test(h.command)).map(({ command, args }) => {
    const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } });
    const o = { cwd: d, env, input, encoding: 'utf8' };
    const r = args ? spawnSync(command, args.map((a) => a.replace('${CLAUDE_PROJECT_DIR}', d)), o) : spawnSync('sh', ['-c', command], o);
    return { command, status: r.status, stderr: r.stderr };
  });
}

/** Written without the code of the removal: every place of a deleted path in a file that starts or loads others, comments left out. */
function dangling(d, deleted) {
  const starts = (f) => /\.(ya?ml|m?js|sh)$/.test(f) || f === 'package.json' || f.startsWith('.claude/settings') || f === INDEX;
  return Object.entries(tree(d)).filter(([f]) => starts(f)).flatMap(([f, text]) => {
    const code = text.split('\n').filter((l) => !/^\s*(#(?!!)|\/\/|\/\*)/.test(l)).join('\n');
    const words = code.split(/[\s"'`,;()=\\]+/).map((w) => w.replace(/^\$\{?CLAUDE_PROJECT_DIR\}?\//, ''));
    return deleted.filter((path) => words.some((w) => posix.normalize(w) === path || (w.includes('/') && posix.join(posix.dirname(f), w) === path))).map((path) => `${f} -> ${path}`);
  });
}

describe('nothing that stays points to a deleted file', () => {
  for (const path of [SETTINGS, HOOKS[0], HOOKS[1], HOOKS[2], INDEX, CONFIG, WORKFLOW, RULE, '.claude/routines/hodinova.md', 'deploy/risk.json']) {
    test(`a person edited ${path}`, () => {
      const d = installed();
      edit(d, path);
      const mine = read(d, path);
      const p = applyRemoval(d);
      assert.equal(kept(p, path).why, 'edited');
      assert.equal(read(d, path), mine, 'a file of the person is never rewritten');
      assert.ok(p.remove.length > 20, 'the rest really goes');
      assert.deepEqual(dangling(d, p.remove), []);
      assert.equal(p.manifest, 'left');
      for (const [file, text] of Object.entries(tree(d))) if (kept(p, file)?.why === 'edited' && p.remove.some((r) => text.includes(r))) assert.ok(p.mentions.includes(file), `${file} is named`);
    });
  }

  test('the check of this test finds a pointer', () => {
    const d = installed();
    assert.ok(dangling(d, HOOKS).length >= 4);
    assert.deepEqual(dangling(d, ['.claude/hooks/none.mjs']), []);
  });
});

describe('the settings of the AI', () => {
  for (const [what, prepare] of [['edited', (d) => edit(d, SETTINGS)], ['not certainly ours (an older installation)', (d) => patchManifest(d, (m) => { delete m.files[SETTINGS].wrote; })]]) {
    test(`${what}: the hooks stay with them and let an ordinary command through in the cloud`, () => {
      const d = installed();
      prepare(d);
      const p = applyRemoval(d);
      for (const h of HELD) { assert.deepEqual([kept(p, h)?.why, existsSync(join(d, h))], ['needed', true], h); }
      assert.deepEqual(kept(p, HOOKS[0]).by, [SETTINGS]);
      const runs = runHooks(d);
      assert.equal(runs.length, 2);
      for (const r of runs) assert.equal(r.status, 0, `${r.command}\n${r.stderr}`);
    });
  }

  test('without its script the hook refuses everything: the reason of all this', () => {
    const d = installed();
    fs.rmSync(join(d, HOOKS[0]));
    assert.equal(runHooks(d).find((r) => r.command.includes('addon-guard')).status, 2);
  });

  test('the person deletes the part `hooks`, as the report says: the second run finishes', () => {
    const d = installed();
    edit(d, SETTINGS);
    applyRemoval(d);
    const { hooks: _, ...rest } = JSON.parse(read(d, SETTINGS));
    put(d, SETTINGS, JSON.stringify(rest));
    const p = applyRemoval(d);
    assert.deepEqual(HOOKS.filter((h) => existsSync(join(d, h))), []);
    assert.deepEqual(JSON.parse(read(d, SETTINGS)), rest);
    assert.deepEqual(p.keep.filter((k) => k.why === 'needed'), []);
  });

  test('settings of the project itself that start our hook hold it too, also when the manifest does not know them', () => {
    const d = installed();
    put(d, '.claude/settings.local.json', JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: `node ${HOOKS[0]}` }] }] } }));
    const p = applyRemoval(d);
    assert.deepEqual([kept(p, HOOKS[0]).by, kept(p, HOOKS[1]).by], [['.claude/settings.local.json'], [HOOKS[0]]]);
    assert.equal(p.manifest, 'left', 'the next run must still know the hook');
    assert.ok(!existsSync(join(d, HOOKS[2])) && !existsSync(join(d, SETTINGS)));
  });

  for (const [what, fn, make] of [
    ['edited while the removal runs', 'unlinkSync', (d) => { let first = true; return (real) => (path) => { if (first) { first = false; edit(d, SETTINGS); } real(path); }; }],
    ['not deletable', 'unlinkSync', () => (real) => (path) => { if (path.endsWith(SETTINGS)) throw new Error('EACCES'); real(path); }],
  ]) test(`settings ${what}: the hooks are still there`, () => {
    const d = installed();
    const real = fs[fn];
    fs[fn] = make(d)(real);
    syncBuiltinESMExports();
    let p;
    try { p = applyRemoval(d); } finally { fs[fn] = real; syncBuiltinESMExports(); }
    assert.ok(existsSync(join(d, SETTINGS)));
    assert.deepEqual(HELD.filter((h) => !existsSync(join(d, h))), []);
    assert.deepEqual(dangling(d, p.remove), []);
    assert.equal(p.manifest, 'left');
  });
});

describe('what holds what', () => {
  test('a workflow of Teamwain that stays keeps the settings and their data files; settings alone keep nothing', () => {
    const d = installed();
    edit(d, WORKFLOW);
    const data = Object.values(JSON.parse(read(d, CONFIG)).files);
    const p = applyRemoval(d);
    assert.deepEqual(kept(p, CONFIG), { path: CONFIG, by: [WORKFLOW], why: 'needed' });
    for (const f of data.filter((f) => f in manifestOf(d).files)) assert.ok(existsSync(join(d, f)), f);
    const alone = installed();
    edit(alone, CONFIG);
    const q = applyRemoval(alone);
    assert.deepEqual([q.keep.filter((k) => k.why === 'needed'), q.mentions], [[], [CONFIG]]);
  });

  test('a list of paths and a text hold nothing, a comment neither; a longer name is another file', () => {
    const paths = ['CLAUDE.md', 'deploy/risk.json', '.claude/hooks/a.mjs'];
    const by = (from, text) => [...neededBy(from, text, paths, { runs: true }).keys()];
    assert.deepEqual(by('deploy/list.json', '["CLAUDE.md"]'), []);
    assert.deepEqual(by('docs/x.md', 'see deploy/risk.json'), []);
    assert.deepEqual(by('.github/workflows/x.yml', '# deploy/risk.json\nrun: cat deploy/risk.json.bak my-deploy/risk.json'), []);
    assert.deepEqual(by('.github/workflows/x.yml', 'run: cat ./deploy/risk.json'), ['deploy/risk.json']);
    assert.deepEqual(by('.claude/hooks/b.mjs', "import './a.mjs';"), ['.claude/hooks/a.mjs']);
    assert.deepEqual(by('src/a.mjs', "import '../.claude/hooks/a.mjs';"), ['.claude/hooks/a.mjs']);
    assert.deepEqual(by('src/b.mjs', "import './a.mjs';"), []);
    assert.equal(mentions('README.md', 'the file a.mjs', '.claude/hooks/a.mjs'), false);
  });

  test('the report says which file needs them and what to do, in every language', () => {
    const d = installed();
    edit(d, SETTINGS);
    const p = removalPlan(d);
    for (const lang of LANGUAGES) {
      resetMissing();
      const text = removeLines(p, lang).join('\n');
      assert.deepEqual(missingKeys(), []);
      const line = text.split('\n').find((l) => l.includes(HOOKS[0]) && l.includes(SETTINGS));
      assert.ok(line, lang);
      assert.match(text, /\.claude\/settings\.json[^\n]* hooks [^\n]*\.claude\/hooks[. ]/, lang);
      assert.ok(!/\{\w+\}/.test(text));
    }
    assert.doesNotMatch(removeLines(removalPlan(installed()), 'en').join('\n'), /section hooks/);
  });
});
