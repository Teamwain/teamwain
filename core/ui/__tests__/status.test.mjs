// T10e (#259): status.json = a closed schema, built from the checklist and the human sentences (#257). OFFLINE (fake gh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { runSetup } from '#core/setup/run.mjs';
import { ghApi } from '#core/setup/steps/exec.mjs';
import { loadProject } from '#core/init/project.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from '#core/setup/__tests__/fake-gh.mjs';
import { MAX_ACTIVITY, buildStatus, dashboardUrl, httpsUrl, pagesUrl, validateStatus } from '../status.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { render } from '../render.mjs';
import { qrSvg } from '../qr.mjs';
import { sampleStatus } from './fixture.mjs';

async function installed() {
  const dir = project();
  const f = fakeGithub();
  const github = { exec: f.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE };
  await runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github });
  return dir;
}
const NOW = new Date('2026-12-13T17:30:00Z');
const label = (name) => ({ name });
/** fake gh + the open pull requests / extra issues the dashboard lists */
function apiFor(f, { prs = [], issues = [] } = {}) {
  return async (m, p, b) => {
    if (m === 'GET' && p.startsWith('/repos/acme/demo/pulls?')) return prs;
    if (m === 'GET' && p.startsWith('/repos/acme/demo/issues?state=open')) return issues;
    return ghApi(f.exec, m, p, b);
  };
}

test('sample status.json is valid; every kind of extra or wrong field is a problem', () => {
  assert.deepEqual(validateStatus(sampleStatus()), []);
  const bad = (fn) => { const s = sampleStatus(); fn(s); return validateStatus(s); };
  assert.match(bad((s) => { s.owner = 'someone'; }).join(), /unknown field owner/);
  assert.match(bad((s) => { s.items[0].login = 'someone'; }).join(), /unknown field login/);
  assert.match(bad((s) => { s.activity[0].title = 'Secret plan'; }).join(), /unknown field title/);
  assert.match(bad((s) => { s.activity[0].text.en.extra = 'x'; }).join(), /unknown field extra/);
  assert.match(bad((s) => { s.items[0].state = 'ok'; }).join(), /state/);
  assert.match(bad((s) => { s.items[1].url = 'http://x.example'; }).join(), /url/);
  assert.match(bad((s) => { s.items[0].text.cs = undefined; }).join(), /text\.cs/);
  assert.match(bad((s) => { s.v = 2; }).join(), /v: must be 1/);
  assert.match(bad((s) => { s.items.length = 0; s.items.push(...Array(41).fill(sampleStatus().items[0])); }).join(), /at most 40/);
});

test('T10l (#292): extraUrl is optional (an older document stays valid), must be https, and is drawn as a second link in both languages', () => {
  assert.deepEqual(validateStatus(sampleStatus()), []); // no extraUrl anywhere
  const withExtra = (v) => { const s = sampleStatus(); s.items[1].extraUrl = v; return s; }; // items[1] = an undone item (a done one shows no buttons)
  assert.deepEqual(validateStatus(withExtra('https://github.com/acme/demo/blob/HEAD/.teamwain/routines-setup.md')), []);
  assert.deepEqual(validateStatus(withExtra(null)), []);
  assert.match(validateStatus(withExtra('http://x.example')).join(), /extraUrl/);
  const html = (v, l) => render(withExtra(v), l);
  assert.match(html('https://github.com/acme/demo/blob/HEAD/.teamwain/routines-setup.md', 'en'), /href="https:\/\/github\.com\/acme\/demo\/blob\/HEAD\/\.teamwain\/routines-setup\.md"[^>]*>Open the Routines package/);
  assert.match(html('https://github.com/acme/demo/blob/HEAD/.teamwain/routines-setup.md', 'cs'), /Otevřít balíček Routines/);
  assert.doesNotMatch(html(null, 'en'), /Routines package/);
});

test('a document with something that looks like a token or a key is refused, whatever the field', () => {
  for (const secret of ['ghp_abcdefghijklmnop1234', 'github_pat_11ABCDEFG_abcdefgh', 'sk-ant-api03-xyz', 'trig_01CCd6FhBMdbo3dF2Ya7N7KM', ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')]) {
    const s = sampleStatus();
    s.items[0].text.en.why = `leaked ${secret}`;
    assert.match(validateStatus(s).join(), /token or a key/, secret);
  }
});

test('Pages addresses: lower-case owner, the root for owner.github.io, nothing for a bad repo', () => {
  assert.equal(pagesUrl('Acme/Demo'), 'https://acme.github.io/Demo/');
  assert.equal(dashboardUrl('acme/demo'), 'https://acme.github.io/demo/teamwain/');
  assert.equal(pagesUrl('acme/acme.github.io'), 'https://acme.github.io/');
  assert.equal(pagesUrl('not a repo'), null);
  assert.equal(httpsUrl('http://a.example'), null);
  assert.equal(httpsUrl('https://u:p@a.example'), null);
  assert.equal(httpsUrl('https://a.example/#x'), null);
});

test('buildStatus from an installed project: valid, both languages, items of the checklist, nothing outside the schema', async () => {
  const dir = await installed();
  const f = fakeGithub();
  const p = loadProject(dir);
  const s = await buildStatus({ api: apiFor(f), config: p.config, releaseTrain: p.releaseTrain, root: dir, limited: true, source: 'workflow', now: NOW });
  assert.deepEqual(validateStatus(s), []);
  assert.equal(s.generatedAt, '2026-12-13T17:30:00.000Z');
  assert.equal(s.source, 'workflow');
  assert.ok(s.items.length >= 5);
  for (const i of s.items) { assert.ok(i.text.en.what && i.text.cs.what, i.id); assert.notEqual(i.text.en.what, i.text.cs.what, i.id); }
  assert.equal(s.progress.total, s.items.filter((i) => !i.optional).length);
  // the token of a workflow cannot see environments, secrets, rulesets, admin rights: ⚠️, never a false ✅
  for (const id of ['step-environments', 'step-ruleset', 'github-admin', 'approvers']) assert.equal(s.items.find((i) => i.id === id)?.state, 'unknown', id);
  // the keys of the document are exactly the schema, and nothing of the secret leaks
  assert.deepEqual(Object.keys(s).sort(), ['activity', 'advisor', 'ai', 'app', 'costs', 'generatedAt', 'help', 'items', 'language', 'progress', 'pulpit', 'secrets', 'source', 'undo', 'v']);
  assert.match(s.advisor.url, /^https:\/\/github\.com\/[^/]+\/teamwain\/blob\/v[^/]+\/templates\/advisor\/prompt\.(en|cs|de)\.md$/); // T14l (#341): the project has no `app` section
  assert.ok(!JSON.stringify(s).includes(SECRET));
  assert.match(render(s, 'cs'), /Hotovo \d+ z \d+/);
});

test('T35k (#1169): a task in the shared queue says it waits for its turn, in every language of the overview', async () => {
  const dir = await installed();
  const p = loadProject(dir), number = 21;
  const api = apiFor(fakeGithub(), { issues: [{ number, html_url: `https://github.com/acme/demo/issues/${number}`, labels: [label('prompt'), label('prompt:queued')] }], prs: [] });
  const s = await buildStatus({ api, config: p.config, releaseTrain: p.releaseTrain, root: dir, limited: true, source: 'workflow', now: NOW });
  assert.deepEqual(s.activity.map((a) => [a.number, a.status]), [[number, 'queued']]);
  assert.deepEqual(['cs', 'en', 'de'].map((l) => s.activity[0].text[l].text.split(' – ')[0]), ['Čeká na řadu', 'Waiting for its turn', 'Wartet, bis es an der Reihe ist']);
  assert.match(render(s, 'cs'), /Čeká na řadu/);
});

test('the sentences about the work come from #257 and carry no title of an issue and no login', async () => {
  const dir = await installed();
  const f = fakeGithub();
  const p = loadProject(dir);
  const api = apiFor(f, {
    issues: [{ number: 21, html_url: 'https://github.com/acme/demo/issues/21', title: 'Top secret product plan', user: { login: 'someone-private' }, labels: [label('prompt'), label('prompt:bezi')] }, { number: 22, html_url: 'https://github.com/acme/demo/issues/22', title: 'No label of the queue', labels: [label('prompt')] }],
    prs: [{ number: 30, html_url: 'https://github.com/acme/demo/pull/30', title: 'Another secret', user: { login: 'someone-private' }, labels: [label('prompt:review')] }, { number: 31, html_url: 'https://github.com/acme/demo/pull/31', labels: [] }],
  });
  const s = await buildStatus({ api, config: p.config, releaseTrain: p.releaseTrain, root: dir, limited: true, source: 'workflow', now: NOW });
  assert.deepEqual(s.activity.map((a) => [a.kind, a.number, a.status]), [['pr', 30, 'review'], ['issue', 21, 'running']]); // not in the queue = not listed
  assert.match(s.activity[0].text.cs.text, /schválení/);
  assert.match(s.activity[1].text.en.text, /AI is working/);
  const json = JSON.stringify(s);
  assert.ok(!/someone-private|Top secret product|Another secret|No label of the queue/i.test(json));
});

test('at most MAX_ACTIVITY entries; a gh that cannot list issues leaves the checklist and an empty activity (never a failed status)', async () => {
  const dir = await installed();
  const f = fakeGithub();
  const p = loadProject(dir);
  const many = Array.from({ length: 25 }, (_, i) => ({ number: i + 1, html_url: `https://github.com/acme/demo/issues/${i + 1}`, labels: [label('prompt:pripraveno')] }));
  const s = await buildStatus({ api: apiFor(f, { issues: many }), config: p.config, releaseTrain: p.releaseTrain, root: dir, limited: true, source: 'local', now: NOW });
  assert.equal(s.activity.length, MAX_ACTIVITY);
  assert.equal(s.source, 'local');
  const refuse = async (m, path, b) => { if (/\/(issues|pulls)\?state=open/.test(path)) { const e = new Error('403'); e.status = 403; throw e; } return ghApi(f.exec, m, path, b); };
  const s2 = await buildStatus({ api: refuse, config: p.config, releaseTrain: p.releaseTrain, root: dir, limited: true, source: 'workflow', now: NOW });
  assert.deepEqual(s2.activity, []);
  assert.deepEqual(validateStatus(s2), []);
});

test('the link to the app exists only for the deploy adapter pages', async () => {
  const dir = await installed();
  const f = fakeGithub();
  const p = loadProject(dir);
  const none = await buildStatus({ api: apiFor(f), config: p.config, releaseTrain: p.releaseTrain, root: dir, source: 'workflow', now: NOW });
  assert.equal(none.app.url, null);
  assert.equal(none.app.qrSvg, null); // T48b (#546): no address, no code
  const config = { ...p.config, adapters: { ...p.config.adapters, deploy: 'pages' } };
  const pages = await buildStatus({ api: apiFor(f), config, releaseTrain: p.releaseTrain, root: dir, source: 'workflow', now: NOW });
  assert.equal(pages.app.url, 'https://acme.github.io/demo/');
  assert.equal(qrSvg(pages.app.url), pages.app.qrSvg); // T48b: the code of exactly this address
  assert.deepEqual(validateStatus(pages), []);
  for (const bad of ['<svg onload=alert(1)>', `${pages.app.qrSvg.slice(0, -6)}<script>x</script></svg>`, 42]) assert.ok(validateStatus({ ...pages, app: { ...pages.app, qrSvg: bad } }).some((p) => p.startsWith('app.qrSvg')), String(bad));
  const { qrSvg: _omit, ...older } = pages.app; // an older document without the key stays valid
  assert.deepEqual(validateStatus({ ...pages, app: older }), []);
});

test('T10f (#260): secrets = NAMES of the variables of the enabled roles for claude-routines, null otherwise; help link; cost links; no id and no token anywhere', async () => {
  const dir = await installed();
  const f = fakeGithub();
  const p = loadProject(dir);
  const config = { ...p.config, adapters: { ...p.config.adapters, sessions: 'claude-routines' } };
  const s = await buildStatus({ api: apiFor(f), config, releaseTrain: p.releaseTrain, root: dir, source: 'workflow', now: NOW });
  assert.deepEqual(validateStatus(s), []);
  assert.equal(s.secrets.name, 'TEAMWAIN_DISPATCH_ENV');
  assert.ok(s.secrets.roles.length >= 1);
  for (const r of s.secrets.roles) { assert.equal(r.idName, `ROUTINE_${r.role.toUpperCase().replaceAll('-', '_')}_ID`); assert.equal(r.tokenName, `ROUTINE_${r.role.toUpperCase().replaceAll('-', '_')}_TOKEN`); }
  assert.match(s.help.url, /^https:\/\/github\.com\/acme\/demo\/issues\/new\?(template=help\.yml|title=)/);
  assert.match(s.costs.github, /^https:\/\//);
  assert.ok(!JSON.stringify(s).includes(SECRET));
  const none = await buildStatus({ api: apiFor(f), config: { ...p.config, adapters: { ...p.config.adapters, sessions: 'none' } }, releaseTrain: p.releaseTrain, root: dir, source: 'workflow', now: NOW });
  assert.equal(none.secrets, null);
});

test('T10l (#292): buildStatus carries the extraUrl of the beginner Routines item (the package) and of the lock (T88d: the file), the other items have none', async () => {
  const dir = await installed();
  const f = fakeGithub();
  const p = loadProject(dir);
  const config = { ...p.config, workflows: { ...p.config.workflows, repoRef: BEGINNER.repoRef }, adapters: { ...p.config.adapters, sessions: 'claude-routines' } };
  const s = await buildStatus({ api: apiFor(f), config, releaseTrain: p.releaseTrain, root: dir, source: 'workflow', now: NOW });
  assert.deepEqual(validateStatus(s), []);
  assert.equal(s.items.find((i) => i.id === 'routines')?.extraUrl, 'https://github.com/acme/demo/blob/HEAD/.teamwain/routines-setup.md');
  assert.ok(s.items.filter((i) => !['routines', 'step-ruleset'].includes(i.id)).every((i) => !('extraUrl' in i)));
});

test('T12b (#266): undo = a link to the run page of the workflow when the project has undo.yml, else null; an older document without it is still valid; a bad url is refused', async () => {
  const dir = await installed();
  const f = fakeGithub();
  const p = loadProject(dir);
  const s = await buildStatus({ api: apiFor(f), config: p.config, releaseTrain: p.releaseTrain, root: dir, source: 'workflow', now: NOW });
  assert.deepEqual(s.undo, { url: 'https://github.com/acme/demo/actions/workflows/undo.yml' });
  assert.ok(!JSON.stringify(s.undo).includes('token'));
  rmSync(join(dir, '.github/workflows/undo.yml'));
  const none = await buildStatus({ api: apiFor(f), config: p.config, releaseTrain: p.releaseTrain, root: dir, source: 'workflow', now: NOW });
  assert.equal(none.undo, null);
  assert.deepEqual(validateStatus(none), []);
  const old = { ...s }; delete old.undo;
  assert.deepEqual(validateStatus(old), []);
  assert.ok(validateStatus({ ...s, undo: { url: 'http://x.example/' } }).length > 0);
  assert.ok(validateStatus({ ...s, undo: { url: 'https://github.com/a/b', extra: 1 } }).some((p2) => /unknown field extra/.test(p2)));
});
