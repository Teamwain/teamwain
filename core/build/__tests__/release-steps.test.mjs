// T95c3 (#927): the shell steps of codemagic.yaml in the Flutter starter are really run here, with small fakes of the store tools: a stop inside a step must end the step, not only be printed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const STARTER = fileURLToPath(new URL('../../../templates/starter-app/flutter', import.meta.url));
const { workflows } = parse(readFileSync(join(STARTER, 'codemagic.yaml'), 'utf8'), { merge: true });
const STORE = { 'android-release': { tool: 'google-play', other: 'app-store-connect' }, 'ios-release': { tool: 'app-store-connect', other: 'google-play' } };

function workdir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tw-steps-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'scripts'));
  cpSync(join(STARTER, 'scripts', 'release-guard.mjs'), join(dir, 'scripts', 'release-guard.mjs'));
  return dir;
}
/** Runs the step whose text contains `mark`; a value of `undefined` leaves the variable out. */
function step(dir, id, mark, env = {}) {
  const { script } = workflows[id].scripts.find((s) => s.script.includes(mark));
  const vars = Object.fromEntries(Object.entries({ PATH: process.env.PATH, ...workflows[id].environment.vars, ...env }).filter(([, v]) => v !== undefined));
  writeFileSync(join(dir, 'step.sh'), script);
  return spawnSync('bash', ['step.sh'], { cwd: dir, env: vars, encoding: 'utf8' });
}

for (const [id, { tool, other }] of Object.entries(STORE)) {
  describe(`steps of ${id}`, () => {
    test('build number: the right store is asked; a store that cannot be read ends the step and hands over nothing', (t) => {
      const ask = (body) => {
        const dir = workdir(t);
        writeFileSync(join(dir, tool), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
        writeFileSync(join(dir, other), '#!/bin/sh\necho 900\n', { mode: 0o755 });
        const out = join(dir, 'cm-env');
        const r = step(dir, id, ' build-number ', { STORE_TOOLS_BIN: dir, CM_ENV: out });
        return [r.status, existsSync(out) ? readFileSync(out, 'utf8') : ''];
      };
      assert.deepEqual(ask('echo 41'), [0, 'BUILD_NUMBER=42\n']);
      assert.deepEqual(ask('echo "403 forbidden" >&2; exit 1'), [1, '']);
      assert.deepEqual(ask('echo "Package not found: com.example.app." >&2; exit 1'), [1, '']);
    });

    test('trial: one that does not pass ends the step and leaves no app where the service takes files from; a passed or switched-off one keeps it', (t) => {
      const attempt = (command, env = {}) => {
        const dir = workdir(t);
        const apps = workflows[id].artifacts.filter((a) => !a.startsWith('reports/')).map((a) => join(dir, a.replace('*', 'my app')));
        assert.equal(apps.length, 1);
        for (const app of apps) { mkdirSync(dirname(app), { recursive: true }); writeFileSync(app, 'app'); }
        const r = step(dir, id, 'TRIAL_COMMAND', { TRIAL_COMMAND: command, ...env });
        return [r.status, apps.some((app) => existsSync(app))];
      };
      const report = (cases) => `echo '<testsuites><testsuite>${cases}</testsuite></testsuites>' > "$TRIAL_REPORT"`;
      assert.deepEqual(attempt(report('<testcase/>')), [0, true]);
      assert.deepEqual(attempt(''), [0, true]);
      assert.deepEqual(attempt(undefined), [0, true], 'the service may leave an empty variable out');
      const failed = [[report('<testcase><failure/></testcase>')], [report('')], [`${report('<testcase/>')}; exit 3`], ['true'], ['sleep 30', { TRIAL_MINUTES: '0.01' }], [report('<testcase/>'), { TRIAL_MIN_TESTS: undefined }]];
      for (const [command, env] of failed) assert.deepEqual(attempt(command, env), [1, false], command);
    });
  });
}
