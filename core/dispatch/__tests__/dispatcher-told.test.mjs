// T238 (#1536): the Dispatcher itself (`main`) over the project `teamwain init` leaves: the message about a stopped change is written by a live tick, once, and by nothing else.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { initIn, tmp } from '#core/init/__tests__/helpers.mjs';
import { loadDispatcherContext } from '../dispatcher-context.mjs';
import { readLedger } from '../dispatch-ledger.mjs';
import { main } from '../dispatcher.mjs';

const SHA = 'a'.repeat(40);
const T0 = Date.parse('2026-12-15T12:00:00Z');
const iso = (min) => new Date(T0 + min * 60_000).toISOString();
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** Risk B, plain enough for Sonnet, its REPORT waits for the review; and a STOP that only Opus may read. */
const RISK_B = { file: 'package.json', comment: '## REPORT for Chat\nx' };

/** Runs `main` once per item of `ticks` (`{ cmd, mode, control }`), 15 minutes apart, over one fake GitHub with one stopped change (`riskB`: a waiting risk B change and a STOP instead). `taken` = does the provider take a start? */
async function run(ticks, { watch = null, riskB = null, taken = true, check = () => ({ ok: true }) } = {}) {
  const dir = tmp(); dirs.push(dir);
  assert.equal(initIn(dir, '--dispatch', 'actions').code, 0);
  const ctx = loadDispatcherContext(dir, { env: {} });
  for (const k of Object.keys(ctx.files)) ctx.files[k] = join(dir, `state-${k}.json`);
  ctx.paths.mode = join(dir, 'mode');
  for (const m of [watch ?? []].flat()) ctx.cfg.routines[`chat-${m}`] = { druh: 'chat', model: m, enabled: true };
  if (riskB) Object.assign(ctx.cfg.model, { reviewOpusPaths: ['secret/**'], reviewOpusContentPaths: ['code/**'], reviewOpusPatterns: ['token'] }); // without these rules every risk B change goes to Opus
  const repo = ctx.cfg.repo; const [login] = ctx.actors;
  const user = { login, type: 'User' };
  const comments = [{ id: 1, user, created_at: iso(-120), updated_at: iso(-120), html_url: 'https://github.com/x/pull/7#c1', body: `## REVIEW — needs Chat\n<!-- recenzent:${SHA} -->\n| works | not verified |` }];
  if (riskB) comments[0].body = riskB.comment;
  const stop = riskB ? { 50: { title: 'S', body: 'x', labels: ['prompt', ctx.wq.labels.state.navrh], user } } : {};
  const stopComment = { id: 5, user, created_at: iso(-60), updated_at: iso(-60), body: '## DAY — STOP\nx', performed_via_github_app: { slug: 'claude' } };
  const pull = { number: 7, state: 'open', draft: true, title: 'T', body: 'Refs #1', labels: [], user, html_url: 'https://github.com/x/pull/7', created_at: iso(-400), updated_at: iso(-120), head: { sha: SHA, ref: 'b', repo: { full_name: repo } }, base: { sha: 'b'.repeat(40), ref: 'main' } };
  const gh = fakeGithub({ issues: { 1: { title: 'T', body: 'x', labels: [] }, ...stop }, comments: { 7: comments, 50: [stopComment] }, pulls: { 7: { pull, files: [{ filename: riskB?.file ?? 'README.md', status: 'modified', patch: '+x' }] } } });
  const posts = []; const labels = []; const fired = [];
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  let minute = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url)); const path = u.pathname.replace(`/repos/${repo}`, ''); const method = init.method ?? 'GET';
    if (method === 'GET' && path === '/pulls') return json(u.searchParams.get('state') === 'open' && Number(u.searchParams.get('page') ?? 1) === 1 ? [pull] : []);
    if (method === 'GET' && path === `/commits/${SHA}`) return json({ sha: SHA, parents: [], commit: { committer: { date: iso(-300) } } });
    if (method === 'GET' && path === '/labels/needs-human') return json({ name: 'needs-human' });
    if (method === 'POST' && path === '/issues/7/comments') { const { body } = JSON.parse(init.body); posts.push(body); comments.push({ id: 90 + posts.length, user, created_at: iso(minute), body }); return json({}, 201); }
    if (method === 'POST' && path === '/issues/7/labels') { labels.push(...JSON.parse(init.body).labels); return json([]); } // the snapshot keeps no label: only the mark and the ledger stop a second message
    return gh.fetchImpl(url, init);
  };
  const ledger = join(dir, 'ledger.jsonl'); const outs = [];
  for (const { cmd = 'tick', mode = 'live', control = null } of ticks) {
    writeFileSync(ctx.paths.mode, mode);
    if (control) writeFileSync(ctx.files.control, JSON.stringify(control));
    const out = [];
    const code = await main([cmd, '--now', iso(minute), '--ledger', ledger], { root: dir, write: (s) => out.push(s), env: {}, deps: {
      ctx, check, daemon: null, makeClient: () => ghClient({ token: 't', repo, fetchImpl, retries: 0 }),
      adapters: { notify: { send: async () => ({ sent: true }) }, sessions: { fire: async ({ routine }) => { fired.push(routine); return taken ? { fired: true, id: 's', http: 200 } : { fired: false, http: 500, error: 'x' }; } } } } });
    assert.equal(code, 0, out.join('\n'));
    outs.push(out.join('\n')); minute += 15;
  }
  return { posts, labels, fired, outs, rows: readLedger(ledger).filter((e) => e.mode === 'skript') };
}

describe('T238: the message without an AI is wired into the Dispatcher', () => {
  test('two live ticks of the starter: one message, one label, one row of the ledger', async () => {
    const r = await run([{}, {}]);
    assert.equal(r.posts.length, 1, r.outs.join('\n'));
    assert.match(r.posts[0], new RegExp(`^[^\\n]+\\n<!-- hlidka-clovek:${SHA} -->\\n`));
    assert.deepEqual([r.labels, r.fired, r.rows.length], [['needs-human'], [], 1]);
    assert.match(r.outs[0], /zastavená změna #7: zpráva člověku napsaná/);
  });
  test('a shadow tick and `stav` write nothing', async () => {
    const r = await run([{ mode: 'shadow' }, { cmd: 'stav' }]);
    assert.deepEqual([r.posts, r.labels, r.rows], [[], [], []]);
    assert.match(r.outs[0], /stín: zastavená změna #7/);
  });
  test('a manual pause (⛔): nothing until it ends', async () => {
    const r = await run([{ control: { paused: true } }]);
    assert.deepEqual([r.posts, r.labels], [[], []]);
    assert.match(r.outs[0], /zpráva člověku: stupeň ⛔/);
    assert.equal((await run([{ control: { paused: true } }, { control: { paused: false } }])).posts.length, 1);
  });
  test('a watch with a token writes the message itself; without one the script does', async () => {
    const ready = await run([{}], { watch: 'opus' });
    assert.deepEqual([ready.fired, ready.posts], [['chat-opus'], []]);
    const without = await run([{}, {}], { watch: 'opus', check: (routine) => (routine === 'chat-opus' ? { error: 'missing token' } : { ok: true }) });
    assert.deepEqual([without.fired, without.posts.length], [[], 1]);
  });
  test('the tick knows that Opus has no token: a failed risk B start on Sonnet is tried again although a STOP waits for Opus', async () => {
    const r = await run([{}, {}, {}, {}], { watch: ['sonnet', 'opus'], riskB: RISK_B, taken: false, check: (routine) => (routine === 'chat-opus' ? { error: 'missing token' } : { ok: true }) });
    assert.deepEqual(r.fired, ['chat-sonnet', 'chat-sonnet'], r.outs.join('\n'));
  });
});
