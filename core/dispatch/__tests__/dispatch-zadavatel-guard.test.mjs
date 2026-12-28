// T10m (#295): the hard guard - a risk B task made by the Zadavatel (mark `teamwain-idea-source`) never stays in the ready state; A stays, unknown touches = B, a foreign issue is untouched.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { RISK_GUARD_MARK, ideaSourceOf, riskGuardComment, riskGuardPlan, taskRisk, zadavatelRiskStep } from '../dispatch-zadavatel.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { APPROVE_MARK } from '../approve-reply.mjs';
import { ACTORS, FIXTURE_PROJECT, OWNER, wq } from './work-helpers.mjs';

const riskCfg = loadRisk(FIXTURE_PROJECT);
const { pripraveno, navrh } = wq.labels.state;
const SRC = '<!-- teamwain-idea-source: #7 -->';
const head = (touches) => `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nrisk: A\n${touches === undefined ? '' : `touches: ${touches}\n`}-->\n`;
const task = (number, touches, over = {}) => ({ number, state: 'open', labels: [{ name: wq.labels.prompt }, { name: pripraveno }], body: `${head(touches)}${SRC}\n# t`, comments: [], ...over });
const run = (issues, o = {}) => zadavatelRiskStep({ snap: { issues }, wq, riskCfg, actors: ACTORS, write: false, ...o });

/** Fake GitHub client: remembers the writes; `issues` is the "current" state read before the write. */
function fakeGh(current, { failPut = false } = {}) {
  const calls = [];
  return {
    calls,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      const n = Number(/issues\/(\d+)/.exec(path)?.[1]);
      if (method === 'GET') return current[n];
      if (method === 'PUT' && failPut) { const e = new Error('x'); e.status = 403; throw e; }
      return {};
    },
  };
}

describe('taskRisk (the gate functions, no copy of the rules)', () => {
  test('A: touches outside b.paths, Opus-only paths and the code scope', () => {
    assert.deepEqual(taskRisk(task(1, 'docs/note.md, +docs/new.md').body, { wq, riskCfg }), { level: 'A', why: [], paths: [] });
  });
  test('B: sensitive path from risk.json b.paths (also a folder that overlaps one)', () => {
    const r = taskRisk(task(1, 'docs/a.md, core/dispatch/x.mjs').body, { wq, riskCfg });
    assert.equal(r.level, 'B'); assert.ok(r.why.includes('sensitive')); assert.deepEqual(r.paths, ['core/dispatch/x.mjs']);
    assert.equal(taskRisk(task(1, 'core').body, { wq, riskCfg }).level, 'B');
    assert.equal(taskRisk(task(1, 'CLAUDE.md').body, { wq, riskCfg }).level, 'B');
  });
  test('B: Opus-only path (forbiddenTouches of the work queue)', () => {
    assert.ok(taskRisk(task(1, '.github/workflows/x-tap.yml').body, { wq, riskCfg }).why.includes('opus'));
  });
  test('B: a code file in the content scope may hold an endpoint (no diff to read yet)', () => {
    assert.ok(taskRisk(task(1, 'src/feature.ts').body, { wq, riskCfg }).why.includes('content'));
  });
  test('unknown touches = B: missing, empty, no header, bad header, unsafe path, no risk config, no Opus-only list', () => {
    for (const body of [task(1, undefined).body, task(1, '').body, '# bez hlavičky', '<!-- prompt-meta v1\nnonsense\n-->', task(1, '../x').body, task(1, '/etc/x').body]) {
      assert.deepEqual(taskRisk(body, { wq, riskCfg }).why.includes('unknown'), true, body);
    }
    assert.equal(taskRisk(task(1, 'docs/a.md').body, { wq, riskCfg: null }).level, 'B');
    assert.equal(taskRisk(task(1, 'docs/a.md').body, { wq, riskCfg: { b: { paths: [], accounts: [] } } }).level, 'B');
    const noOpus = { ...wq, limits: { ...wq.limits, day: { ...wq.limits.day, opusOnlyTouches: undefined, forbiddenTouches: undefined } } };
    assert.equal(taskRisk(task(1, 'docs/a.md').body, { wq: noOpus, riskCfg }).level, 'B');
  });
});

describe('riskGuardPlan', () => {
  test('A stays, B is listed', () => {
    const plan = riskGuardPlan({ issues: [task(1, 'docs/a.md'), task(2, 'core/x.mjs')] }, { wq, riskCfg, actors: ACTORS });
    assert.deepEqual(plan.map((p) => [p.number, p.source]), [[2, 7]]);
  });
  test('a foreign issue (no source mark), a draft, a closed one and a PR are never listed', () => {
    const foreign = task(1, 'core/x.mjs', { body: `${head('core/x.mjs')}# no mark` });
    const draft = task(2, 'core/x.mjs', { labels: [{ name: wq.labels.prompt }, { name: navrh }] });
    assert.equal(riskGuardPlan({ issues: [foreign, draft, task(3, 'core/x.mjs', { state: 'closed' }), task(4, 'core/x.mjs', { pull_request: {} })] }, { wq, riskCfg, actors: ACTORS }).length, 0);
  });
  test('T100i (#1182): asked once is not approved; only a "yes" to this text is, and a stranger cannot fake any of it', () => {
    const say = (login, body, more = {}) => ({ id: 1, user: { login, type: 'User' }, body, created_at: '2026-12-13T10:00:00Z', updated_at: '2026-12-13T10:00:00Z', ...more }), c = (login, mark) => say(login, `${mark}\nx`);
    const asked = (...comments) => riskGuardPlan({ issues: [task(1, 'core/x.mjs', { comments })] }, { wq, riskCfg, actors: ACTORS }).map((p) => p.asked);
    assert.deepEqual([asked(c(OWNER, RISK_GUARD_MARK)), asked(c(OWNER, RISK_GUARD_MARK), say(OWNER, 'ano'), c(OWNER, APPROVE_MARK))], [['asked'], []]);
    const AI = { performed_via_github_app: { id: 1, slug: 'claude' } }, ROBOT = { user: { login: 'github-actions[bot]', type: 'Bot' } }, mark = `${APPROVE_MARK}\nx`;
    for (const more of [[say(OWNER, mark)], [say(OWNER, mark, AI)], [say('', mark, ROBOT)], [say(OWNER, 'ano', AI), say(OWNER, mark, AI)], [say('cizi', 'ano'), say(OWNER, mark)], [say(OWNER, mark, AI), say(OWNER, 'ano')], [say(OWNER, 'ano'), say(OWNER, 'ne'), say(OWNER, mark, AI)]])
      assert.deepEqual(asked(c(OWNER, RISK_GUARD_MARK), ...more), ['asked'], `a mark without a "yes" of the person in front of it says nothing: ${JSON.stringify(more)}`);
    assert.deepEqual([asked(c('cizi', RISK_GUARD_MARK)), asked(c(OWNER, RISK_GUARD_MARK), c('cizi', APPROVE_MARK)), asked(c(OWNER, APPROVE_MARK), c(OWNER, RISK_GUARD_MARK))], [[''], ['asked'], ['asked']]);
  });
  test('ideaSourceOf: only a complete mark with a number', () => {
    assert.equal(ideaSourceOf(`x ${SRC} y`), 7);
    for (const b of ['', null, 'teamwain-idea-source: #7', '<!-- teamwain-idea-source: #x -->', '<!-- teamwain-idea-source: # -->']) assert.equal(ideaSourceOf(b), 0);
  });
});

describe('zadavatelRiskStep', () => {
  test('shadow: nothing is written, but the snapshot already shows B as a draft (it cannot start)', async () => {
    const a = task(1, 'docs/a.md'); const b = task(2, 'core/x.mjs');
    const r = await run([a, b]);
    assert.match(r.lines.join('\n'), /stín: zadání #2 .* riziko B/);
    assert.ok(!r.lines.join('\n').includes('#1'));
    assert.deepEqual(b.labels.includes(pripraveno), false); assert.ok(b.labels.includes(navrh));
    assert.ok(a.labels.some((l) => (l.name ?? l) === pripraveno));
  });
  test('live: one PUT of the labels (others kept, ready replaced by draft) + a human comment; A is not written', async () => {
    const b = task(2, 'core/x.mjs', { labels: [{ name: wq.labels.prompt }, { name: pripraveno }, { name: 'prio' }] });
    const gh = fakeGh({ 2: { ...b }, 1: task(1, 'docs/a.md') });
    const r = await run([task(1, 'docs/a.md'), b], { client: gh, write: true });
    const put = gh.calls.filter((c) => c.method === 'PUT');
    assert.equal(put.length, 1);
    assert.deepEqual(put[0].body.labels, [wq.labels.prompt, 'prio', navrh]);
    const post = gh.calls.filter((c) => c.method === 'POST');
    assert.equal(post.length, 1);
    assert.ok(post[0].body.body.startsWith(RISK_GUARD_MARK));
    assert.match(post[0].body.body, /Tenhle krok potřebuje tvoje schválení, protože sahá na citlivé cesty `core\/x\.mjs`/);
    assert.ok(!gh.calls.some((c) => /issues\/1(\/|$)/.test(c.path)), 'A task is never touched');
    assert.match(r.lines.join('\n'), /zadání #2 \(z nápadu #7\): riziko B/);
  });
  test('live: the labels changed since the snapshot (no longer ready) → nothing is written', async () => {
    const b = task(2, 'core/x.mjs');
    const gh = fakeGh({ 2: { ...b, labels: [{ name: navrh }] } });
    const r = await run([b], { client: gh, write: true });
    assert.equal(gh.calls.filter((c) => c.method !== 'GET').length, 0);
    assert.match(r.lines.join('\n'), /štítky se mezitím změnily/);
  });
  test('live: a failed write does not throw, reports a number and keeps the task out of this tick', async () => {
    const b = task(2, 'core/x.mjs');
    const gh = fakeGh({ 2: { ...b } }, { failPut: true });
    const r = await run([b], { client: gh, write: true });
    assert.match(r.lines.join('\n'), /zadání #2: vrácení do .* selhalo \(HTTP 403\)/);
    assert.ok(!b.labels.includes(pripraveno));
    assert.equal(gh.calls.some((c) => c.method === 'POST'), false, 'no comment when the labels were not changed');
  });
  test('the second tick does nothing: the issue is a draft now', async () => {
    const b = task(2, 'core/x.mjs');
    const gh = fakeGh({ 2: { ...b } });
    await run([b], { client: gh, write: true });
    b.comments = [{ user: { login: OWNER }, body: gh.calls.find((c) => c.method === 'POST').body.body }]; // the next snapshot carries the guard's question (#750)
    const again = await run([b], { client: fakeGh({}), write: true });
    assert.deepEqual(again.lines, []);
  });
  test('the comment: both languages, only kinds and safe paths (the text of the task never goes in)', () => {
    const plan = { number: 2, source: 7, why: ['unknown', 'opus'], paths: ['core/approval/x.mjs'] };
    for (const lang of ['cs', 'en']) {
      const t = riskGuardComment(plan, { wq, lang });
      assert.ok(t.startsWith(RISK_GUARD_MARK)); assert.ok(t.includes('core/approval/x.mjs')); assert.ok(!t.includes('dispatch.riskGuard'));
    }
    assert.ok(riskGuardComment(plan, { wq, lang: 'en' }).includes('needs your approval'));
    assert.deepEqual(taskRisk(task(1, 'core/**, a b`x').body, { wq, riskCfg }).paths.filter((p) => p.includes('`')), []);
  });
});
