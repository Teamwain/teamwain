// `runInit({ runners: true })` renders the server templates of the self-hosted runners into deploy/server/runner-pool/ and deploy/server/ctl-runner/; without `servers` nothing changes.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, read, tmp, tree } from './helpers.mjs';
import { runInit } from '../init.mjs';
import { configWith, renderDefault } from '../../runners/__tests__/render-helper.mjs';
import { renderRunnerTemplates, runnerValues } from '../server-runners.mjs';

// `runInit({ runners: true })`: the CLI flag `--runners` needs 3 lines in bin/teamwain.mjs, which is outside the `touches` of T4a (see docs/rozhodnuti/T4a-server-runnery.md).
const initIn = (dir, ...extra) => runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', server: extra.includes('--server'), runners: extra.includes('--runners') });

describe('init (runners: true)', () => {
  const dir = tmp();
  const r = initIn(dir, '--runners');
  test('exit 0, both directories rendered (units named after unitPrefix), the manager sources next to install.sh', () => {
    assert.equal(r.code, 0, r.lines.join('\n'));
    const t = tree(dir).filter((f) => f.startsWith('deploy/server/'));
    for (const f of ['runner-pool/install.sh', 'runner-pool/jit.sh', 'runner-pool/decide.mjs', 'runner-pool/pool.mjs', 'runner-pool/pool-github.mjs', 'runner-pool/pool.config.json', 'runner-pool/teamwain-runner-pool.service',
      'ctl-runner/install.sh', 'ctl-runner/jit.sh', 'ctl-runner/hook-job-started.sh', 'ctl-runner/teamwain-ctl-runner.service']) assert.ok(t.includes(`deploy/server/${f}`), f);
    assert.equal(t.length, 13);
  });
  test('the written config carries only the empty sections (defaults stay in the schema); no dispatcher templates without --server', () => {
    assert.deepEqual(JSON.parse(read(dir, 'teamwain.config.json')).servers, { runnerPool: {}, ctlRunner: {} });
    assert.ok(!tree(dir).some((f) => f.startsWith('deploy/server/dispatcher/')));
  });
  test('scripts are executable; the ctl hook allows only the repo of the project', () => {
    assert.ok(statSync(join(dir, 'deploy/server/runner-pool/install.sh')).mode & 0o100);
    assert.match(read(dir, 'deploy/server/ctl-runner/hook-job-started.sh'), /REPO_ALLOWED="acme\/demo"/);
  });
  test('the files are in the manifest and `sync --check` is clean', () => {
    assert.match(read(dir, '.teamwain/manifest.json'), /deploy\/server\/runner-pool\/pool\.mjs/);
    const s = cli('sync', '--dir', dir, '--check');
    assert.equal(s.code, 0, s.lines.join('\n'));
  });
  test('--server and --runners together render both sets; an invalid servers value makes sync exit 2', () => {
    const d = tmp();
    assert.equal(initIn(d, '--server', '--runners').code, 0);
    assert.ok(tree(d).some((f) => f.startsWith('deploy/server/dispatcher/')) && tree(d).some((f) => f.startsWith('deploy/server/runner-pool/')));
    const bad = JSON.parse(read(d, 'teamwain.config.json')); bad.servers.runnerPool = { jobUser: 'Bad User' };
    writeFileSync(join(d, 'teamwain.config.json'), JSON.stringify(bad));
    assert.equal(cli('sync', '--dir', d, '--check').code, 2);
  });
  test('without --runners nothing of it is rendered', () => {
    const d = tmp();
    assert.equal(initIn(d).code, 0);
    assert.deepEqual(tree(d).filter((f) => f.startsWith('deploy/server/')), []);
  });
});

describe('render rules', () => {
  const all = (o) => o.files.map((f) => f.text).join('\n');
  test('the default render has no placeholder left except the install-time ones and no name of a project', () => {
    const o = renderDefault();
    const left = [...all(o).matchAll(/@([A-Z][A-Z0-9_]*)@/g)].map((m) => m[1]).filter((k) => !['NODE', 'PREFIX', 'STATE', 'CONFIG', 'TOOLS_PATH'].includes(k));
    assert.deepEqual([...new Set(left)], []);
    assert.doesNotMatch(all(o), new RegExp(['pm' + 'admin', 'pm' + 'ci', 'pm' + 'job', 'pm' + 'ctl', 'pm-' + 'arm64', 'Fil' + 'HerCZ', 'partner' + '-mood', 'aif' + '-server'].join('|'), 'i'));
  });
  test('a custom prefix, labels and repos flow into every file; the repo regex is escaped', () => {
    const o = renderDefault({ ctlRunner: { unitPrefix: 'acme', label: 'acme-ctl' }, runnerPool: { unitPrefix: 'acme', jobUser: 'ajob', repos: [{ repo: 'acme/a.b', labels: ['acme-ci'] }] } });
    assert.ok(o.text('deploy/server/runner-pool/acme-runner-pool.service') && o.text('deploy/server/ctl-runner/acme-ctl-runner.service'));
    assert.match(o.text('deploy/server/runner-pool/jit.sh'), /REPO_RE='\^\(acme\/a\\\.b\)\$'/);
    assert.match(o.text('deploy/server/runner-pool/jit.sh'), /DENIED_LABELS=" acme-ctl teamwain-deploy "/);
    assert.match(o.text('deploy/server/ctl-runner/jit.sh'), /"self-hosted","Linux","acme-ctl"/);
  });
  test('the pool never serves the control label: a different ctlLabel, a repo label equal to a denied one and equal ctl / deploy labels are refused', () => {
    const run = (servers) => renderRunnerTemplates(configWith(servers)).errors.join();
    assert.match(run({ ctlRunner: { label: 'a-ctl' }, runnerPool: { ctlLabel: 'other' } }), /must equal/);
    assert.match(run({ runnerPool: { repos: [{ repo: 'acme/demo', labels: ['Teamwain-Deploy'] }] } }), /denied label/);
    assert.match(run({ runnerPool: { ctlLabel: 'same', deployLabel: 'same' } }), /must differ/);
    assert.match(run({ runnerPool: { stateDir: '/ho' + 'me/x/state' } }), /\/home or \/root/);
    assert.equal(run({ runnerPool: {}, ctlRunner: {} }), '');
  });
  test('only the sections asked for are rendered; defaults of repos = the project repo', () => {
    assert.equal(renderRunnerTemplates(configWith({ ctlRunner: {} })).files.every((f) => f.path.startsWith('deploy/server/ctl-runner/')), true);
    const v = runnerValues(configWith({ runnerPool: {} }));
    assert.equal(v.ctl, null);
    assert.deepEqual(v.pool.repos, [{ repo: 'acme/demo', labels: ['teamwain-ci'] }]);
    assert.throws(() => runnerValues({ project: { repo: 'a/b' }, servers: [] }), /expected an object/);
  });
});
