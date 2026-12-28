// T23e (#484): the Dispatcher tick is the caller of the estimate - a live tick with a usage ledger of >= 5 tasks writes ONE estimate comment on a fresh idea; an unreadable ledger never fails the tick.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../dispatcher.mjs';
import { loadDispatcherContext } from '../dispatcher-context.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { IDEA_LABEL } from '#core/human/constants.mjs';
import { usageLedgerPath, appendUsage } from '../usage-ledger.mjs';
import { ESTIMATE_MARK } from '../dispatch-estimate.mjs';
import { repair, OWNER } from './work-helpers.mjs';

const NOW = '2026-12-15T12:00:00Z';
const day = (n) => new Date(Date.parse(NOW) - n * 86_400_000).toISOString();

/** A live tick over the sample project with the role Zadavatel on; `posts` collects the comments the Dispatcher writes. */
async function tick({ rows, breakLedger = false }) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-estimate-'));
  try {
    const ctx = loadDispatcherContext(FIXTURE_PROJECT, { repair });
    for (const k of Object.keys(ctx.files)) ctx.files[k] = join(dir, `${k}.json`);
    ctx.cfg.routines.zadavatel = { druh: 'zadavatel', model: 'sonnet', enabled: true };
    ctx.paths.mode = join(dir, 'mode'); writeFileSync(ctx.paths.mode, 'live');
    const ledger = join(dir, 'ledger.jsonl');
    if (breakLedger) mkdirSync(usageLedgerPath(ledger)); // a directory instead of the file: readUsage throws
    else if (rows.length) appendUsage(usageLedgerPath(ledger), rows);
    const gh = fakeGithub({ issues: { 7: { labels: [IDEA_LABEL], body: 'chci tlačítko', user: { login: OWNER, type: 'User' } } } });
    const posts = [];
    const fetchImpl = async (url, init = {}) => {
      const m = String(url).match(/\/issues\/(\d+)\/comments$/);
      if (m && init.method === 'POST') { posts.push(JSON.parse(init.body).body); return new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } }); }
      return gh.fetchImpl(url, init);
    };
    const out = [];
    const code = await main(['tick', '--now', NOW, '--ledger', ledger], { root: FIXTURE_PROJECT, write: (s) => out.push(s), env: {}, deps: { ctx, makeClient: () => ghClient({ token: 't', repo: 'acme/proj', fetchImpl, retries: 0 }), adapters: { notify: { send: async () => ({ sent: true }) }, sessions: { fire: async () => ({ fired: true, id: 's1', http: 200 }) } }, check: () => ({ ok: true }), daemon: null } });
    return { code, posts, out: out.join('\n') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const row = (issue, pct) => ({ issue, role: 'implementator-sonnet', model: 'sonnet', pctWeek: pct, ts: day(1), run: `r${issue}`, estimated: false });

describe('dispatcher tick: price estimate before the Zadavatel', () => {
  test('a ledger of 5 tasks: one comment with the mark and the figures', async () => {
    const r = await tick({ rows: [1, 2, 3, 4, 5].map((i) => row(i, 2)) });
    const est = r.posts.filter((b) => b.startsWith(ESTIMATE_MARK));
    assert.equal(r.code, 0);
    assert.equal(est.length, 1);
    assert.match(est[0], /≈ 1 sessions? ≈ 2 %/); // median 2 % per task, 1 session
    assert.doesNotMatch(est[0], /not measured|nemám/i);
  });
  test('no history: the comment says "not measured yet"', async () => {
    const r = await tick({ rows: [] });
    const est = r.posts.filter((b) => b.startsWith(ESTIMATE_MARK));
    assert.equal(est.length, 1);
    assert.match(est[0], /not measured yet|nemám/i);
  });
  test('an unreadable usage ledger does not fail the tick (no number is made up)', async () => {
    const r = await tick({ rows: [], breakLedger: true });
    assert.equal(r.code, 0);
    assert.match(r.posts.find((b) => b.startsWith(ESTIMATE_MARK)) ?? '', /not measured yet|nemám/i);
  });
});
