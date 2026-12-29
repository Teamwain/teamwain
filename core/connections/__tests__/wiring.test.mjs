// T100g (#1121): the gate is really wired: a whole tick of the Dispatcher and both ways of `claim` hold a task of an unconfirmed idea; and the download of the ideas.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as dispatcher } from '#core/dispatch/dispatcher.mjs';
import { main as claimInput } from '#core/dispatch/bin/claim-input.mjs';
import { loadDispatcherContext } from '#core/dispatch/dispatcher-context.mjs';
import { APPROVE_MARK, fingerprintLine, RISK_GUARD_MARK, taskFingerprint } from '#core/dispatch/approve-reply.mjs';
import { repair } from '#core/dispatch/__tests__/work-helpers.mjs';
import { nightBody, review } from '#core/queue/__tests__/parity-helpers.mjs';
import { main as queue } from '#core/queue/bin/prompt-queue.mjs';
import { cmdClaim } from '#core/queue/night-queue.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { t } from '#core/i18n/index.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { fetchIdea, main as fetchIdeas, read } from '../bin/fetch-ideas.mjs';
import { renderQuestion } from '../format.mjs';
import { comment, handed, question, roleOf } from './fixture.mjs';

const NOW = '2026-12-26T12:30:00Z', OWNER = 'acme-owner', ACTORS = [OWNER];
const dir = mkdtempSync(join(tmpdir(), 'connections-wiring-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const mine = (c) => ({ ...c, user: { login: OWNER, type: 'User' } });
const said = (minute, body) => mine(comment(minute, body)), DONE = (minute) => said(minute, '<!-- teamwain-idea v1 done -->');
const ASKED = [mine(question())], CONFIRMED = [...ASKED, said(2, 'Sedí, postav to'), DONE(3)];
const TASK = nightBody({ meta: { touches: 'docs/x.md' } }).replace('## KONTEXT\n', '## KONTEXT\n<!-- teamwain-idea-source: #5 -->\n');
const scenario = (comments, over = {}) => ({
  issues: { 8: { labels: ['prompt', 'prompt:pripraveno'], body: TASK, user: { login: OWNER, type: 'User' }, author_association: 'OWNER' }, 5: { labels: [], body: handed(27), user: { login: OWNER, type: 'User' }, ...over } },
  comments: { 5: comments, 8: [review(TASK)] }, contents: { null: { '.claude/routines/zadavatel.md': roleOf('cs') }, main: { '.claude/routines/zadavatel.md': roleOf('cs') } },
});
/** The fake GitHub that also keeps the comments written in a tick (`now` = its time) and has no label events. */
const clientOf = (sc, now = () => NOW) => {
  const gh = fakeGithub(sc);
  const fetchImpl = async (url, init = {}) => {
    const [, n, what] = /\/issues\/(\d+)\/(comments|events)(?:\?|$)/.exec(String(url)) ?? [];
    if (what === 'events') return Response.json([]);
    if (what !== 'comments' || init.method !== 'POST') return gh.fetchImpl(url, init);
    const c = mine(comment(0, JSON.parse(init.body).body, { created_at: now(), updated_at: now() }));
    (sc.comments[n] ??= []).push(c);
    return Response.json(c, { status: 201 });
  };
  return { gh, client: ghClient({ token: 't', repo: 'acme/proj', fetchImpl, retries: 0 }) };
};
const waits = /zadání #8: čeká na potvrzení souvislostí v nápadu #5/;

/** Live ticks one after another over the same GitHub and the same ledger; what the role or the person does in between is a change of `sc`. */
function project(sc, settings = {}) {
  const { gh, client } = clientOf(sc, () => comment(minute, '').created_at), state = mkdtempSync(join(dir, 'tick-')), ctx = loadDispatcherContext(FIXTURE_PROJECT, { repair });
  for (const k of Object.keys(ctx.files)) ctx.files[k] = join(state, `${k}.json`);
  ctx.paths.mode = join(state, 'mode'); writeFileSync(ctx.paths.mode, 'live');
  ctx.config = { ...ctx.config, ...settings };
  ctx.cfg.routines.zadavatel = { druh: 'zadavatel', model: 'sonnet', enabled: true };
  let minute = -10;
  return async () => {
    minute += 40; // longer than the pause after a run
    const out = [], fired = [], from = gh.calls.length, sessions = { fire: async (a) => { fired.push(a); return { fired: true, id: 's', http: 200 }; } };
    await dispatcher(['tick', '--now', comment(minute, '').created_at, '--ledger', join(state, 'l.jsonl')], { root: FIXTURE_PROJECT, write: (s) => out.push(s), env: {}, deps: { ctx, makeClient: () => client, adapters: { notify: { send: async () => ({ sent: true }) }, sessions }, check: () => ({ ok: true }), daemon: null } });
    const calls = gh.calls.slice(from);
    return { out: out.join('\n'), started: (n) => fired.some((f) => f.payload === `#${n}`), after: minute + 1, labels: sc.issues[5].labels, labelWrites: calls.filter((c) => c.method !== 'GET' && c.path === '/issues/5/labels').length };
  };
}
const IDEA = 'teamwain:idea', WAITING = 'teamwain:ceka-na-info';

describe('the gate is wired', () => {
  test('a whole live tick of the Dispatcher', async () => {
    const held = await project(scenario(ASKED))(), free = await project(scenario(CONFIRMED))(), skipped = await project(scenario([]))();
    assert.match(held.out, waits);
    assert.ok(!held.started(8));
    assert.doesNotMatch(free.out, waits);
    assert.ok(free.started(8), free.out); // the same task starts once the person confirmed and the role finished
    assert.deepEqual(skipped.labels, [IDEA]);
  });
  test('asked, confirmed, thanks, done: the thanks takes nothing back', async () => {
    const r = await project(scenario([...ASKED, said(2, 'Sedí, postav to'), said(3, 'Díky! 🙂'), DONE(4)]))();
    assert.ok(r.started(8), r.out);
  });
  test('asked, "it is different", done: the role is started again, asks once more and the tasks go on after the confirmation', async () => {
    const sc = scenario([...ASKED, said(2, 'Je to jinak: x'), DONE(3)]), tick = project(sc);
    const first = await tick();
    assert.match(first.out, waits);
    assert.deepEqual([first.labels, first.started(8)], [[IDEA], false]);
    const second = await tick();
    assert.ok(second.started(5) && !second.started(8), second.out);
    assert.equal(second.labelWrites, 0); // nothing is missing, nothing is written again
    sc.comments[5].push(mine(question(second.after))); sc.issues[5].labels.push(WAITING);
    const third = await tick();
    assert.ok(!third.started(5) && !third.started(8), third.out);
    sc.comments[5].push(said(third.after, 'Sedí'));
    const fourth = await tick();
    assert.ok(fourth.started(5) && !fourth.started(8), fourth.out);
    assert.deepEqual(fourth.labels, [IDEA]);
    sc.comments[5].push(DONE(fourth.after)); sc.issues[5].labels = [];
    const last = await tick();
    assert.ok(last.started(8), last.out);
  });
  test('asked, done, confirmed: it is seen that the person is waited for, their answer counts and the role writes it into the tasks first', async () => {
    const sc = scenario([...ASKED, DONE(2)]), tick = project(sc);
    const first = await tick();
    assert.deepEqual([first.labels, first.started(5), first.started(8)], [[IDEA, WAITING], false, false]);
    const still = await tick();
    assert.deepEqual([still.labelWrites, still.started(5), still.started(8)], [0, false, false]);
    sc.comments[5].push(said(still.after, 'Sedí, postav to'));
    const second = await tick();
    assert.ok(second.started(5) && !second.started(8), second.out);
    assert.deepEqual(second.labels, [IDEA]);
    sc.comments[5].push(DONE(second.after)); sc.issues[5].labels = [];
    assert.ok((await tick()).started(8));
  });
  test('done, a late question, confirmed: no task starts from the old text, only after a new "done" of the role', async () => {
    const sc = scenario([DONE(1), mine(question(2)), said(3, 'Sedí, postav to\n1: ta novější')]), tick = project(sc);
    const held = await tick(), role = await tick();
    assert.match(held.out, /nápadu #5 \(confirmed\)/);
    assert.ok(!held.started(8) && !role.started(8) && (held.started(5) || role.started(5)), held.out);
    sc.comments[5].push(DONE(role.after)); sc.issues[5].labels = [];
    assert.ok((await tick()).started(8));
  });
  test('an approved risk B task that was rewritten after a late confirmation is asked about again, once, and starts after a new yes', async () => {
    const body = TASK.replace('docs/x.md', 'core/x.mjs'), later = body.replace('## KONTEXT\n', '## KONTEXT\nObjednávky → Kalkulace\n');
    const asked = said(1, `${RISK_GUARD_MARK}\n${fingerprintLine(taskFingerprint({ title: 'issue 8', body }))}\n?`);
    const sc = scenario([DONE(1), mine(question(2)), said(3, 'Sedí, postav to')]);
    sc.issues[8].body = body; sc.comments[8] = [review(body), asked, said(2, 'ano'), said(3, `${APPROVE_MARK}\nok`)];
    const tick = project(sc), questions = () => sc.comments[8].filter((c) => c.body.startsWith(RISK_GUARD_MARK));
    let r = await tick();
    assert.match(r.out, waits);
    assert.equal(questions().length, 1); // still approved, only held
    sc.issues[8].body = later; sc.issues[8].labels = ['prompt', 'prompt:navrh']; sc.comments[5].push(DONE(r.after)); sc.issues[5].labels = [];
    r = await tick();
    assert.equal(questions().length, 2, r.out);
    assert.ok(questions()[1].body.includes(t('dispatch.approve.stale', {}, 'cs')));
    assert.ok(questions()[1].body.includes(fingerprintLine(taskFingerprint({ title: 'issue 8', body: later }))));
    r = await tick();
    assert.equal(questions().length, 2, r.out);
    assert.deepEqual([r.started(8), sc.issues[8].labels], [false, ['prompt', 'prompt:navrh']]);
    sc.comments[8].push(said(r.after, 'ano'));
    r = await tick();
    assert.ok(sc.issues[8].labels.includes('prompt:pripraveno'), r.out);
    const at = comment(r.after, '').created_at; // the Task Reviewer has read the question and the answer too
    sc.comments[8].push(review(later, { created_at: at, updated_at: at, body: review(later).body.replace('komentář: žádný', 'komentář: #999') }));
    r = await tick();
    assert.ok(r.started(8), r.out);
    assert.equal(questions().length, 2);
  });
  test('plan first: a whole tick of the Dispatcher and both ways of claim ask for it, without the setting nothing changes', async () => {
    const wants = /zadání #8: čeká na „ano“ k plánu v nápadu #5/, cfg = loadWorkQueue(FIXTURE_PROJECT), PLAN = { does: ['x'], who: 'x', data: 'x', undo: 'x', check: 'x', flows: 'x', steps: ['x'] };
    const planned = [mine(comment(1, renderQuestion({ plan: PLAN }, { files: 0, lang: 'cs' }))), said(2, 'Ano, postavit'), DONE(3)], body = 'Chci appku na zakázky';
    const two = (comments) => { const sc = scenario(comments, { body }); sc.issues[9] = { ...sc.issues[8], labels: ['prompt', 'prompt:navrh'] }; sc.comments[9] = []; return sc; }; // one task of risk A would be a small step
    for (const [first, comments, held, make = two] of [[true, [], true], [true, planned, false], [false, [], false], [true, [], false, (c) => scenario(c, { body })]]) {
      const settings = { plan: { first } }, tick = project(make(comments), settings), r = await tick();
      assert.deepEqual([wants.test(r.out), r.started(8)], [held, !held], r.out);
      const sc = make(comments), { client } = clientOf(sc), d = mkdtempSync(join(dir, 'plan-')), put = (n, x) => writeFileSync(join(d, n), JSON.stringify(x));
      const claim = async (over, c = null) => { const out = []; await cmdClaim({ client: c, cfg, args: { night: false, day: true, apply: false, issuesJson: null, positional: ['sonnet'], now: new Date(NOW), ...over }, write: (x) => out.push(x), actors: ACTORS, root: FIXTURE_PROJECT, lang: 'cs', project: settings }); return out.join('\n'); };
      assert.equal(wants.test(await claim({}, client)), held, 'GitHub');
      put('raw.json', [await client.call('GET', '/issues/8'), ...(sc.issues[9] ? [await client.call('GET', '/issues/9')] : [])]); put('idea-5.json', await client.call('GET', '/issues/5')); put('idea-comments-5.json', comments);
      assert.equal(claimInput(['--raw', join(d, 'raw.json'), '--deps', d, '--ideas', 'yes', '--out', join(d, 'issues.json')]).whole, true);
      assert.equal(/#8: .*k plánu nápadu \(#5: ask\)/.test(await claim({ issuesJson: join(d, 'issues.json') })), held, 'files');
    }
    // the real command, which reads the setting from the project by itself; "we saw all of them" has to be said, not only not denied
    const root = join(mkdtempSync(join(dir, 'root-')), 'p'), file = join(root, 'teamwain.config.json'); cpSync(FIXTURE_PROJECT, root, { recursive: true });
    const base = readFileSync(file, 'utf8'), small = scenario([], { body }), input = join(root, 'in.json'), task = await clientOf(small).client.call('GET', '/issues/8');
    const run = async (first, whole) => { writeFileSync(file, JSON.stringify({ ...JSON.parse(base), plan: { first } })); writeFileSync(input, JSON.stringify({ issues: [{ ...task, comments: small.comments[8] }], ideas: { 5: { issue: await clientOf(small).client.call('GET', '/issues/5'), comments: [] } }, dependencies: {}, whole })); const out = []; await queue(['claim', '--day', 'sonnet', '--issues-json', input, '--now', NOW], { root, write: (x) => out.push(x) }); return /#8: .*k plánu nápadu \(#5: ask\)/.test(out.join('\n')); };
    assert.deepEqual([await run(true, true), await run(true, undefined), await run(true, 'ano'), await run(false, undefined)], [false, true, true, false]);
    const many = mkdtempSync(join(dir, 'many-')); writeFileSync(join(many, 'raw.json'), JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ number: i + 1, user: { login: OWNER }, labels: [] }))));
    assert.equal(claimInput(['--raw', join(many, 'raw.json'), '--deps', many, '--out', join(many, 'o.json')]).whole, false, 'a full page: there may be more');
  });
  test('claim over GitHub and claim over the downloaded files', async () => {
    const cfg = loadWorkQueue(FIXTURE_PROJECT);
    const claim = async (over, client = null) => { const out = []; await cmdClaim({ client, cfg, args: { night: false, day: true, apply: false, issuesJson: null, positional: ['sonnet'], now: new Date(NOW), ...over }, write: (s) => out.push(s), actors: ACTORS, root: FIXTURE_PROJECT, lang: 'cs' }); return out.join('\n'); };
    for (const [comments, held] of [[ASKED, true], [CONFIRMED, false]]) {
      const sc = scenario(comments), { client } = clientOf(sc);
      assert.equal(waits.test(await claim({}, client)), held, 'GitHub');
      const d = mkdtempSync(join(dir, 'claim-')), put = (n, x) => writeFileSync(join(d, n), JSON.stringify(x));
      put('raw.json', [await client.call('GET', '/issues/8')]);
      const get = async (p) => ({ status: 200, data: await client.call('GET', p) });
      put('idea-5.json', (await get('/issues/5')).data); put('idea-comments-5.json', comments);
      claimInput(['--raw', join(d, 'raw.json'), '--deps', d, '--ideas', 'yes', '--out', join(d, 'issues.json')]);
      assert.equal(/#8: .*\(#5: waiting\)/.test(await claim({ issuesJson: join(d, 'issues.json') })), held, 'files');
    }
  });
});

describe('the download of the ideas', () => {
  const ok = (data) => ({ data, said: {} }), none = (said) => ({ data: null, said });
  const api = (over = {}) => (path, { tools } = {}) => {
    for (const [k, v] of Object.entries(over)) if (path.endsWith(k)) return typeof v === 'function' ? v(tools) : v;
    const page = Number(/&page=(\d+)/.exec(path)?.[1]);
    if (page) return ok(Array.from({ length: page < 3 ? 100 : 5 }, (_, n) => ({ id: page * 1000 + n })));
    return ok(path === '/repos/a/b' ? { full_name: 'a/b' } : { number: 5, state: 'open' });
  };
  const get = (over) => fetchIdea('a/b', 5, api(over)), GONE = { issue: { number: 5, gone: true }, comments: [] };
  test('every page of the comments, or none at all', async () => {
    assert.equal((await get()).comments.length, 205);
    const full = (pages) => (path) => { const page = Number(/&page=(\d+)/.exec(path)?.[1]); return page ? ok(Array(page < pages ? 100 : 99).fill({})) : ok({ number: 5 }); };
    assert.equal((await fetchIdea('a/b', 5, full(30))).comments.length, 2999);
    assert.equal(await fetchIdea('a/b', 5, full(31)), null); // the newest answer may be on the page we do not read
    assert.equal(await get({ '&page=2': none({ curl: 403, gh: 0 }) }), null);
  });
  test('deleted = only what a tool that can read the repository says; anything else is not known', async () => {
    for (const s of [404, 410]) assert.deepEqual(await get({ '/issues/5': none({ curl: s, gh: s }) }), GONE);
    assert.equal(await get({ '/issues/5': none({ curl: 404, gh: 404 }), '/repos/a/b': none({ curl: 404, gh: 404 }) }), null); // a repo we may not read
    const onlyGh = (tools) => (tools?.includes('gh') === false ? none({ curl: 404 }) : ok({ full_name: 'a/b' }));
    assert.equal(await get({ '/issues/5': none({ curl: 404, gh: 502 }), '/repos/a/b': onlyGh }), null); // curl has no right to the repo, gh failed once
    assert.deepEqual(await get({ '/issues/5': none({ curl: 404, gh: 404 }), '/repos/a/b': onlyGh }), GONE);
    for (const said of [{ curl: 500, gh: 0 }, { curl: 0, gh: 0 }]) assert.equal(await get({ '/issues/5': none(said) }), null);
    assert.equal(await get({ '/issues/5': ok({ number: 6, body: 'x' }) }), null); // another issue
  });
  test('moved to another repository is told apart from a renamed one', async () => {
    const there = (repo, number) => ok({ number, body: handed(27), repository_url: `https://api.github.com/repos/${repo}` });
    const moved = await get({ '/issues/5': there('x/y', 12) });
    assert.deepEqual([moved.issue.moved, moved.issue.number, moved.comments.length], [true, 5, 205]);
    assert.deepEqual(await get({ '/issues/5': none({ curl: 301, gh: 0 }) }), { issue: { number: 5, moved: true }, comments: [] });
    const renamed = await get({ '/issues/5': there('A/New', 5), '/repos/a/b': ok({ full_name: 'a/new' }) });
    assert.deepEqual([renamed.issue.moved, renamed.comments.length], [undefined, 205]);
    assert.equal(await get({ '/issues/5': there('a/new', 5), '/repos/a/b': none({ curl: 0, gh: 0 }) }), null);
    assert.equal((await get({ '/issues/5': there('A/B', 5) })).issue.moved, undefined);
  });
  test('the files for claim-input; what could not be read leaves none, not even an old one', async () => {
    const d = mkdtempSync(join(dir, 'fetch-')), raw = join(d, 'raw.json'), run = async (get) => { const out = []; const code = await fetchIdeas(['--repo', 'a/b', '--out', d, '--raw', raw], { write: (s) => out.push(s), get }); return [code, out.at(-1), readdirSync(d).filter((f) => f.startsWith('idea-')).sort()]; };
    writeFileSync(raw, JSON.stringify([{ body: TASK }, { body: TASK }, { body: 'x' }, { body: null }]));
    assert.deepEqual(await run(api()), [0, 'ideas: 1/1', ['idea-5.json', 'idea-comments-5.json']]);
    assert.equal(JSON.parse(readFileSync(join(d, 'idea-comments-5.json'), 'utf8')).length, 205);
    assert.deepEqual(await run(() => none({ curl: 0, gh: 0 })), [0, 'ideas: 0/1', []]);
    assert.equal(await fetchIdeas(['--repo', 'a b', '--out', d, '--idea', '5'], { write: () => {} }), 2);
    assert.equal(await fetchIdeas(['--repo', 'a/b', '--out', d], { write: () => {} }), 2);
  });
  test('curl first, gh when curl does not get it; what each of them said is kept', () => {
    const run = (curl, gh) => (tool) => { const v = tool === 'curl' ? curl : gh; if (v === null) throw new Error('x'); if (v instanceof Error) throw v; return v; };
    const http = (n) => Object.assign(new Error('x'), { stderr: `gh: Not Found (HTTP ${n})\n` }), at = (curl, gh, tools) => read('/x', { run: run(curl, gh), ...(tools ? { tools } : {}) });
    assert.deepEqual(at('{"a":\n1}\n200', null), { data: { a: 1 }, said: {} });
    assert.deepEqual(at('{"message":"Not Found"}\n404', '[1]'), { data: [1], said: { curl: 404 } });
    assert.deepEqual(at('{"message":"Not Found"}\n404', http(502)), { data: null, said: { curl: 404, gh: 502 } });
    assert.deepEqual(at(null, http(404)), { data: null, said: { curl: 0, gh: 404 } });
    assert.deepEqual(at('{}\n404', '[1]', ['curl']), { data: null, said: { curl: 404 } });
    assert.deepEqual(at(null, null), { data: null, said: { curl: 0, gh: 0 } });
  });
});
