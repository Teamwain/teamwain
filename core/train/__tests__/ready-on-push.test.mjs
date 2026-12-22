// Ported from <upstream> scripts/release/__tests__/ready-on-push.test.mjs (READY-PO-PUSHI-1, #1642): readyOnPush removes `ready-to-ship` after a push that is not derived - node --test,
// no network (fake GitHub). Port: config = the fixture train data, repo acme/demo, default branch `main` (a REQUIRED option - a missing one throws; extra test below).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readyOnPush } from '#core/train/ready-on-push.mjs';
import { BOT_LOGIN } from '#core/train/captain.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

const cfg = trainConfig();
const REPO = 'acme/demo';
const DB = 'main';
const S = (c) => c.repeat(40);
const A = S('a'); // approved head
const M = S('b'); // default-branch-side parent
const NEW = S('c'); // new head

/** Fake world: PR #7 labelled at 10:00:10, approved head A (= `github.event.before`), current head `head` (`headDate` = committer date from the client). */
function world({ head = NEW, labels = ['ready-to-ship'], fork = false, state = 'open', merge = null, headDate = '2026-11-23T11:00:00Z' } = {}) {
  const st = { labels: [...labels], log: [], comments: [] };
  const commitsApi = { [A]: { sha: A, parents: [], commit: { committer: { date: '2026-11-23T10:00:00Z' } } } };
  if (merge) commitsApi[head] = { sha: head, parents: [{ sha: A }, { sha: M }], commit: { committer: { date: headDate } } };
  else commitsApi[head] = { sha: head, parents: [{ sha: A }], commit: { committer: { date: headDate } } };
  const gh = {
    repo: REPO,
    async call(method, path, body) {
      st.log.push([method, path]);
      if (method === 'GET' && path === '/pulls/7') return { state, head: { sha: head, repo: { full_name: fork ? 'x/y' : REPO } }, labels: st.labels.map((name) => ({ name })) };
      const c = /^\/commits\/([0-9a-f]{40})$/.exec(path);
      if (method === 'GET' && c) return commitsApi[c[1]];
      if (method === 'GET' && path.startsWith(`/compare/${M}...${DB}`)) return { status: 'ahead', behind_by: 0 };
      if (method === 'GET' && path === `/compare/${M}...${A}`) return { files: [{ filename: 'a.txt' }] };
      if (method === 'GET' && path === `/compare/${A}...${M}`) return { files: [{ filename: 'b.txt' }] };
      if (method === 'POST' && path === '/issues/7/comments') { st.comments.push(body.body); return {}; }
      throw new Error(`unexpected ${method} ${path}`);
    },
    async raw(method, path) {
      st.log.push([method, path]);
      const name = decodeURIComponent(path.split('/labels/')[1] ?? '');
      if (method === 'DELETE' && st.labels.includes(name)) { st.labels = st.labels.filter((l) => l !== name); return { status: 200, data: [] }; }
      return { status: 404, data: {} };
    },
    async paginate(path) {
      st.log.push(['PAGINATE', path]);
      if (path.endsWith('/events')) return [{ event: 'labeled', label: { name: 'ready-to-ship' }, actor: { login: 'repairer-user' }, created_at: '2026-11-23T10:00:10Z' }];
      if (path.endsWith('/commits')) return [commitsApi[A], commitsApi[head]].filter((x, i, a) => a.indexOf(x) === i).map((x) => ({ sha: x.sha, commit: x.commit }));
      return [];
    },
  };
  return { gh, st };
}

// parity: Opravář (repairer-user) pushne novou hlavu → ready-to-ship sundán + jeden komentář
test('the Repairer pushes a new head -> ready-to-ship removed + one comment', async () => {
  const { gh, st } = world();
  const r = await readyOnPush(gh, cfg, 7, { sender: 'repairer-user', before: A, defaultBranch: DB });
  assert.equal(r.removed, true, r.reason);
  assert.deepEqual(st.labels, []);
  assert.equal(st.comments.length, 1);
  assert.ok(st.comments[0].includes(NEW.slice(0, 8)));
});

// parity: push od github-actions[bot] → beze změny (mutace: bez kontroly sender by tenhle test padl)
test('a push by github-actions[bot] -> no change (mutation: without the sender check this test would fail)', async () => {
  const { gh, st } = world();
  const r = await readyOnPush(gh, cfg, 7, { sender: BOT_LOGIN, before: A, defaultBranch: DB });
  assert.equal(r.removed, false);
  assert.deepEqual(st.labels, ['ready-to-ship']);
  assert.equal(st.comments.length, 0);
});

// parity: čistý merge masteru do schválené hlavy → beze změny
test('a clean merge of the default branch into the approved head -> no change', async () => {
  const { gh, st } = world({ merge: true });
  const r = await readyOnPush(gh, cfg, 7, { sender: 'repairer-user', before: A, defaultBranch: DB });
  assert.equal(r.removed, false, r.reason);
  assert.deepEqual(st.labels, ['ready-to-ship']);
});

// parity: PR bez ready-to-ship → beze změny
test('a PR without ready-to-ship -> no change', async () => {
  const { gh, st } = world({ labels: [] });
  assert.equal((await readyOnPush(gh, cfg, 7, { sender: 'repairer-user', before: A, defaultBranch: DB })).removed, false);
  assert.equal(st.comments.length, 0);
});

// parity: needs-human → beze změny
test('needs-human -> no change', async () => {
  const { gh, st } = world({ labels: ['ready-to-ship', 'needs-human'] });
  assert.equal((await readyOnPush(gh, cfg, 7, { sender: 'repairer-user', before: A, defaultBranch: DB })).removed, false);
  assert.deepEqual(st.labels, ['ready-to-ship', 'needs-human']);
});

// parity: PR z forku → beze změny
test('a PR from a fork -> no change', async () => {
  const { gh, st } = world({ fork: true });
  assert.equal((await readyOnPush(gh, cfg, 7, { sender: 'repairer-user', before: A, defaultBranch: DB })).removed, false);
  assert.deepEqual(st.labels, ['ready-to-ship']);
});

// parity: zavřené PR → beze změny
test('a closed PR -> no change', async () => {
  const { gh } = world({ state: 'closed' });
  assert.equal((await readyOnPush(gh, cfg, 7, { sender: 'repairer-user', before: A, defaultBranch: DB })).removed, false);
});

// parity: commit vytvořený před štítkem, pushnutý po něm → ready-to-ship sundán (rozhoduje github.event.before, ne committer.date)
test('a commit made before the label, pushed after it -> ready-to-ship removed (decided by github.event.before, not committer.date)', async () => {
  const { gh, st } = world({ headDate: '2026-11-23T10:00:05Z' }); // client date before `labeled` (10:00:10)
  const r = await readyOnPush(gh, cfg, 7, { sender: 'repairer-user', before: A, defaultBranch: DB });
  assert.equal(r.removed, true, r.reason);
  assert.deepEqual(st.labels, []);
  assert.equal(st.comments.length, 1);
  assert.ok(!st.log.some(([, path]) => path.endsWith('/events') || path === '/pulls/7/commits'), JSON.stringify(st.log));
});

// Port change: no `master` default. A missing / invalid default branch throws BEFORE any API call (never a guess of the branch the merge is judged against).
test('missing or invalid defaultBranch -> error, no API call', async () => {
  const { gh, st } = world();
  for (const defaultBranch of [undefined, '', '-x', 'a..b']) {
    await assert.rejects(() => readyOnPush(gh, cfg, 7, { sender: 'repairer-user', before: A, defaultBranch }), /defaultBranch is required/);
  }
  assert.deepEqual(st.log, []);
  assert.deepEqual(st.labels, ['ready-to-ship']);
});

test('the default branch of the project goes to the derived-head comparison (not `master`)', async () => {
  const { gh, st } = world({ merge: true });
  await readyOnPush(gh, cfg, 7, { sender: 'repairer-user', before: A, defaultBranch: 'main' });
  assert.ok(st.log.some(([, p]) => p.startsWith(`/compare/${M}...main`)), JSON.stringify(st.log));
  assert.ok(!st.log.some(([, p]) => p.includes('...master')));
});

// PUSHWF-STITEK-1 (#2113): commit kapitána (strom otestované dávky, rodiče [schválená hlava, master]) se značkou `release-train/captain-sync`.
const TREE = S('d');
const RUN = 4242;
const RUN_URL = `https://github.com/${REPO}/actions/runs/${RUN}`;
/** Hlava NEW = commit kapitána; master-side M sdílí soubor s PR (cleanMerge by štítek sundal). Volby kazí jednu podmínku značky. */
function captainWorld({ creator = 'github-actions[bot]', from = A, tree = TREE, headTree = TREE, onMaster = true, run = {}, apiError = false, mark = true } = {}) {
  const st = { labels: ['ready-to-ship'], log: [], comments: [] };
  const headCommit = { sha: NEW, parents: [{ sha: A }, { sha: M }], commit: { tree: { sha: headTree }, committer: { date: '2026-12-03T20:00:00Z' } } };
  const runApi = { id: RUN, path: '.github/workflows/teamwain-captain.yml', event: 'schedule', head_branch: DB, repository: { full_name: REPO }, ...run };
  const gh = {
    repo: REPO,
    async call(method, path, body) {
      st.log.push([method, path]);
      if (method === 'GET' && path === '/pulls/7') return { state: 'open', head: { sha: NEW, repo: { full_name: REPO } }, labels: st.labels.map((name) => ({ name })) };
      if (method === 'GET' && path.startsWith(`/commits/${NEW}/statuses`)) {
        if (apiError) throw new Error('HTTP 502');
        return mark ? [{ context: 'release-train/captain-sync', state: 'success', creator: { login: creator }, description: `from=${from} tree=${tree}`, target_url: RUN_URL }] : [];
      }
      if (method === 'GET' && path === `/commits/${NEW}`) return headCommit;
      if (method === 'GET' && path === `/commits/${A}`) return { sha: A, parents: [], commit: { committer: { date: '2026-12-03T10:00:00Z' } } };
      if (method === 'GET' && path === `/compare/${M}...${DB}`) return onMaster ? { status: 'ahead', behind_by: 0 } : { status: 'diverged', behind_by: 3 };
      if (method === 'GET' && path === `/compare/${M}...${A}`) return { files: [{ filename: 'docs/platform/release-train.md' }] };
      if (method === 'GET' && path === `/compare/${A}...${M}`) return { files: [{ filename: 'docs/platform/release-train.md' }] };
      if (method === 'GET' && path === `/actions/runs/${RUN}`) return runApi;
      if (method === 'POST' && path === '/issues/7/comments') { st.comments.push(body.body); return {}; }
      throw new Error(`neočekávané ${method} ${path}`);
    },
    async raw(method, path) {
      st.log.push([method, path]);
      const name = decodeURIComponent(path.split('/labels/')[1] ?? '');
      if (method === 'DELETE' && st.labels.includes(name)) { st.labels = st.labels.filter((l) => l !== name); return { status: 200, data: [] }; }
      return { status: 404, data: {} };
    },
  };
  return { gh, st };
}
const pushWf = (gh, extra = {}) => readyOnPush(gh, cfg, 7, { sender: 'acme-dev', before: A, defaultBranch: DB, captainWorkflow: 'teamwain-captain.yml', ...extra });

test('#2113 (1) platná značka kapitána → štítek zůstane, ≤ 3 GET navíc proti dnešku (statuses, compare, run; commit sdílí resolveRealHead)', async () => {
  const { gh, st } = captainWorld();
  const r = await pushWf(gh);
  assert.equal(r.removed, false, r.reason);
  assert.match(r.reason, /commit kapitána/);
  assert.deepEqual(st.labels, ['ready-to-ship']);
  assert.equal(st.comments.length, 0);
  assert.equal(st.log.filter(([m, p]) => m === 'GET' && p !== '/pulls/7').length, 4, JSON.stringify(st.log));
});

for (const [name, opts] of [
  ['(2) značku zapsal člověk, ne github-actions[bot]', { creator: 'acme-dev' }],
  ['(3) from ve značce ≠ github.event.before', { from: S('e') }],
  ['(4) strom hlavy ≠ strom ze značky', { headTree: S('f') }],
  ['(5) 2. rodič není na masteru', { onMaster: false }],
  ['(6) běh v target_url je jiný workflow (PR testy)', { run: { path: '.github/workflows/teamwain-pr-tests.yml', event: 'pull_request' } }],
  ['(6b) běh kapitána z jiné větve', { run: { head_branch: 'claude/x' } }],
  ['(6c) běh jiného workflow z výchozí větve se stejnou událostí (schedule)', { run: { path: '.github/workflows/teamwain-flake-hunt.yml' } }],
  ['(7) chyba API při čtení statusů', { apiError: true }],
  ['bez značky (push Opraváře s merge masteru, průnik souborů)', { mark: false }],
]) {
  test(`#2113 ${name} → ready-to-ship sundán`, async () => {
    const { gh, st } = captainWorld(opts);
    const r = await pushWf(gh);
    assert.equal(r.removed, true, r.reason);
    assert.deepEqual(st.labels, []);
    assert.equal(st.comments.length, 1);
  });
}

test('#2113 (port) the captain workflow name is project data: without it (or with a bad one) no marker is trusted → ready-to-ship removed; another name than the run path → removed', async () => {
  for (const extra of [{ captainWorkflow: undefined }, { captainWorkflow: '../x.yml' }, { captainWorkflow: 'jiny.yml' }]) {
    const { gh, st } = captainWorld();
    const r = await pushWf(gh, extra);
    assert.equal(r.removed, true, JSON.stringify(extra));
    assert.deepEqual(st.labels, []);
  }
});
