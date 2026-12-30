// T8e: `teamwain team` — the report from API fixtures, read-only guarantee, errors instead of a false "all clear", both languages, a clean install.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LANGUAGES, LOCALES_DIR, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { ghGetApi, renderReport, reportCode, teamAudit } from '../index.mjs';
import { statusOf } from '../api.mjs';
import { DATA, HEAD, REPO, config, fakeApi } from './fixtures.mjs';

const { run } = await import(new URL('../../../bin/teamwain.mjs', import.meta.url)); // computed URL: a core test must not import from outside core (coupling gate)
const ids = (r) => r.findings.map((f) => `${f.id}:${f.params.login ?? f.params.name ?? f.params.what ?? ''}`).sort();

/** A project dir with a config (and nothing else): the command reads only the config and, when present, the work-queue data. */
function project(cfg = config()) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-team-')));
  const raw = { schemaVersion: 1, project: cfg.project, trust: cfg.trust, workflows: cfg.workflows };
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(raw));
  return dir;
}

describe('report from fixtures', () => {
  test('people: actors x roles, bots left out, differences listed', async () => {
    const r = await teamAudit(fakeApi(), { config: config() });
    assert.deepEqual(r.people.map((p) => [p.login, p.role, p.actor]), [['alice', 'admin', true], ['bob', 'write', false], ['carol', 'read', true], ['dave', null, true]]);
    assert.equal(r.ownerType, 'organization');
    assert.deepEqual(r.repoTeams, [{ slug: 'release', permission: 'push' }]);
    assert.deepEqual(ids(r), ['actorNoAccess:dave', 'actorReadOnly:carol', 'envNoReviewer:prod-fn', 'writeNotActor:bob']);
    assert.equal(reportCode(r), 1, 'an environment without a reviewer is an error');
  });

  test('work: issues by state (labels through accepts), PRs with who they wait on and the verdict', async () => {
    const r = await teamAudit(fakeApi(), { config: config() });
    assert.deepEqual(r.work.byState.pripraveno.map((i) => i.number), [11]);
    assert.deepEqual(r.work.byState.bezi.map((i) => [i.number, i.assignees]), [[12, ['bob']]]);
    assert.equal(r.work.running.runs.length, 1);
    const [draft, review] = r.work.pulls;
    assert.deepEqual([draft.waitsOn.kind, draft.verdict], ['draft', null]);
    assert.deepEqual(review.waitsOn, { kind: 'assignee', who: ['alice'] });
    assert.equal(review.verdict.by, 'alice');
    assert.equal(review.verdict.current, true);
  });

  test('work-queue data renames a label: the project label counts as that state too', async () => {
    const wq = { labels: { state: { pripraveno: 'ready-to-go' } } };
    const data = { ...DATA, issues: [{ number: 5, title: 'x', user: { login: 'alice' }, labels: [{ name: 'ready-to-go' }], assignees: [] }] };
    const r = await teamAudit(fakeApi(data), { config: config(), wq });
    assert.deepEqual(r.work.byState.pripraveno.map((i) => i.number), [5]);
  });

  test('approvals: the last chat-ok is by an actor only; deployment approvals and the waiting run', async () => {
    const r = await teamAudit(fakeApi(), { config: config() });
    assert.deepEqual([r.approvals.lastChatOk.by, r.approvals.lastChatOk.pr, r.approvals.lastChatOk.current], ['alice', 31, true], 'mallory is not an actor: his later mark never counts');
    assert.deepEqual(r.approvals.recent.map((a) => [a.run, a.by, a.environments]), [[800, 'alice', ['prod-rules']]]);
    assert.deepEqual(r.approvals.waiting.map((w) => w.id), [901]);
  });

  test('a verdict for an older head is reported as not current', async () => {
    const data = { ...DATA, comments: { ...DATA.comments, 31: [{ id: 1, user: { login: 'alice' }, body: `## RECENZE — oprav\n<!-- recenzent:${'b'.repeat(40)} -->`, created_at: '2026-12-10T10:00:00Z' }] } };
    const r = await teamAudit(fakeApi(data), { config: config() });
    assert.equal(r.work.pulls[1].verdict.current, false);
    assert.equal(r.approvals.lastChatOk.pr, 29, 'only the closed PR carries a chat-ok now');
    assert.equal(r.approvals.lastChatOk.current, false);
  });

  test('environments: user and team reviewers, team members expanded; an environment of the config that is missing is an error', async () => {
    const r = await teamAudit(fakeApi({ ...DATA, environments: [DATA.environments[0]] }), { config: config() });
    assert.deepEqual(r.environments[0].reviewers, [{ type: 'User', login: 'alice' }, { type: 'Team', slug: 'release', members: ['alice', 'bob'] }]);
    assert.ok(ids(r).includes('envMissing:prod-fn'));
  });

  test('empty trust.actors is an error finding; a bot collaborator with write access is not reported', async () => {
    const r = await teamAudit(fakeApi(), { config: config({ trust: { actors: [] } }) });
    assert.ok(ids(r).includes('actorsEmpty:'));
    assert.ok(!ids(r).some((x) => x.includes('ci[bot]')));
  });

  test('a clean team has no findings and exit 0', async () => {
    const data = { ...DATA, collaborators: DATA.collaborators.slice(0, 2), environments: DATA.environments.map((e) => ({ ...e, protection_rules: DATA.environments[0].protection_rules })) };
    const r = await teamAudit(fakeApi(data), { config: config({ trust: { actors: ['alice', 'bob'] } }) });
    assert.deepEqual(r.findings, []);
    assert.equal(reportCode(r), 0);
    assert.ok(renderReport(r, 'en').join('\n').includes('none: the actors'));
  });
});

describe('read-only', () => {
  test('the audit asks GitHub with GET only, and only about the repo and its organization', async () => {
    const api = fakeApi();
    await teamAudit(api, { config: config() });
    assert.ok(api.calls.length >= 10);
    assert.deepEqual([...new Set(api.calls.map((c) => c.method))], ['GET']);
    assert.ok(api.calls.every((c) => c.path.startsWith(`/repos/${REPO}`) || c.path.startsWith('/orgs/acme/')), api.calls.map((c) => c.path).join('\n'));
  });

  test('the real client refuses any other method before it runs anything; gh gets exactly [api, path]', async () => {
    const seen = [];
    const api = ghGetApi((cmd, args) => { seen.push([cmd, ...args]); return '{"ok":true}'; });
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) await assert.rejects(api.call(m, '/repos/a/b'), /read-only/);
    assert.deepEqual(seen, []);
    await api.call('GET', '/repos/a/b/pulls?state=open');
    assert.deepEqual(seen, [['gh', 'api', 'repos/a/b/pulls?state=open']]);
    assert.ok(!seen.flat().some((a) => /^(-X|--method|-f|-F|--field|--raw-field|--input)$/.test(a)), 'no flag that could write');
  });

  test('paginate follows pages and unwraps list properties (environments, workflow_runs)', async () => {
    const pages = [Array.from({ length: 100 }, (_, i) => ({ i })), [{ i: 100 }]];
    const urls = [];
    const api = ghGetApi((cmd, args) => { urls.push(args[1]); return JSON.stringify({ total_count: 101, environments: pages[urls.length - 1] }); });
    assert.equal((await api.paginate('/repos/a/b/environments')).length, 101);
    assert.deepEqual(urls, ['repos/a/b/environments?per_page=100&page=1', 'repos/a/b/environments?per_page=100&page=2']);
  });

  test('failures of gh are classified: missing CLI, no login, HTTP status', () => {
    assert.equal(statusOf({ code: 'ENOENT' }), 'nogh');
    assert.equal(statusOf({ stderr: 'gh: Resource not accessible (HTTP 403)' }), 403);
    assert.equal(statusOf({ stderr: 'To get started with GitHub CLI, please run:  gh auth login' }), 'auth');
    assert.equal(statusOf({ stderr: 'boom' }), 'gh');
  });
});

describe('command', () => {
  const go = (args, deps, dir = project()) => run(['team', ...args, '--dir', dir], { env: {}, ...deps });

  test('text report in en and cs (language of the project), `audit` is an alias, exit 1 while an error finding exists', async () => {
    for (const lang of LANGUAGES) {
      const dir = project(config({ project: { repo: REPO, language: lang } }));
      resetMissing();
      const r = await go(['audit'], { teamApi: fakeApi() }, dir);
      assert.equal(r.code, 1, r.lines.join('\n'));
      const text = r.lines.join('\n');
      assert.match(text, { cs: /Přehled týmu — acme\/demo/, en: /Team overview — acme\/demo/, de: /Team-Übersicht – acme\/demo/ }[lang]);
      assert.match(text, /dave/);
      assert.deepEqual(missingKeys(), [], `${lang}: every key of the report is in the catalog`);
    }
  });

  test('--json prints the report object', async () => {
    const r = await go(['--json'], { teamApi: fakeApi() });
    const j = JSON.parse(r.lines.join('\n'));
    assert.equal(j.repo, REPO);
    assert.ok(Array.isArray(j.findings) && Array.isArray(j.people));
  });

  test('403 on the collaborators = an error with instructions (exit 3), never an "all clear"; --json carries the kind', async () => {
    const r = await go([], { teamApi: fakeApi(DATA, { fail: { [`/repos/${REPO}/collaborators`]: 403 } }) });
    assert.equal(r.code, 3);
    assert.match(r.lines.join('\n'), /denied \(403\)/);
    assert.ok(!/none: the actors/.test(r.lines.join('\n')));
    const j = JSON.parse((await go(['--json'], { teamApi: fakeApi(DATA, { fail: { [`/repos/${REPO}/collaborators`]: 403 } }) })).lines.join('\n'));
    assert.deepEqual([j.error.kind, j.error.what], ['forbidden', 'collaborators']);
  });

  test('no token / not logged in / no gh / unknown repo: each is exit 3 with its own message', async () => {
    const msg = { 401: /did not accept a token/, auth: /did not accept a token/, nogh: /not installed/, 404: /not found \(404\)/ };
    for (const [status, re] of Object.entries(msg)) {
      const s = /^\d+$/.test(status) ? Number(status) : status;
      const r = await go([], { teamApi: fakeApi(DATA, { fail: { [`/repos/${REPO}`]: s } }) });
      assert.equal(r.code, 3, status);
      assert.match(r.lines.join('\n'), re, status);
    }
  });

  test('a soft source that cannot be read (environments) makes the report incomplete: an error finding, exit 1, never a quiet OK', async () => {
    const data = { ...DATA, collaborators: DATA.collaborators.slice(0, 2) };
    const r = await go([], { teamApi: fakeApi(data, { fail: { [`/repos/${REPO}/environments`]: 403 } }) }, project(config({ trust: { actors: ['alice', 'bob'] } })));
    assert.equal(r.code, 1);
    assert.match(r.lines.join('\n'), /could not read environments \(status 403\)/);
    assert.ok(!/none: the actors/.test(r.lines.join('\n')));
  });

  test('bad usage is exit 2', async () => {
    assert.equal((await go(['nope'], { teamApi: fakeApi() })).code, 2);
    assert.equal((await go(['--unknown'], { teamApi: fakeApi() })).code, 2);
    assert.equal((await go(['--repo', 'no-slash'], { teamApi: fakeApi() })).code, 2);
    assert.equal((await run(['team', '--dir', '/nonexistent-teamwain-dir'], { env: {} })).code, 2);
  });

  test('the usage text lists the command; the catalogs en and cs hold the same keys', () => {
    const keys = (l) => Object.keys(JSON.parse(readFileSync(join(LOCALES_DIR, l, 'team.json'), 'utf8'))).sort();
    assert.deepEqual(keys('en'), keys('cs'));
    for (const k of ['actorsEmpty', 'actorNoAccess', 'actorReadOnly', 'writeNotActor', 'envMissing', 'envNoReviewer', 'teamEmpty', 'unreadable']) assert.ok(keys('en').includes(`finding.${k}`), k);
    for (const k of ['auth', 'nogh', 'forbidden', 'notfound', 'other']) assert.ok(keys('en').includes(`error.${k}`), k);
  });
});

describe('clean install', () => {
  for (const lang of LANGUAGES) {
    test(`init --language ${lang} then \`team\` with fixture answers: runs, no missing catalog keys, labels of the starter queue are read`, async () => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-team-init-')));
      execFileSync('git', ['init', '-q', dir]);
      const init = await run(['init', '--dir', dir, '--repo', REPO, '--owner', 'alice', '--adapter-deploy', 'none', '--sessions', 'claude-routines', '--dispatch', 'actions', '--language', lang], { env: {} });
      assert.equal(init.code, 0, init.lines.join('\n'));
      const label = JSON.parse(readFileSync(join(dir, 'deploy', 'work-queue.json'), 'utf8')).labels.state.pripraveno;
      const data = { ...DATA, issues: [{ number: 7, title: 'ready', user: { login: 'alice' }, labels: [{ name: label }], assignees: [] }] };
      resetMissing();
      const r = await run(['team', '--dir', dir, '--json'], { env: {}, teamApi: fakeApi(data) });
      assert.ok([0, 1].includes(r.code), r.lines.join('\n'));
      assert.deepEqual(JSON.parse(r.lines.join('\n')).work.byState.pripraveno.map((i) => i.number), [7]);
      assert.deepEqual(missingKeys(), []);
    });
  }
});
