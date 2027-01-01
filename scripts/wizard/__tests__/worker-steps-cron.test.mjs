// T92q (#1048): the regular check of the steps and the adding up after 12 months. The real SQL on SQLite, a made-up GitHub.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LABELS, STEPS_CALLS, readLabels, runStepsCron } from '../../../worker/src/steps-cron.mjs';
import { projectKey, runsKey } from '../../../worker/src/steps.mjs';
import { weekOf } from '../../../worker/src/steps-time.mjs';
import { SUBREQUEST_BUDGET } from '../../../worker/src/tick-cron.mjs';
import { TOKENS } from '../../../core/protocol/tokens.mjs';
import { DEFAULT_LABELS } from '../../../adapters/sessions-github-events/lib/triggers.mjs';
import { fakeKv, makeEnv } from './worker-harness.mjs';
import { DAY, NOW, stepsDatabase } from './worker-steps-helpers.mjs';

const iso = (ms) => new Date(ms).toISOString();
const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const given = (label, at, number = 1) => ({ event: 'labeled', created_at: at, label: { name: label }, issue: { number, title: 'Tajny text', body: 'Tajny text', user: { login: 'alice' } } });

function world({ events = [], runs = [], installed = true, env = {} } = {}) {
  const d = stepsDatabase(), kv = fakeKv(), calls = [], lines = [];
  // GitHub numbers the runs in the order in which they start
  const gh = { events, installed, status: 200, set runs(list) { this.list = list.map((r) => ({ id: Date.parse(r.created_at) / 1000, ...r })); }, get runs() { return this.list; } }; gh.runs = runs;
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, query: u.searchParams, body: init.body });
    if (u.pathname.endsWith('/installation')) return gh.installed ? json(200, { id: 77 }) : json(404, {});
    if (u.pathname.endsWith('/access_tokens')) return json(201, { token: `ghs_${'I'.repeat(36)}` });
    if (u.pathname.endsWith('/issues/events')) return json(gh.status, gh.events);
    if (u.pathname.endsWith('/actions/workflows/deploy-pages.yml/runs')) {
      const since = u.searchParams.get('created').slice(2);
      return json(200, { workflow_runs: gh.runs.filter((r) => Date.parse(r.created_at) >= Date.parse(since) && [null, r.event].includes(u.searchParams.get('event'))) });
    }
    const job = /\/actions\/runs\/(\d+)\/jobs$/.exec(u.pathname);
    if (job) { const r = gh.runs.find((x) => x.id === Number(job[1])); return r ? json(200, { jobs: [{ name: 'build', conclusion: 'success' }, { name: 'deploy', conclusion: r.published === false ? 'skipped' : 'success' }] }) : json(404, {}); }
    return json(500, {});
  };
  const vars = makeEnv({ INVITES: 'on', INVITES_DB: d.db, ...env });
  const person = async (uid, project = `alice/tajny-${uid}`, at = NOW - DAY, email = undefined) => {
    const { id } = d.invite({ uid, at, email });
    d.sqlite.prepare("INSERT INTO steps (invitation_id, step, reached_at, app, ai) VALUES (?, 'project', ?, 'web', 'claude')").run(id, iso(at));
    if (project) await kv.put(projectKey(id), project);
    return id;
  };
  const run = (now = NOW) => runStepsCron({ fetch, kv, env: vars, now, sink: { log: (l) => lines.push(l) } });
  /** One check lists the runs, the next one asks what the first of them did. */
  const twice = async (now = NOW) => { await run(now); await run(now + 60_000); };
  const at = (id) => Object.fromEntries(d.steps(id).filter((s) => s.reached_at).map((s) => [s.step, s.reached_at]));
  const weeks = () => d.sqlite.prepare('SELECT week, approved, returned FROM weekly_changes ORDER BY week').all().map((r) => ({ ...r }));
  return { ...d, kv, calls, lines, gh, person, run, twice, at, weeks, env: vars };
}
const WAY = [given('prompt:merged', '2026-12-24T12:00:00Z'), given('Prompt:Review', '2026-12-24T11:00:00Z'), given('prompt:running', '2026-12-24T10:00:00Z'), given('teamwain:idea', '2026-12-24T09:00:00Z')];

describe('steps: the regular check', () => {
  test('labels and runs give the first draft, approval and deployment at the time they happened', async () => {
    const push = (at) => ({ event: 'push', created_at: at });
    const w = world({ events: WAY, runs: [push('2026-12-24T14:00:00Z'), push('2026-12-24T11:58:00Z'), { event: 'workflow_run', created_at: '2026-12-24T11:55:00Z' }, push('2026-12-24T08:00:00Z')] });
    const id = await w.person(1);
    await w.twice();
    assert.deepEqual(w.at(id), { project: iso(NOW - DAY), idea: '2026-12-24T09:00:00.000Z', ai: '2026-12-24T10:00:00.000Z', draft: '2026-12-24T11:00:00.000Z', approval: '2026-12-24T12:00:00.000Z', deploy: '2026-12-24T11:58:00.000Z' });
    assert.deepEqual(JSON.parse(w.calls[1].body), { repositories: ['tajny-1'], permissions: { issues: 'read', actions: 'read' } }, 'only that project and only reading');
    w.checkColumns();
    assert.deepEqual(w.lines, []);
    await w.run(NOW + 900_000);
    assert.ok(!w.kv.store.has(runsKey(id)));
    assert.equal(w.calls.filter((c) => c.path.endsWith('/runs')).length, 1, 'a known deployment is not asked again');
  });

  test('a page published before the first approval is not a deployment', async () => {
    const w = world({ events: WAY.slice(1), runs: [{ event: 'push', created_at: '2026-12-24T09:00:00Z' }] });
    const id = await w.person(1);
    await w.run();
    assert.equal(w.at(id).deploy, undefined);
    w.gh.events = WAY;
    await w.twice();
    assert.equal(w.at(id).deploy, undefined);
  });

  test('an approval from the overview publishes by a dispatch: it is the first deployment, a dispatch before the approval is not', async () => {
    const dispatch = (at) => ({ event: 'workflow_dispatch', created_at: at });
    const w = world({ events: WAY, runs: [dispatch('2026-12-24T09:00:00Z')] });
    const id = await w.person(1);
    await w.twice();
    assert.deepEqual([w.at(id).approval, w.at(id).deploy], ['2026-12-24T12:00:00.000Z', undefined], 'started by the installation');
    w.gh.runs = [dispatch('2026-12-24T12:00:30Z'), { event: 'workflow_run', created_at: '2026-12-24T12:00:10Z' }, dispatch('2026-12-24T09:00:00Z')];
    await w.twice(NOW + 900_000);
    assert.equal(w.at(id).deploy, '2026-12-24T12:00:30.000Z');
  });

  test('T92v: a preview of the change is not the first deployment, however close to the approval; the published change is', async () => {
    const run = (event, at, sha) => ({ event, created_at: at, head_sha: sha });
    const preview = run('workflow_dispatch', '2026-12-24T11:55:00Z', 'old'), site = run('push', '2026-12-10T09:00:00Z', 'old'), live = run('push', '2026-12-24T12:00:20Z', 'new');
    for (const kind of ['workflow_run', 'schedule', 'pull_request']) { // the site went out only by a run of another kind
      const w = world({ events: WAY, runs: [preview, { ...site, event: kind }] }); const id = await w.person(1); await w.twice(); assert.deepEqual([w.at(id).approval, w.at(id).deploy], ['2026-12-24T12:00:00.000Z', undefined], kind);
    }
    const w = world({ events: WAY, runs: [preview, site] }); const id = await w.person(1);
    await w.twice(); assert.deepEqual([w.at(id).approval, w.at(id).deploy], ['2026-12-24T12:00:00.000Z', undefined]);
    w.gh.runs = [live, run('push', '2026-12-24T13:00:00Z', 'next'), preview, site]; await w.twice(NOW + 900_000);
    assert.equal(w.at(id).deploy, '2026-12-24T12:00:20.000Z');
    const back = Date.parse(w.calls.find((c) => c.path.endsWith('/runs')).query.get('created').slice(2)); assert.ok(back <= Date.parse('2026-11-25T12:00:00Z'), 'a site published weeks ago is seen');
  });

  test('T92v: a green run that only saved the app as a file is no deployment; the first run that really published is, within the calls', async () => {
    const run = (at, more) => ({ event: 'push', created_at: at, head_sha: at, ...more });
    const saved = [run('2026-12-24T13:00:00Z', { published: false }), run('2026-12-24T12:00:20Z', { published: false })];
    const w = world({ events: WAY, runs: saved }); const id = await w.person(1);
    let step = 0; const visits = async (n) => { for (let i = 0; i < n; i += 1) { w.calls.length = 0; await w.run(NOW + (step += 1) * 900_000); assert.ok(w.calls.length <= STEPS_CALLS, `${w.calls.length}`); } };
    await visits(5);
    assert.deepEqual([w.at(id).approval, w.at(id).deploy], ['2026-12-24T12:00:00.000Z', undefined]);
    assert.ok(!w.calls.some((c) => c.path.endsWith('/jobs')), 'a run is asked once, not again and again');
    w.gh.runs = [run('2026-12-24T16:00:00Z'), run('2026-12-24T15:00:00Z'), run('2026-12-24T14:00:00Z', { published: false }), ...saved];
    await visits(1); w.gh.runs = w.gh.runs.filter((r) => r.created_at !== '2026-12-24T14:00:00Z'); // deleted in between: the others go on
    await visits(2);
    assert.deepEqual([w.at(id).deploy, w.lines], ['2026-12-24T15:00:00.000Z', []]);
  });

  test('T92v: another project of the same person starts from the beginning', async () => {
    const run = (at, more) => ({ event: 'push', created_at: at, head_sha: at, ...more });
    const w = world({ events: WAY, runs: [run('2026-12-24T13:00:00Z', { published: false })] }); const id = await w.person(1);
    await w.twice(); await w.kv.put(projectKey(id), 'alice/other');
    assert.match(w.kv.store.get(runsKey(id)).value ?? w.kv.store.get(runsKey(id)), /tajny-1/);
    w.gh.runs = []; await w.run(NOW + 600_000); assert.ok(!w.kv.store.has(runsKey(id)), 'the name of the old project is gone although the new one has no run yet');
    w.gh.runs = [run('2026-12-24T12:00:30Z')]; await w.twice(NOW + 900_000);
    assert.equal(w.at(id).deploy, '2026-12-24T12:00:30.000Z');
  });

  test('changes of a week: one merged change counts once, every return counts; a shorter list later takes nothing away', async () => {
    const events = [given('needs-fix', '2026-12-24T10:00:00Z', 4), given('ship-blocked', '2026-12-23T10:00:00Z', 4), given('prompt:slouceno', '2026-12-22T11:00:00Z', 3), given('prompt:slouceno', '2026-12-22T10:00:00Z', 3), given('prompt:slouceno', '2026-12-20T23:59:59Z', 2),
      { ...given('needs-fix', '2026-12-24T10:00:00Z'), event: 'unlabeled' }];
    const w = world({ events });
    await w.person(1);
    await w.run();
    const both = [{ week: '2026-12-14', approved: 1, returned: 0 }, { week: '2026-12-21', approved: 1, returned: 2 }];
    assert.deepEqual(w.weeks(), both);
    w.gh.events = events.slice(0, 1);
    await w.run();
    assert.deepEqual(w.weeks(), both);
    w.checkColumns();
    assert.deepEqual(['2026-12-21T00:00:00Z', '2026-12-27T23:59:59Z', '2026-12-28T00:00:00Z'].map(weekOf), ['2026-12-21', '2026-12-21', '2026-12-28']);
    assert.ok(readLabels(Array.from({ length: 30 }, (_, i) => given('needs-fix', iso(NOW - i * 7 * DAY))).map((e) => ({ label: e.label.name, at: e.created_at, number: 1 }))).weeks.length <= 8);
  });

  test('one person in a run, in turns, within the calls that the tick leaves', async () => {
    const w = world({ events: WAY });
    for (const uid of [1, 2, 3]) await w.person(uid);
    const seen = [];
    for (let i = 0; i < 6; i += 1) { w.calls.length = 0; await w.run(NOW + i * 900_000); assert.ok(w.calls.length <= STEPS_CALLS); seen.push(w.calls[0].path); }
    assert.equal(new Set(seen.slice(0, 3)).size, 3);
    assert.deepEqual(seen.slice(3), seen.slice(0, 3));
    assert.ok(SUBREQUEST_BUDGET + STEPS_CALLS <= 50, 'Cloudflare allows 50 for both');
  });

  test('who is not asked about: switched off, no project, withdrawn, after 12 months', async () => {
    for (const INVITES of [undefined, 'off']) { const w = world({ env: { INVITES } }); await w.person(1); await w.run(); assert.deepEqual(w.calls, []); assert.equal(w.kv.store.size, 1); }
    const w = world();
    await w.person(1, null);
    w.sqlite.prepare('UPDATE invitations SET revoked_at = ? WHERE id = ?').run(iso(NOW), await w.person(2));
    await w.person(3, 'alice/old', NOW - 366 * DAY);
    for (let i = 0; i < 3; i += 1) await w.run();
    assert.deepEqual(w.calls, []);
  });

  test('GitHub or the database does not answer: one line with fixed words, nothing thrown, the next person comes', async () => {
    const w = world({ events: WAY }); w.gh.status = 500;
    await w.person(1); await w.person(2);
    await w.run(); await w.run(NOW + 900_000);
    assert.equal(new Set(w.calls.filter((c) => c.path.endsWith('/installation')).map((c) => c.path)).size, 2);
    w.db.breakSteps = 'throw';
    await w.run();
    assert.deepEqual(w.lines.map((l) => { const { evt, code, status } = JSON.parse(l); return [evt, code, status]; }), [['steps-check-failed', 'issue-events', 500], ['steps-check-failed', 'issue-events', 500], ['steps-total-failed', undefined, undefined], ['steps-check-failed', undefined, undefined]]);
    assert.doesNotMatch(w.lines.join('\n'), /tajny|alice|secret detail/i);
  });

  test('the labels are the ones the projects use', () => {
    for (const [step, id] of [['draft', 'label.review'], ['approval', 'label.slouceno']]) assert.deepEqual([...LABELS[step]].sort(), [...new Set(Object.values(TOKENS[id]))].sort(), id);
    for (const label of Object.values(TOKENS['label.bezi'])) assert.ok(LABELS.ai.includes(label));
    const train = JSON.parse(readFileSync(new URL('../../../templates/starter/release-train.json', import.meta.url), 'utf8'));
    assert.deepEqual([...LABELS.returned].sort(), [DEFAULT_LABELS.opravar, train.labels.blocked].sort());
  });
});

describe('steps: 12 months', () => {
  test('the rows of a person are added up and deleted, those of a younger one stay', async () => {
    const w = world();
    const old = [await w.person(1, 'alice/a', NOW - 366 * DAY), await w.person(2, 'alice/b', NOW - 400 * DAY)], young = await w.person(3, 'alice/c', NOW - 364 * DAY);
    for (const id of [...old, young]) {
      w.sqlite.prepare("INSERT INTO steps (invitation_id, step, error) VALUES (?, 'ai', 'other')").run(id);
      w.sqlite.prepare("INSERT INTO steps (invitation_id, step, reached_at) VALUES (?, 'signin', ?)").run(id, iso(NOW));
      w.sqlite.prepare("INSERT INTO weekly_changes VALUES (?, '2026-01-05', 2, 1)").run(id);
    }
    for (let i = 0; i < 3; i += 1) await w.run();
    assert.deepEqual(old.map((id) => w.steps(id)), [[], []]);
    assert.equal(w.steps(young).length, 3);
    const rows = (sql) => w.sqlite.prepare(sql).all().map((r) => Object.values(r));
    assert.deepEqual(rows('SELECT step, app, ai, people FROM step_totals ORDER BY step'), [['project', 'web', 'claude', 2], ['signin', 'web', 'claude', 2]], 'an error is not a reached step');
    assert.deepEqual(rows('SELECT week, approved, returned FROM weekly_totals'), [['2026-01-05', 4, 2]]);
    assert.deepEqual(w.weeks(), [{ week: '2026-01-05', approved: 2, returned: 1 }, { week: '2026-12-21', approved: 0, returned: 0 }], 'the row of the younger one, and that its check of this week succeeded');
    for (const id of old) assert.ok(!w.kv.store.has(projectKey(id)));
    w.checkColumns();
  });

  test('T92v: it goes on with the invitations switched off; without a database nothing is done', async () => {
    for (const INVITES of [undefined, 'off']) {
      const w = world({ env: { INVITES } }); const old = await w.person(1, 'alice/a', NOW - 366 * DAY), young = await w.person(2, 'alice/b');
      await w.run(); await w.run();
      assert.deepEqual([w.steps(old).length, w.steps(young).length, w.sqlite.prepare('SELECT people FROM step_totals').get().people, w.calls, w.lines], [0, 1, 1, [], []]);
    }
    const w = world({ env: { INVITES_DB: undefined } }); await w.person(1, 'alice/a', NOW - 366 * DAY); await w.run(); assert.deepEqual([w.db.asked, w.lines], [0, []]);
  });

  test('T92v: invited again after the first invitation was taken back = one person, also in the sums', async () => {
    const w = world(); const email = 'jana@example.com';
    const first = await w.person(1, 'alice/a', NOW - 400 * DAY, email);
    w.sqlite.prepare('UPDATE invitations SET revoked_at = ? WHERE id = ?').run(iso(NOW - 390 * DAY), first);
    const second = await w.person(1, 'alice/a', NOW - 380 * DAY, email);
    w.sqlite.prepare("INSERT INTO steps (invitation_id, step, reached_at) VALUES (?, 'signin', ?)").run(first, iso(NOW - 399 * DAY)); // only the first one has it
    await w.person(2, 'alice/c', NOW - 370 * DAY);
    for (let i = 0; i < 4; i += 1) await w.run();
    assert.deepEqual([w.steps(first), w.steps(second)], [[], []]);
    assert.deepEqual(w.sqlite.prepare('SELECT step, SUM(people) AS n FROM step_totals GROUP BY step ORDER BY step').all().map((r) => [r.step, r.n]), [['project', 2], ['signin', 1]]);
  });

  test('a failure in the middle loses and doubles nothing', async () => {
    const w = world(); const id = await w.person(1, 'alice/a', NOW - 366 * DAY);
    w.sqlite.exec("CREATE TRIGGER stop BEFORE DELETE ON steps BEGIN SELECT RAISE(ABORT, 'no'); END");
    await w.run();
    assert.deepEqual([w.steps(id).length, w.sqlite.prepare('SELECT * FROM step_totals').all().length], [1, 0]);
    w.sqlite.exec('DROP TRIGGER stop');
    await w.run();
    assert.deepEqual([w.steps(id).length, w.sqlite.prepare('SELECT people FROM step_totals').get().people], [0, 1]);
  });
});

describe('T92v: the name of a project without an invitation', () => {
  test('taken back or deleted: gone at the next run, also with the invitations switched off and over more pages; a valid one and other values stay', async () => {
    for (const INVITES of ['on', 'off']) {
      const w = world({ env: { INVITES } }); w.kv.page = 2; const ids = []; for (let uid = 1; uid <= 7; uid += 1) ids.push(await w.person(uid));
      await w.kv.put('session:x', 'other'); await w.kv.put(runsKey(ids[0]), '{"project":"alice/tajny-1"}');
      w.sqlite.prepare('UPDATE invitations SET revoked_at = ? WHERE id IN (?, ?)').run(iso(NOW), ids[0], ids[5]);
      w.sqlite.prepare('DELETE FROM steps WHERE invitation_id = ?').run(ids[3]); w.sqlite.prepare('DELETE FROM invitations WHERE id = ?').run(ids[3]);
      await w.run();
      assert.deepEqual([...w.kv.store.keys()].sort(), ['session:x', ...[1, 2, 4, 6].map((i) => projectKey(ids[i]))].sort(), INVITES);
      assert.deepEqual(w.lines, []);
    }
  });
  test('at most 20 names go in one run, the next one takes the rest', async () => {
    const w = world({ env: { INVITES: 'off' } }); for (let i = 0; i < 45; i += 1) await w.kv.put(projectKey(`gone-${String(i).padStart(2, '0')}`), 'alice/x');
    const left = []; for (let i = 0; i < 3; i += 1) { await w.run(); left.push(w.kv.store.size); } assert.deepEqual(left, [25, 5, 0]);
  });
  test('the store or the database does not answer: one line with fixed words, no name is deleted', async () => {
    const w = world({ env: { INVITES: 'off' } }); await w.person(1); const { prepare } = w.db;
    w.db.prepare = (sql) => { if (sql.includes('json_each')) throw new Error('D1_ERROR: tajny'); return prepare(sql); }; await w.run();
    w.db.prepare = prepare; w.kv.list = async () => { throw new Error('KV tajny'); }; await w.run();
    assert.deepEqual(w.lines.map((l) => JSON.parse(l).evt), ['steps-forget-failed', 'steps-forget-failed']); assert.doesNotMatch(w.lines.join(), /tajny/); assert.equal(w.kv.store.size, 1);
  });
});
