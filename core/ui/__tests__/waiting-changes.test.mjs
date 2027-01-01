// T86b1 (#799): "Waiting for you" shows the changes that really wait - the state from the linked issue, the verdict of the review for the current head.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildActivity } from '../status.mjs';
import { buildPulpit, reviewState } from '../pulpit.mjs';
import { editedReviewText } from '#core/approval/team.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';

const ROOT = fileURLToPath(new URL('../../fixtures/project/', import.meta.url));
const REPO = 'acme/demo';
const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const labels = (...n) => n.map((name) => ({ name }));
const issue = (number, state = 'open', l = labels('prompt', 'prompt:review')) => ({ number, state, labels: l, html_url: `https://github.com/${REPO}/issues/${number}`, user: { login: 'owner' } });
const pr = (number, body, extra = {}) => ({ number, body, labels: [], head: { sha: SHA, repo: { full_name: REPO } }, html_url: `https://github.com/${REPO}/pull/${number}`, ...extra });
const activity = async (prs, issues = [issue(5)]) => (await buildActivity({ api: async () => issues, repo: REPO, root: ROOT, prs })).filter((a) => a.kind === 'pr');
const states = async (prs, issues) => (await activity(prs, issues)).map((a) => `${a.number}:${a.status}`);
const TRUST = { actors: ['owner'] };
const comment = (body, login = 'owner') => ({ user: { login }, body, created_at: '2026-12-22T10:00:00Z', updated_at: '2026-12-22T10:00:00Z' });
const verdict = (head, sha = SHA, mark = 'recenzent', login) => comment(`${head}\n\n<!-- ${mark}:${sha} -->`, login);
const state = (comments, o = {}) => reviewState(comments, { sha: SHA, trust: TRUST, ...o });

test('a change without its own state label takes the state of the linked open issue (Refs / Closes)', async () => {
  assert.deepEqual(await states([pr(13, 'Refs #5'), pr(14, 'closes #5'), pr(15, 'Fixes: #5')]), ['13:review', '14:review', '15:review']);
});

test('the own label of the change wins over the issue', async () => {
  assert.deepEqual(await states([pr(13, 'Refs #5', { labels: labels('prompt:bezi') })]), ['13:running']);
});

test('no state from another repository, a closed or unqueued issue, or a change from a fork', async () => {
  assert.deepEqual(await states([pr(13, 'Refs other/repo#5'), pr(14, 'Closes other/repo#5')]), []);
  assert.deepEqual(await states([pr(13, 'Refs #5')], [issue(5, 'closed')]), []);
  assert.deepEqual(await states([pr(13, 'Refs #6')]), []);
  assert.deepEqual(await states([pr(13, 'Refs #5', { head: { sha: SHA, repo: { full_name: 'evil/demo' } } })]), []);
});

test('a positive verdict: chat-ok and `schváleno`, in either language', () => {
  assert.equal(state([verdict('## RECENZE — OK (Chat)', SHA, 'chat-ok')]), 'ok');
  assert.equal(state([verdict('## RECENZE — schváleno (riziko A)')]), 'ok');
  assert.equal(state([verdict('## REVIEW — approved (risk A), no label')]), 'ok');
});

test('a mark alone, a negative or undecided verdict is never `ok`; the newest verdict wins', () => {
  assert.equal(state([comment(`see <!-- chat-ok:${SHA} -->`)]), 'unknown');
  assert.equal(state([verdict('## RECENZE — oprav')]), 'fail');
  assert.equal(state([verdict('## RECENZE — oprav', SHA, 'chat-ok')]), 'unknown');
  assert.equal(state([verdict('## RECENZE — riziko B, review dělá Chat')]), 'unknown');
  const ok = verdict('## RECENZE — schváleno (riziko A)');
  assert.equal(state([ok, verdict('## RECENZE — oprav')]), 'fail');
  assert.equal(state([ok, verdict('## RECENZE — potřebuje Chat')]), 'unknown');
  assert.equal(state([verdict('## RECENZE — oprav'), ok]), 'ok');
});

test('an old commit, a stranger or a full page of comments confirms nothing', () => {
  assert.equal(state([verdict('## RECENZE — OK', OLD, 'chat-ok'), verdict('## RECENZE — schváleno', OLD)]), 'unknown');
  assert.equal(state([verdict('## RECENZE — OK', SHA, 'chat-ok', 'mallory'), verdict('## RECENZE — schváleno', SHA, 'recenzent', 'mallory')]), 'unknown');
  assert.equal(state([verdict('## RECENZE — schváleno'), verdict('## RECENZE — oprav', SHA, 'recenzent', 'mallory')]), 'ok');
  assert.equal(state([verdict('## RECENZE — schváleno')], { trust: undefined }), 'unknown');
  assert.equal(state([verdict('## RECENZE — schváleno'), ...Array(99).fill(comment('x'))]), 'unknown');
});

test('a team: the author of the task cannot confirm it with chat-ok, another reviewer can', () => {
  const o = { trust: { actors: ['owner', 'second'] }, authors: ['owner'] };
  assert.equal(state([verdict('## RECENZE — OK', SHA, 'chat-ok')], o), 'unknown');
  assert.equal(state([verdict('## RECENZE — OK', SHA, 'chat-ok', 'second')], o), 'ok');
});

test('buildPulpit: an AI change labelled only on its issue waits for the person; a returned one (`oprav`) does not', async () => {
  const change = pr(13, 'Refs #5', { changed_files: 1 });
  const api = async (m, p) => {
    if (p.includes('/issues?state=open&labels=prompt')) return [issue(5)];
    if (/\/pulls\/13$/.test(p)) return change;
    if (p.includes('/issues/13/comments')) return [verdict('## RECENZE — oprav')];
    return [];
  };
  const list = await buildActivity({ api, repo: REPO, root: ROOT, prs: [change] });
  const out = await buildPulpit({ api, repo: REPO, root: ROOT, config: { trust: TRUST }, activity: list, lang: 'cs' });
  assert.deepEqual(out.approvals, []);
});

test('buildPulpit: returned changes are dropped before the cap, so they do not push out the waiting ones', async () => {
  const api = async (m, p) => {
    const one = p.match(/\/pulls\/(\d+)$/);
    if (one) return pr(Number(one[1]), 'Refs #5', { changed_files: 1 });
    const c = p.match(/\/issues\/(\d+)\/comments/);
    if (c) return Number(c[1]) <= 5 ? [verdict('## RECENZE — oprav')] : [];
    return [];
  };
  const list = Array.from({ length: 10 }, (_, i) => ({ kind: 'pr', status: 'review', number: i + 1 }));
  const out = await buildPulpit({ api, repo: REPO, root: ROOT, config: { trust: TRUST }, activity: list, lang: 'cs' });
  assert.deepEqual(out.approvals.map((a) => a.number), [6, 7, 8, 9, 10]);
});

test('a returned (ship-blocked) or handed-over (needs-human) change never waits for an approval', async () => {
  for (const name of ['ship-blocked', 'needs-human']) {
    assert.deepEqual(await states([pr(13, 'Refs #5', { labels: labels(name) })]), [], name);
    assert.deepEqual(await states([pr(13, 'Refs #5', { labels: labels(name, 'prompt:review') })]), [], name);
  }
  assert.deepEqual(await states([pr(13, 'Refs #5', { labels: labels('needs-human', 'prompt:blokovano') })]), ['13:blocked']);
});

test('ready-to-ship waits for the person only with risk B and no approval yet, or with a changed workflow', async () => {
  const ready = pr(13, 'Refs #5', { labels: labels('ready-to-ship'), base: { ref: 'main' } });
  const run = async (file) => {
    const api = async (m, p) => {
      if (p.includes('/issues?')) return [issue(5)];
      if (p.includes('/pulls/13/files')) return [{ filename: file, status: 'modified', patch: '' }];
      if (p.includes('/compare/')) return { merge_base_commit: { sha: OLD }, commits: [] };
      if (p.includes('/statuses')) return [];
      if (p.includes('/contents/')) return { encoding: 'base64', content: '' };
      return { parents: [] };
    };
    return (await buildActivity({ api, repo: REPO, root: ROOT, prs: [ready] })).filter((a) => a.kind === 'pr').map((a) => a.status);
  };
  assert.deepEqual(await run('notes/readme.txt'), [], 'risk A merges by itself');
  assert.deepEqual(await run('package.json'), ['review'], 'risk B waits for the tap');
  assert.deepEqual(await run('.github/workflows/x.yml'), ['review'], 'a workflow needs an approval');
});

// T267 (#1604): anybody with write access can edit the comment of another person and the login under it stays.
const edited = (c) => ({ ...c, updated_at: '2026-12-22T11:00:00Z' });

test('one trusted account: an edited review confirms nothing, an unedited one does, an edited finding still stops', () => {
  for (const ok of [verdict('## RECENZE — OK', SHA, 'chat-ok'), verdict('## RECENZE — schváleno (riziko A)')]) {
    assert.equal(state([ok]), 'ok');
    assert.equal(state([edited(ok)]), 'unknown');
    assert.equal(state([edited(ok), ok]), 'ok', 'a new comment repairs it');
    assert.equal(state([ok, edited(verdict('## RECENZE — oprav'))]), 'fail');
    assert.equal(state([verdict('## RECENZE — oprav'), edited(ok)]), 'fail', 'an edited approval does not cover a finding');
  }
});

test('the card says why an edited review does not count, and only then', async () => {
  const card = async (comments) => {
    const change = pr(13, 'Refs #5', { changed_files: 1 });
    const api = async (m, p) => (/\/pulls\/13$/.test(p) ? change : p.includes('/issues/13/comments') ? comments : []);
    const { approvals } = await buildPulpit({ api, repo: REPO, root: ROOT, config: { trust: TRUST }, activity: [{ kind: 'pr', status: 'review', number: 13 }], lang: 'cs' });
    return approvals[0];
  };
  const ok = verdict('## RECENZE — schváleno (riziko A)');
  const bad = await card([edited(ok)]);
  assert.equal(bad.checks.review, 'unknown');
  for (const l of LANGUAGES) assert.ok(bad.changes[l].text.endsWith(editedReviewText(l)), l);
  for (const comments of [[ok], [], [edited(verdict('## RECENZE — potřebuje Chat'))], [edited(ok), ok]]) {
    assert.ok(!(await card(comments)).changes.cs.text.includes(editedReviewText('cs')));
  }
});
