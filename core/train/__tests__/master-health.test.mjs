// Master health reporter (core/train/master-health.mjs) — node --test, no network (GitHub API and the notify channel are fakes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ghClient } from '#core/github/gh.mjs';
import { RED_LABEL, redTitle, verdictOf, sanitizeLogin, sanitizeSubject, contextFromEnv, enrichCommit, redMessage, redDetail, report } from '#core/train/master-health.mjs';

const json = (data, status = 200) => new Response(data == null ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const ENV = {
  TRAIN_LANGUAGE: 'cs', GITHUB_SHA: 'abc1234def5678abc1234def5678abc1234def56', GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '777',
  COMMIT_AUTHOR: 'acme-dev', COMMIT_SUBJECT: 'feat(x): něco (#444)\n\nCo-Authored-By: Někdo <a@b.cz>', FULL_OUTCOME: 'failure', GATE_KIND: 'code',
};
const ctxOf = (result, extra = {}) => contextFromEnv({ ...ENV, GATE_RESULT: result, ...extra });

/** Fake GitHub: scenario { open: [issues with the label], labelExists, status: { 'METHOD /path': HTTP code } }; calls = recorded requests. */
function fakeGithub(sc = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method ?? 'GET';
    const path = u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path, body });
    const forced = sc.status?.[`${method} ${path}`];
    if (forced) return json({ message: 'forced' }, forced);
    if (method === 'GET' && path === `/labels/${RED_LABEL}`) return sc.labelExists === false ? json({ message: 'Not Found' }, 404) : json({ name: RED_LABEL });
    if (method === 'POST' && path === '/labels') return json({ name: RED_LABEL }, 201);
    if (method === 'GET' && path === '/issues') return json(sc.open ?? []);
    if (method === 'POST' && path === '/issues') return json({ number: 42 }, 201);
    if (method === 'POST' && /^\/issues\/\d+\/comments$/.test(path)) return json({}, 201);
    if (method === 'PATCH' && /^\/issues\/\d+$/.test(path)) return json({}, 200);
    return json({ message: 'unexpected' }, 418);
  };
  const gh = ghClient({ token: 't', repo: sc.repo ?? 'o/r', fetchImpl, retries: 0 });
  return { gh, calls, writes: () => calls.filter((c) => c.method !== 'GET') };
}

/** Spy notify: `send(text, { detail })` as the CLI passes it; `sent` keeps both parts. */
const spy = () => { const sent = []; return { sent, send: async (text, opts = {}) => { sent.push({ text, detail: opts.detail ?? '' }); } }; };
const quiet = () => {};

test('verdikt: failure = červená, success = zelená, zrušeno / přeskočeno / neznámé = nic', () => {
  assert.equal(verdictOf('failure'), 'red');
  assert.equal(verdictOf('success'), 'green');
  for (const r of ['cancelled', 'skipped', '', undefined, 'timed_out']) assert.equal(verdictOf(r), 'ignore', String(r));
});

test('kontext: login a titulek se čistí, nic dalšího o autorovi se nenese', () => {
  assert.equal(sanitizeLogin('acme-dev'), 'acme-dev');
  assert.equal(sanitizeLogin('dependabot[bot]'), 'dependabot[bot]');
  for (const bad of ['a b', 'x@y.cz', '', null, '-x', 'a'.repeat(60)]) assert.equal(sanitizeLogin(bad), '', String(bad));
  assert.equal(sanitizeSubject('fix `rm -rf`\nCo-Authored-By: X <x@y.cz>'), 'fix rm -rf');
  const c = ctxOf('failure');
  assert.equal(c.short, 'abc1234');
  assert.equal(c.runUrl, 'https://github.com/o/r/actions/runs/777');
  assert.equal(c.subject, 'feat(x): něco (#444)');
  assert.ok(!JSON.stringify(c).includes('@'), 'žádný e-mail v kontextu');
});

test('červená bez otevřeného issue: založí štítek i issue a pošle oznámení s commitem, odkazem na commit a na běh (bez autora)', async () => {
  const g = fakeGithub({ labelExists: false });
  const n = spy();
  const r = await report({ ctx: ctxOf('failure'), getGh: () => g.gh, send: n.send, log: quiet });
  assert.equal(r.verdict, 'red');
  assert.deepEqual(r.issue, { number: 42, created: true });
  const post = g.writes().find((c) => c.path === '/issues');
  assert.equal(post.body.title, redTitle('cs'));
  assert.deepEqual(post.body.labels, [RED_LABEL]);
  assert.ok(g.writes().some((c) => c.path === '/labels'), 'štítek se založil');
  assert.equal(n.sent.length, 1);
  const text = n.sent[0].text;
  // TG-1: verdict + one action + the only link (the run); commit, cause and issue are in the run summary (redDetail) and in the issue.
  assert.equal(text, '🔴 Výchozí větev je červená (abc1234) → podívejte se do běhu, co spadlo, a nechte to opravit\nhttps://github.com/o/r/actions/runs/777');
  const d = redDetail(ctxOf('failure'), { number: 42, created: true });
  for (const part of ['abc1234', 'https://github.com/o/r/commit/abc1234def5678abc1234def5678abc1234def56', 'check:full spadlo', '#42']) assert.ok(d.includes(part), part);
  // Counter-test: the author (login and the "Autor:" line) must NOT return into the notification (the channel has no DPA).
  assert.ok(!text.includes('acme-dev') && !/autor/i.test(text), 'autor ve zprávě nesmí být');
  assert.ok(!text.includes('@') && !text.includes('Někdo'), 'žádné osobní údaje');
});

test('červená s otevřeným issue: doplní komentář, nezakládá další issue, oznámení říká „doplněno“', async () => {
  const g = fakeGithub({ open: [{ number: 7, labels: [{ name: RED_LABEL }] }, { number: 9, pull_request: {}, labels: [] }] });
  const n = spy();
  const r = await report({ ctx: ctxOf('failure'), getGh: () => g.gh, send: n.send, log: quiet });
  assert.deepEqual(r.issue, { number: 7, created: false });
  assert.deepEqual(g.writes().map((c) => `${c.method} ${c.path}`), ['POST /issues/7/comments']);
  assert.match(g.writes()[0].body.body, /pořád červená/);
  assert.match(redDetail(ctxOf('failure'), { number: 7, created: false }), /Issue #7 \(doplněno/);
  assert.match(n.sent[0].text, /^🔴 Výchozí větev je červená/);
});

test('červená, ale brána padla před check:full: zpráva to řekne (runner / instalace, ne kód)', () => {
  const text = redDetail(ctxOf('failure', { FULL_OUTCOME: 'skipped' }), { number: 1, created: true });
  assert.match(text, /před check:full/);
  assert.match(redDetail(ctxOf('failure', { GATE_KIND: 'docs' }), { number: 1, created: true }), /check:full --docs-only spadlo/);
  assert.doesNotMatch(redMessage(ctxOf('failure', { FULL_OUTCOME: 'skipped' }), { number: 1, created: true }), /check:full/, 'technická příčina v oznámení není');
});

test('zelená a otevřené master-red: komentář s odkazem na zelený běh, zavření issue a krátké oznámení', async () => {
  const g = fakeGithub({ open: [{ number: 7, labels: [{ name: RED_LABEL }] }] });
  const n = spy();
  const r = await report({ ctx: ctxOf('success'), getGh: () => g.gh, send: n.send, log: quiet });
  assert.equal(r.verdict, 'green');
  assert.deepEqual(g.writes().map((c) => `${c.method} ${c.path}`), ['POST /issues/7/comments', 'PATCH /issues/7']);
  assert.ok(g.writes()[0].body.body.includes('https://github.com/o/r/actions/runs/777'));
  assert.deepEqual(g.writes()[1].body, { state: 'closed', state_reason: 'completed' });
  assert.equal(n.sent.length, 1);
  assert.match(n.sent[0].text, /^✅ Výchozí větev zase zelená — issue #7 zavřeno/);
});

test('zelená bez otevřeného issue: žádný zápis, žádné oznámení (žádný spam)', async () => {
  const g = fakeGithub({ open: [] });
  const n = spy();
  const r = await report({ ctx: ctxOf('success'), getGh: () => g.gh, send: n.send, log: quiet });
  assert.equal(r.notified, false);
  assert.equal(g.writes().length, 0);
  assert.equal(n.sent.length, 0);
});

test('zrušený nebo přeskočený běh nehlásí nic a na GitHub nesahá', async () => {
  for (const result of ['cancelled', 'skipped']) {
    const g = fakeGithub({ open: [{ number: 7, labels: [{ name: RED_LABEL }] }] });
    const n = spy();
    await report({ ctx: ctxOf(result), getGh: () => g.gh, send: n.send, log: quiet });
    assert.equal(g.calls.length, 0, result);
    assert.equal(n.sent.length, 0, result);
  }
});

test('chyba API při červené: oznámení přesto odejde (s poznámkou) a skript nespadne', async () => {
  const g = fakeGithub({ status: { 'GET /issues': 500 } });
  const n = spy();
  const warnings = [];
  const r = await report({ ctx: ctxOf('failure'), getGh: () => g.gh, send: n.send, log: (m) => warnings.push(m) });
  assert.ok(r.apiError);
  assert.equal(n.sent.length, 1);
  assert.match(n.sent[0].text, /Issue master-red se nepodařilo založit/);
  assert.ok(warnings.some((w) => w.startsWith('::warning::')));
});

test('chyba API při zelené (nejde zjistit / zavřít issue): nic se neposílá a skript nespadne', async () => {
  for (const status of [{ 'GET /issues': 500 }, { 'GET /issues': 401 }]) {
    const g = fakeGithub({ status });
    const n = spy();
    const r = await report({ ctx: ctxOf('success'), getGh: () => g.gh, send: n.send, log: quiet });
    assert.ok(r.apiError);
    assert.equal(n.sent.length, 0);
  }
  // The comment went through, the close did not: the exception is caught, the "green" notification is not sent, the next green run finishes it.
  const g = fakeGithub({ open: [{ number: 7, labels: [{ name: RED_LABEL }] }], status: { 'PATCH /issues/7': 403 } });
  const n = spy();
  const r = await report({ ctx: ctxOf('success'), getGh: () => g.gh, send: n.send, log: quiet });
  assert.ok(r.apiError);
  assert.equal(n.sent.length, 0);
});

test('bez GH_TOKEN (klient GitHubu nejde vytvořit) se bere jako chyba API, ne pád', async () => {
  const n = spy();
  const r = await report({ ctx: ctxOf('failure'), getGh: () => ghClient({ token: '', repo: 'o/r' }), send: n.send, log: quiet });
  assert.ok(r.apiError);
  assert.equal(n.sent.length, 1);
});

test('enrichCommit: autor a titulek se doptají přes API jen když chybí; chyba API hlášení nezastaví (MINUTY-3, žádná data z payloadu)', async () => {
  const calls = [];
  const fetchImpl = async (url) => { calls.push(new URL(String(url)).pathname); return json({ author: { login: 'acme-dev' }, commit: { message: 'fix(x): `něco` (#9)\n\ntělo' } }); };
  const gh = ghClient({ token: 't', repo: 'o/r', fetchImpl, retries: 0 });
  const bare = contextFromEnv({ ...ENV, COMMIT_AUTHOR: '', COMMIT_SUBJECT: '', GATE_RESULT: 'failure' });
  await enrichCommit(bare, () => gh, quiet);
  assert.equal(bare.login, 'acme-dev');
  assert.equal(bare.subject, 'fix(x): něco (#9)');
  assert.deepEqual(calls, [`/repos/o/r/commits/${ENV.GITHUB_SHA}`]);
  const full = ctxOf('failure');
  await enrichCommit(full, () => { throw new Error('nemá se volat'); }, quiet);
  assert.equal(full.login, 'acme-dev');
  const failing = contextFromEnv({ ...ENV, COMMIT_AUTHOR: '', COMMIT_SUBJECT: '', GATE_RESULT: 'failure' });
  await enrichCommit(failing, () => { throw new Error('GH_TOKEN chybí'); }, quiet);
  assert.equal(failing.subject, '');
});

// ---- T28a (#465): the texts a person reads are in the language of the project and say "default branch", never "master" ----
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { main as reportMain } from '#core/train/cli/master-health-report.mjs';
import { project } from './cli-helpers.mjs';

const REPO_ROOT = new URL('../../../', import.meta.url).pathname;
const MASTER_WORD = /\bmaster(?!-red)\b/i; // the label `master-red` stays; the bare word does not

test('T28a: en / cs / de - every text of the red and the green report is in its language, has no catalog hole and never says "master"', async () => {
  resetMissing();
  const czech = /[ěščřžýáíéúůňťď]/i;
  for (const lang of LANGUAGES) {
    const ctx = ctxOf('failure', { TRAIN_LANGUAGE: lang, COMMIT_SUBJECT: 'feat(x): add a thing (#444)' }); // an English subject: the test looks for Czech in OUR texts
    const g = fakeGithub({ labelExists: false });
    const n = spy();
    await report({ ctx, getGh: () => g.gh, send: n.send, log: quiet });
    const issue = g.writes().find((c) => c.path === '/issues').body;
    const label = g.writes().find((c) => c.path === '/labels').body;
    const all = [issue.title, issue.body, label.description, n.sent[0].text, n.sent[0].detail].join('\n');
    assert.ok(!all.includes('train.masterHealth.'), `${lang}: a key without text`);
    assert.doesNotMatch(all.replaceAll(RED_LABEL, ''), MASTER_WORD, `${lang}: the word master`);
    assert.equal(issue.title, redTitle(lang));
    assert.deepEqual(issue.labels, [RED_LABEL], 'the label stays: a finished project finds its open issue by it');
    if (lang === 'en') assert.doesNotMatch(all, czech, 'en: no Czech');
    const green = fakeGithub({ open: [{ number: 7, labels: [{ name: RED_LABEL }] }] });
    const gn = spy();
    await report({ ctx: ctxOf('success', { TRAIN_LANGUAGE: lang }), getGh: () => green.gh, send: gn.send, log: quiet });
    assert.doesNotMatch([...green.writes().map((c) => JSON.stringify(c.body)), gn.sent[0].text].join('\n'), MASTER_WORD, `${lang}: green`);
    assert.ok(!gn.sent[0].text.includes('train.masterHealth.'), lang);
  }
  assert.deepEqual(missingKeys(), []);
  assert.equal(new Set(LANGUAGES.map((l) => redTitle(l))).size, LANGUAGES.length, 'the titles differ per language');
});

test('T28a: the catalogs of en / cs / de have the same keys and the same {placeholders}', () => {
  const cat = (l) => JSON.parse(readFileSync(join(REPO_ROOT, 'locales', l, 'train.json'), 'utf8'));
  const en = cat('en');
  for (const l of LANGUAGES) {
    const c = cat(l);
    assert.deepEqual(Object.keys(c).sort(), Object.keys(en).sort(), l);
    for (const k of Object.keys(en)) assert.deepEqual((c[k].match(/\{\w+\}/g) ?? []).sort(), (en[k].match(/\{\w+\}/g) ?? []).sort(), `${l} ${k}`);
  }
});

test('T28a: the CLI takes the language from `project.language` of the config (a config without it keeps the legacy Czech)', async () => {
  const run = async (language) => {
    const p = project({ edit: language ? { 'teamwain.config.json': (c) => { c.project.language = language; } } : {} });
    try {
      const repo = p.remote['teamwain.config.json'].project.repo;
      const g = fakeGithub({ repo });
      const sent = [];
      await reportMain({
        argv: [], env: { ...ENV, TRAIN_LANGUAGE: '', GATE_RESULT: 'failure', GITHUB_REPOSITORY: repo },
        deps: { root: p.dir, readRef: p.readRef, repoInfo: { default_branch: p.remote['teamwain.config.json'].project.defaultBranch }, makeGh: () => g.gh, notify: { send: async (m) => { sent.push(m.text); }, redact: (x) => x }, log: quiet },
      });
      return sent.join('\n');
    } finally { p.cleanup(); }
  };
  assert.match(await run('de'), /Standard-Branch ist rot/);
  assert.match(await run('en'), /default branch is red/);
  assert.match(await run(undefined), /Výchozí větev je červená/);
});
