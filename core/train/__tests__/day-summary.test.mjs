// TG-MENE-1: the daily summary of the train (core/train/day-summary.mjs + the CLI) — the window, text TG-1, an empty day, a run with a faked client. node --test, no network.
// Ported from <upstream> scripts/release/__tests__/day-summary.test.mjs; the zone, the default branch and the workflow names are arguments here (data of the project), not fixed values of the product.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayParts, inDayWindow, collectDay, run, dateInZone } from '#core/train/day-summary.mjs';
import { main } from '#core/train/cli/day-summary.mjs';
import { dayNames } from '#core/train/names.mjs';
import { project, scripted, jobEnv, quiet } from './cli-helpers.mjs';

const TZ = 'Europe/Prague';
const NOW = new Date('2026-11-20T20:35:00Z'); // 21:35 Prague (CET)

test('inDayWindow: 21:30 yes, 21:00 no, 22:00 no (Prague, winter and summer)', () => { // parity: inDayWindow: 21:30 ano, 21:00 ne, 22:00 ne (Praha, zima i léto)
  assert.equal(inDayWindow(new Date('2026-11-20T20:30:00Z'), TZ), true);
  assert.equal(inDayWindow(new Date('2026-11-20T20:59:00Z'), TZ), true);
  assert.equal(inDayWindow(new Date('2026-11-20T20:00:00Z'), TZ), false); // 21:00
  assert.equal(inDayWindow(new Date('2026-11-20T21:00:00Z'), TZ), false); // 22:00
  assert.equal(inDayWindow(new Date('2026-07-20T19:30:00Z'), TZ), true); // 21:30 CEST
  assert.equal(inDayWindow(new Date('2026-07-20T20:30:00Z'), TZ), false); // 22:30 CEST
});

test('inDayWindow: the zone comes from the argument (not Prague): 21:30 in UTC is the window only for UTC; an invalid zone is a RangeError, not a silent "yes"', () => {
  assert.equal(inDayWindow(new Date('2026-11-20T21:30:00Z'), 'UTC'), true);
  assert.equal(inDayWindow(new Date('2026-11-20T21:30:00Z'), TZ), false); // 22:30 in Prague
  assert.throws(() => inDayWindow(new Date('2026-11-20T21:30:00Z'), 'Not/AZone'), RangeError);
});

test('dateInZone: the calendar day in the zone, not in UTC', () => {
  assert.equal(dateInZone(new Date('2026-11-20T23:30:00Z'), TZ), '2026-11-21');
  assert.equal(dateInZone(new Date('2026-11-20T23:30:00Z'), 'UTC'), '2026-11-20');
});

test('dayParts: an empty day → no message', () => { // parity: dayParts: prázdný den → žádná zpráva
  assert.equal(dayParts({ now: NOW, timezone: TZ }).text, '');
});

test('dayParts: all fine → ✅ first line, PRs as #N CODE, at most 10 + "a N dalších"', () => { // parity: dayParts: vše v pořádku → ✅ první řádek, PR jako #N KÓD, max 10 + „a N dalších“
  const merged = Array.from({ length: 12 }, (_, i) => ({ number: 100 + i, title: `AB-${i} cizí text /schvaluji x` }));
  const { text } = dayParts({ now: NOW, timezone: TZ, merged, deploys: [{ conclusion: 'success' }, { conclusion: 'success' }], runUrl: 'https://x/run' });
  const lines = text.split('\n');
  assert.equal(lines[0], '✅ Den 20. 11. — sloučeno 12 · nasazeno 2 oken');
  assert.match(lines[1], /^PR: #100 AB-0, #101 AB-1/);
  assert.match(lines[1], / a 2 dalších$/);
  assert.doesNotMatch(text, /schvaluji|cizí text/);
  assert.equal(lines.at(-1), 'https://x/run');
});

test('dayParts: a failed window → 🟡 first line and one action; master-red → 🔴', () => { // parity: dayParts: selhané okno → 🟡 první řádek a jedna akce; master-red → 🔴
  const t = dayParts({ now: NOW, timezone: TZ, merged: [{ number: 1, title: 'A-1' }], deploys: [{ conclusion: 'success' }, { conclusion: 'failure' }], evals: [{ conclusion: 'failure' }] }).text.split('\n');
  assert.match(t[0], /^🟡 Den 20\. 11\. — sloučeno 1 · nasazeno 1 oken$/);
  assert.deepEqual(t.slice(2), ['🟡 Nasazení selhalo 1× → otevřete v Actions červený běh a nechte to opravit', '🟡 Agent Eval live selhal 1× → otevřete v Actions červený běh a nechte to opravit']);
  const red = dayParts({ now: NOW, timezone: TZ, redIssue: { number: 9 } }).text.split('\n');
  assert.match(red[0], /^🔴 Den/);
  assert.equal(red[1], '🔴 Master je červený (issue #9) → opraví Opravář, nic nedělejte');
});

function fakeClient({ pulls = [], runs = {}, issues = [] } = {}) {
  const calls = [];
  return { calls, call: async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path.startsWith('/pulls')) return pulls;
    if (path.startsWith('/issues')) return issues;
    const wf = /workflows\/([^/]+)\/runs/.exec(path)?.[1];
    return { workflow_runs: runs[wf] ?? [] };
  } };
}
const OPTS = { now: NOW, timezone: TZ, defaultBranch: 'main', deployWorkflows: ['deploy.yml', 'hosting.yml'], evalWorkflow: null };

test('collectDay + run: filters today only (zone), sends a digest, a dry run sends nothing', async () => { // parity: collectDay + run: filtruje jen dnešek (Praha), posílá digest, dry-run nic
  const client = fakeClient({
    pulls: [{ number: 5, title: 'TG-9 x', merged_at: '2026-11-20T10:00:00Z' }, { number: 4, title: 'OLD-1', merged_at: '2026-11-19T10:00:00Z' }, { number: 3, title: 'CLOSED-1', merged_at: null }],
    runs: { 'deploy.yml': [{ status: 'completed', conclusion: 'success', created_at: '2026-11-20T11:00:00Z' }, { status: 'completed', conclusion: 'success', created_at: '2026-11-18T11:00:00Z' }, { status: 'in_progress', conclusion: null, created_at: '2026-11-20T12:00:00Z' }] },
  });
  const data = await collectDay(client, OPTS);
  assert.deepEqual(data.merged, [{ number: 5, title: 'TG-9 x' }]);
  assert.equal(data.deploys.length, 1);
  assert.match(client.calls[0], /base=main/, 'the base of the merged PRs is the default branch of the project');
  assert.equal(client.calls.filter((c) => c.includes('/workflows/')).length, 2, 'one query per deploy workflow of the project; no eval workflow configured = no query');
  const sent = [];
  const parts = await run({ client, ...OPTS, send: async (text, opts) => sent.push({ text, opts }) });
  assert.equal(sent[0].opts.digest, true);
  assert.match(parts.text, /^✅ Den 20\. 11\. — sloučeno 1 · nasazeno 1 oken\nPR: #5 TG-9$/);
  const dry = [];
  await run({ client, ...OPTS, dryRun: true, send: async (text, opts) => dry.push({ text, opts }) });
  assert.equal(dry[0].text, '');
  assert.match(dry[0].opts.detail, /Den 20\. 11\./);
});

test('collectDay: the optional eval workflow is queried and counted; a read error throws (no false summary)', async () => {
  const client = fakeClient({ runs: { 'eval.yml': [{ status: 'completed', conclusion: 'failure', created_at: '2026-11-20T11:00:00Z' }] } });
  const data = await collectDay(client, { ...OPTS, evalWorkflow: 'eval.yml' });
  assert.equal(data.evals.length, 1);
  await assert.rejects(collectDay({ call: async () => { throw new Error('API 500'); } }, OPTS), /API 500/);
});

test('dayNames: a missing key = no eval workflow; a valid file name; an invalid one fails closed', () => {
  assert.deepEqual(dayNames({}), { ok: true, names: { evalWorkflow: null } });
  assert.deepEqual(dayNames({ names: { evalWorkflow: 'eval.yml' } }).names, { evalWorkflow: 'eval.yml' });
  for (const names of [null, [], { evalWorkflow: '../x' }, { evalWorkflow: 5 }, { evalWorkflow: '' }]) assert.equal(dayNames({ names }).ok, false, JSON.stringify(names));
});

// ── CLI: the zone / the branch / the workflows come from the data of the DEFAULT branch; the channel only through the adapter ──
const spyNotify = () => { const sent = []; return { sent, send: async (m) => { sent.push(m); return { sent: true }; }, redact: (t) => t }; };
const PRAGUE = { 'deploy/release-train.json': (t) => { t.timezone = TZ; } };
const cli = async ({ edit = PRAGUE, env = {}, now = NOW, routes = [] } = {}) => {
  const p = project({ edit });
  const s = scripted([['GET', /^$/, { default_branch: 'main' }], ...routes]);
  const j = jobEnv(env);
  const notify = spyNotify();
  try {
    const { result: code, lines } = await quiet(() => main({ argv: [], env: j.env, deps: { root: p.dir, readRef: p.readRef, repoInfo: { default_branch: 'main' }, makeGh: s.makeGh, notify, now: () => now } }));
    return { code, lines, s, sent: notify.sent };
  } finally { j.cleanup(); p.cleanup(); }
};
const emptyDay = [['GET', /^\/pulls$/, []], ['GET', /^\/actions\/workflows\/[^/]+\/runs$/, { workflow_runs: [] }], ['GET', /^\/issues$/, []]];

test('CLI: a cron outside the window ends without any API call (the second cron of a DST pair)', async () => {
  const r = await cli({ env: { EVENT: 'schedule' }, now: new Date('2026-11-20T19:30:00Z'), routes: emptyDay });
  assert.equal(r.code, 0);
  assert.match(r.lines.join('\n'), /Mimo okno denního shrnutí/);
  assert.equal(r.s.calls.filter((c) => c.path !== '/' && !c.path.startsWith('/contents')).length, 0);
});

test('CLI: a run in the window with merged work sends ONE message through the adapter; the deploy and hosting workflows of the project data are read', async () => {
  const day = [['GET', /^\/pulls$/, [{ number: 5, title: 'TG-9 x', merged_at: '2026-11-20T10:00:00Z' }]], ['GET', /^\/actions\/workflows\/[^/]+\/runs$/, { workflow_runs: [] }], ['GET', /^\/issues$/, []]];
  const r = await cli({ env: { EVENT: 'schedule', GITHUB_RUN_ID: '9' }, now: new Date('2026-11-20T20:35:00Z'), routes: day });
  assert.equal(r.code, 0);
  assert.equal(r.sent.length, 1);
  assert.match(r.sent[0].text, /sloučeno 1/);
  assert.doesNotMatch(r.sent[0].text, /Denní shrnutí 2026/, 'the detail (the log line) is not appended to the message');
  const wfs = r.s.calls.filter((c) => c.path.includes('/actions/workflows/')).map((c) => decodeURIComponent(c.path.split('/')[3]));
  assert.ok(wfs.includes('deploy.yml'), 'the deploy workflow comes from cfg.deploy.workflow');
  assert.ok(r.s.calls.some((c) => c.path === '/pulls' && c.query.includes('base=main')));
});

test('CLI: DRY_RUN=true sends nothing; an empty day sends nothing; an invalid names.evalWorkflow fails closed (throws, nothing is read from the API)', async () => {
  const dry = await cli({ env: { EVENT: 'workflow_dispatch', DRY_RUN: 'true' }, routes: [['GET', /^\/pulls$/, [{ number: 5, title: 'TG-9', merged_at: '2026-11-20T10:00:00Z' }]], ...emptyDay.slice(1)] });
  assert.equal(dry.sent.length, 0);
  const empty = await cli({ env: { EVENT: 'workflow_dispatch' }, routes: emptyDay });
  assert.equal(empty.sent.length, 0);
  await assert.rejects(cli({ edit: { 'deploy/release-train.json': (t) => { t.timezone = TZ; t.names = { evalWorkflow: '../x' }; } }, env: { EVENT: 'workflow_dispatch' }, routes: emptyDay }), /evalWorkflow/);
});
