// T267 (#1604): the facts of the Chat watch know a valid chat-ok in a team, exactly as the Dispatcher does. No network: a client from fixtures and a fake `gh` for the command line.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFacts, collectFacts } from '../bin/hlidka-fakta.mjs';
import { chatCandidates } from '../dispatch-chat.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { FIXTURE_PROJECT, REPO, loadDispatch, repair } from './work-helpers.mjs';

const H = 'a'.repeat(40);
const TRUST = { actors: ['anna', 'bob'] }; // anna wrote the task
const T = (min) => `2026-11-10T09:${String(min).padStart(2, '0')}:00Z`;
const NOW = new Date('2026-11-10T12:00:00Z');
const c = (login, body, min) => ({ id: min, user: { login }, body, created_at: T(min), updated_at: T(min) });
const report = c('anna', '## REPORT pro Chat\nx', 1);
const bare = c('bob', '## RECENZE — oprav\nx', 10);
const ok = (login) => c(login, `## RECENZE — OK (Chat, riziko B)\n<!-- chat-ok:${H} -->`, 20);
const approved = c('bob', `## RECENZE — schváleno (riziko A)\n<!-- recenzent:${H} -->`, 20);
const green = [{ name: 'ci', status: 'completed', conclusion: 'success' }];
const PULL = { number: 9, title: 'T', body: 'Refs #1', draft: true, user: { login: 'anna' }, labels: [], head: { sha: H, repo: { full_name: REPO } }, base: { sha: 'b'.repeat(40) } };

const facts = (comments, team) => buildFacts({
  pull: PULL, real: { shas: [H], date: '2026-11-10T08:00:00Z' }, comments, risk: 'B', now: NOW, actors: TRUST.actors, runs: green, rawFiles: [], scope: { status: 'ok', outside: [] }, ...team,
});
/** What GitHub answers to a read; `text` = the content of the changed file, `issue` = the task from Refs (null = unreadable). */
const answer = (path, { comments, text = 'x', title = 'T', issue = { number: 1, body: '', user: { login: 'anna' } } }) => {
  if (path.startsWith('/pulls/9/files')) return [{ filename: 'src/a.ts', status: 'modified', additions: 1, deletions: 1 }];
  if (path.startsWith('/pulls/9')) return { ...PULL, title };
  if (path.startsWith('/issues/9/comments')) return comments;
  if (path.startsWith('/issues/1/comments')) return [];
  if (path.startsWith('/issues/1')) return issue;
  if (path.includes('/check-runs')) return { check_runs: green };
  if (path.startsWith('/commits/')) return { sha: H, parents: [], commit: { committer: { date: '2026-11-10T08:00:00Z' } } };
  if (path.startsWith('/contents/')) return { type: 'file', encoding: 'base64', content: Buffer.from(text).toString('base64'), size: text.length };
  return null;
};
const collect = (comments, { trust = TRUST, riskCfg = null, ...data } = {}) => {
  const call = async (_m, path) => { const a = answer(path, { comments, ...data }); if (a === null) throw new Error(path); return a; };
  return collectFacts({ call, paginate: (path) => call('GET', path) }, 9, { riskCfg, train: trainConfig(), now: NOW, actors: trust.actors, trust, defaultBranch: 'main' });
};
/** Does the Dispatcher wake the watch for the same comments? */
const wakes = (comments, over = {}) => chatCandidates({ now: NOW, repo: REPO, prs: [{
  number: 9, draft: true, title: 'T', body: 'Refs #1', labels: [], user: 'anna', head: { sha: H, repoFull: REPO }, headDate: '2026-11-10T08:00:00Z', acceptShas: [H], files: ['src/a.ts'], risk: 'B',
  comments, teamTrust: TRUST, issueAuthors: ['anna'], ...over,
}] }, { cfg: loadDispatch(), repair, now: NOW, actors: TRUST.actors }).candidates.length > 0;

describe('T267: hlidka-fakta in a team of two', () => {
  const good = [report, bare, ok('bob')];
  const own = [report, bare, ok('anna')];
  test('a valid chat-ok behind a finding without its mark: nothing to do, as the Dispatcher says', async () => {
    assert.equal(wakes(good), false);
    const team = { teamTrust: TRUST, issueAuthors: ['anna'] };
    assert.deepEqual([facts(good, team).verdict, facts(good, team).chatOkForHead], ['nic', true]);
    const f = await collect(good);
    assert.deepEqual([f.verdict, f.chatOkForHead], ['nic', true], f.reason);
  });
  test('a chat-ok of the author of the task, or an unknown author, does not count (fail closed)', async () => {
    assert.equal(wakes(own), true);
    assert.equal((await collect(own)).verdict, 'doplnit-znacku');
    assert.equal(facts(good).verdict, 'doplnit-znacku', 'no facts about the team');
    assert.equal((await collect(good, { issue: null })).chatOkForHead, false);
    assert.equal((await collect(good, { trust: { ...TRUST, roles: { reviewers: ['anna'] } } })).verdict, 'doplnit-znacku', 'bob is no reviewer');
  });
  test('one trusted account: as before, the author of the task is not asked for', async () => {
    const mine = [report, { ...bare, user: { login: 'anna' } }, ok('anna')];
    const one = await collect(mine, { trust: { actors: ['anna'] }, issue: { number: 1, body: '' } });
    assert.equal(one.verdict, 'nic');
    assert.equal(one.apiCalls, (await collect(good)).apiCalls - 1);
  });
  test('the command line hands the trust of the project over', () => {
    const dir = mkdtempSync(join(tmpdir(), 't267-team-'));
    try {
      const root = join(dir, 'project');
      cpSync(FIXTURE_PROJECT, root, { recursive: true });
      const file = join(root, 'teamwain.config.json');
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), trust: TRUST }));
      const paths = ['/pulls/9', '/pulls/9/files', '/issues/9/comments', '/issues/1/comments', '/issues/1', `/commits/${H}`, `/commits/${H}/check-runs`, '/contents/src/a.ts'];
      const data = Object.fromEntries(paths.map((p) => [`repos/${REPO}${p}`, answer(p, { comments: good })]));
      writeFileSync(join(dir, 'gh'), `#!${process.execPath}\nconst d = ${JSON.stringify(data)}[process.argv[3].split('?')[0]];\nif (d === undefined) process.exit(1);\nconsole.log(JSON.stringify(d));\n`, { mode: 0o755 });
      const script = fileURLToPath(new URL('../bin/hlidka-fakta.mjs', import.meta.url));
      const out = execFileSync(process.execPath, [script, '9', '--only', '--repo', REPO, '--transport', 'gh'], { encoding: 'utf8', env: { ...process.env, TEAMWAIN_PROJECT_ROOT: root, PATH: `${dir}${delimiter}${process.env.PATH}` } });
      const f = JSON.parse(out);
      assert.deepEqual([f.verdict, f.chatOkForHead], ['nic', true], out);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

test('T267: `schváleno` behind a finding without its mark goes by the risk of the Dispatcher (content of the files), not by the paths alone', async () => {
  const cfg = loadRisk(FIXTURE_PROJECT);
  const riskCfg = { ...cfg, b: { ...cfg.b, contentScope: ['src/**'], contentPatterns: ['onCall'] } };
  const list = [report, bare, approved];
  const a = await collect(list, { riskCfg, text: 'export const a = 1;' });
  assert.deepEqual([a.risk, a.verdict, wakes(list, { risk: 'A' })], ['A', 'nic', false], a.reason);
  const b = await collect(list, { riskCfg, text: 'onCall(1)' });
  assert.deepEqual([b.risk, b.verdict, wakes(list)], ['B', 'doplnit-znacku', true], b.reason);
  // the paths alone say A, `[shared]` in the title makes it B for the Dispatcher
  const shared = await collect(list, { riskCfg: { ...cfg, b: { ...cfg.b, contentScope: ['api/**'] } }, title: '[shared] T' });
  assert.deepEqual([shared.risk, shared.verdict], ['B', 'doplnit-znacku'], shared.reason);
});
