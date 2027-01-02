// Ported from <upstream> scripts/ops/__tests__/factory-state.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l3): see docs/testy-parita-aliasy.json / docs/rozhodnuti/T2l3-hlidace.md
// DLUH-1B-STAV-START (#1092, bod 39): stav Teamwain skriptem — čistá logika nad snímkem + CLI s falešným GitHubem (jen GET). Bez sítě.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import './dispatch-helpers.mjs'; // pins the project root to the sample project (the loaders of release-train / pr-repair / work queue)
import { buildState as buildState0, renderText, prague, summarizeChecks, runsToChecks, loadFactorySnapshot as loadFactorySnapshot0 } from '../factory-state.mjs';

// Port: the owner (upstream: the constant OWNER_LOGIN) = `actors`; `defaultBranch` replaces the hard-wired master.
const ACTORS = ['OwnerBot'];
const buildState = (s, o) => buildState0(s, { actors: ACTORS, ...o });
const loadFactorySnapshot = (gh, o) => loadFactorySnapshot0(gh, { defaultBranch: 'main', ...o });

const H1 = 'a'.repeat(40);
const H2 = 'b'.repeat(40);
const OLD = 'c'.repeat(40);
const own = (body, at, id) => ({ id, user: { login: 'OwnerBot' }, body, created_at: at, updated_at: at });
const NOW = '2026-11-10T09:00:00Z';
const SECRET = 'TAJNY-TEXT-KOMENTARE';

const snap = () => ({
  now: NOW,
  prs: [
    { // REPORT novější než hlava, bez RECENZE
      number: 10, title: 'První PR s dost dlouhým titulkem '.repeat(4), draft: true, labels: [], body: 'Refs #1', headSha: H1, headDate: '2026-11-10T07:00:00Z', acceptShas: [H1],
      comments: [own(`## START — Issue #1 Cloud\n${SECRET}`, '2026-11-10T06:00:00Z', 1), own(`## REPORT pro Chat\n${SECRET}`, '2026-11-10T07:30:00Z', 2)], issueComments: [],
      checkRuns: [{ name: 'Docs Verify', status: 'completed', conclusion: 'success' }, { name: 'Build', status: 'in_progress' }], statuses: [],
    },
    { // chat-ok na starou hlavu
      number: 11, title: 'Druhé PR', draft: true, labels: ['x'], body: 'Refs #2', headSha: H2, headDate: '2026-11-10T07:00:00Z', acceptShas: [H2],
      comments: [own('## REPORT pro Chat', '2026-11-10T07:30:00Z', 3), own(`## RECENZE — riziko B\n<!-- recenzent:${H2} -->`, '2026-11-10T07:40:00Z', 4), own(`## RECENZE — OK\n<!-- chat-ok:${OLD} -->\n${SECRET}`, '2026-11-10T07:50:00Z', 5)], issueComments: [],
      checkRuns: [{ name: 'Lint', status: 'completed', conclusion: 'failure' }, { name: 'Gate', status: 'completed', conclusion: 'action_required' }], statuses: [],
    },
    { // ready + klepnutí čeká (t= v popisu; 2026-07-15T10:00:00Z = 1784109600 → 12:00 Praha letní čas)
      number: 12, title: 'Třetí', draft: true, labels: ['ready-to-ship'], body: 'Refs #3', headSha: H1, headDate: '2026-11-10T07:00:00Z', acceptShas: [H1], comments: [], issueComments: [], checkRuns: [],
      statuses: [{ context: 'release-train/b-approval', state: 'pending', description: 'čeká t=1784109600 TEXT-POPISU' }],
    },
  ],
  issues: [{ number: 20, labels: ['prompt', 'prompt:pripraveno'], body: '<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\n-->', comments: [own('## START — Issue #20', '2026-11-10T08:00:00Z', 9)] }, { number: 21, labels: ['prompt', 'prompt:navrh'], body: 'bez hlavičky', comments: [] }],
  runs: [{ name: 'CI', conclusion: 'success', created_at: NOW }, { name: 'Deploy', conclusion: 'failure', created_at: '2026-11-10T05:00:00Z', html_url: 'https://github.com/x/actions/runs/1' }, { name: 'Zrušený', conclusion: 'cancelled', created_at: '2026-11-09T05:00:00Z', html_url: 'u' }],
});

describe('buildState — další krok', () => {
  const st = buildState(snap());
  const by = (n) => st.prs.find((p) => p.number === n);
  test('REPORT novější než hlava, chybí RECENZE', () => { assert.equal(by(10).next, 'REPORT novější než hlava, chybí RECENZE'); assert.equal(by(10).chatOk, false); });
  test('chat-ok na starou hlavu není platný', () => { assert.equal(by(11).chatOk, false); assert.equal(by(11).chatOkStale, true); assert.match(by(11).next, /chat-ok je jen na starou hlavu/); });
  test('ready + čekající klepnutí → čas Praha', () => assert.equal(by(12).next, 'klepnutí čeká od 15. 7. 12:00'));
  test('check-runs po jménech', () => {
    assert.deepEqual(by(10).checks, { success: ['Docs Verify'], failure: [], pending: ['Build'], action_required: [] });
    assert.deepEqual(by(11).checks.failure, ['Lint']);
    assert.deepEqual(summarizeChecks([{ name: 'a', status: 'completed', conclusion: 'action_required' }]).action_required, ['a']);
  });
  test('START a REPORT z hlavy, fronta a běhy masteru', () => {
    assert.equal(by(10).start.at, '2026-11-10T06:00:00Z');
    assert.deepEqual(st.queue.map((q) => [q.number, q.label, q.model, Boolean(q.start)]), [[20, 'prompt:pripraveno', 'sonnet', true], [21, 'prompt:navrh', null, false]]);
    assert.deepEqual(st.failedRuns.map((r) => r.name), ['Deploy', 'Zrušený']);
  });
});

describe('T236 (#1520): změna, u které nic není ověřené, čeká na člověka', () => {
  const stopped = (over = {}, extra = []) => {
    const s = snap();
    s.prs = [{ ...s.prs[0], risk: 'A', ...over, comments: [...s.prs[0].comments, own(`## RECENZE — potřebuje Chat\n<!-- recenzent:${H1} -->`, '2026-11-10T07:40:00Z', 3), ...extra] }];
    return buildState(s).prs[0].next;
  };
  const TEXT = 'čeká na člověka: nic není ověřené';
  const told = own(`🖐️\n<!-- hlidka-clovek:${H1} -->`, '2026-11-10T07:50:00Z', 4);
  test('riziko A bez chat-ok → čeká na člověka, i se štítkem od Hlídky', () => {
    assert.equal(stopped(), TEXT);
    assert.equal(stopped({ labels: ['needs-human'] }, [told]), TEXT);
    assert.equal(stopped({ labels: ['needs-human'] }), 'čeká na člověka (needs-human)', 'štítek bez zprávy Hlídky má jiný důvod');
  });
  test('štítek přežil nový commit → přehled řekne, že patří ke staré verzi a má se sundat', () => {
    const old = own(`🖐️\n<!-- hlidka-clovek:${'b'.repeat(40)} -->`, '2026-11-10T06:50:00Z', 4);
    const STALE = 'štítek needs-human patří ke staré verzi změny — sundejte ho, jinak novou verzi nikdo nezkontroluje';
    const fresh = (comments, over = {}) => { const s = snap(); s.prs = [{ ...s.prs[0], risk: 'A', labels: ['needs-human'], comments, ...over }]; return buildState(s).prs[0].next; };
    assert.equal(fresh([old]), STALE, 'nová hlava ještě bez recenze');
    assert.equal(stopped({ labels: ['needs-human'] }, [old]), STALE, 'nová hlava zase zastavená');
    assert.equal(stopped({ labels: ['needs-human'] }, [old, told]), TEXT, 'k nové hlavě už zpráva je');
    assert.equal(stopped({}, [old]), TEXT, 'bez štítku není co sundávat');
    assert.equal(fresh([old], { acceptShas: [H1, 'b'.repeat(40)] }), 'čeká na člověka (needs-human)', 'jen dorovnání s main = tatáž verze');
    assert.equal(fresh([{ ...old, user: { login: 'someone' } }]), 'čeká na člověka (needs-human)', 'cizí účet');
  });
  test('riziko B, neznámé riziko a po Rozhodnutí Chatu text jako dřív', () => {
    const before = 'RECENZE OK, chybí chat-ok (riziko B) nebo ready-to-ship';
    for (const risk of ['B', null, undefined]) assert.equal(stopped({ risk }), before);
    assert.equal(stopped({}, [own('## Rozhodnutí Chatu\nsplněné', '2026-11-10T07:55:00Z', 5)]), before);
  });
  test('snímek z GitHubu počítá riziko jen u takové změny', async () => {
    const load = async (comments, files) => {
      const gh = {
        repo: 'o/r',
        call: async (_m, p) => (/\/status$/.test(p) ? { statuses: [] } : /actions\/runs/.test(p) ? { workflow_runs: [] } : { sha: H1, parents: [], commit: { committer: { date: '2026-11-10T07:00:00Z' } } }),
        paginate: async (p) => (p.startsWith('/pulls?') ? [{ number: 10, title: 'A', body: 'Refs #1', draft: true, labels: [], head: { sha: H1 } }] : p.endsWith('/files') ? files.map((filename) => ({ filename })) : p === '/issues/10/comments' ? comments : []),
      };
      return buildState(await loadFactorySnapshot(gh, { now: NOW, actors: ACTORS })).prs[0].next;
    };
    const cs = [own('## REPORT pro Chat', '2026-11-10T07:30:00Z', 2), own(`## RECENZE — potřebuje Chat\n<!-- recenzent:${H1} -->`, '2026-11-10T07:40:00Z', 3)];
    assert.equal(await load(cs, ['docs/a.md']), TEXT);
    assert.notEqual(await load(cs, ['.github/workflows/x.yml']), TEXT);
  });
});

describe('časy a výstup', () => {
  test('Praha: zimní (CET) i letní (CEST) čas', () => {
    assert.equal(prague('2026-01-15T11:00:00Z'), '15. 1. 12:00');
    assert.equal(prague('2026-07-15T10:00:00Z'), '15. 7. 12:00');
    assert.equal(prague('2026-11-10T09:00:00Z'), '10. 11. 10:00');
  });
  test('text ≤ 60 řádků, titulek oříznutý, žádný text komentářů ani popisu statusu', () => {
    const t = renderText(buildState(snap()));
    assert.ok(t.split('\n').length <= 60);
    assert.equal(t.includes(SECRET), false);
    assert.equal(t.includes('TEXT-POPISU'), false);
    assert.equal(JSON.stringify(buildState(snap())).includes(SECRET), false);
    assert.match(t, /→ REPORT novější než hlava, chybí RECENZE/);
  });
  test('JSON: PR nese `untrusted` (titulek, check-runs, štítky), text výstupu ho nemá (#1099)', () => {
    const st = buildState(snap());
    for (const p of st.prs) assert.deepEqual(p.untrusted, ['title', 'checks', 'labels']);
    assert.equal(renderText(st).includes('untrusted'), false);
  });
  test('víc než 60 řádků se ořízne s odkazem na --json', () => {
    const s = snap();
    s.prs = Array.from({ length: 20 }, (_, i) => ({ ...s.prs[0], number: 100 + i }));
    const t = renderText(buildState(s));
    assert.equal(t.split('\n').length, 60);
    assert.match(t, /--json/);
  });
});

// DLUH-STAV-403-CHECKRUNS (#1236): kontroly PR z `actions/runs?head_sha=` — žádné `check-runs`.
describe('loadFactorySnapshot — kontroly z actions/runs', () => {
  const run = (name, status, conclusion, created_at) => ({ name, status, conclusion, created_at });
  const fakeGh = ({ runsBySha, paths = [] }) => ({
    repo: 'o/r',
    call: async (m, p) => {
      paths.push(p);
      if (/\/commits\/[0-9a-f]+$/.test(p)) return { sha: H1, parents: [], commit: { committer: { date: '2026-11-10T07:00:00Z' } } };
      if (/\/status$/.test(p)) return { statuses: [] };
      const q = /actions\/runs\?head_sha=([0-9a-f]+)/.exec(p);
      if (q) { const r = runsBySha[q[1]]; if (r instanceof Error) throw r; return { workflow_runs: r ?? [] }; }
      if (/actions\/runs/.test(p)) return { workflow_runs: [] };
      throw new Error(`neočekávaná cesta ${p}`);
    },
    raw: async () => { throw new Error('raw'); },
    paginate: async (p) => (p.startsWith('/pulls') ? [{ number: 10, title: 'A', body: 'Refs #1', draft: true, labels: [], head: { sha: H1 } }, { number: 11, title: 'B', body: 'Refs #2', draft: true, labels: [], head: { sha: H2 } }] : []),
  });

  test('Docs Verify success + jiný failure → souhrn jako dřív; žádné check-runs', async () => {
    const paths = [];
    const gh = fakeGh({ paths, runsBySha: { [H1]: [run('Docs Verify', 'completed', 'success', '2026-11-10T07:00:00Z'), run('Lint', 'completed', 'failure', '2026-11-10T07:01:00Z'), run('Build', 'in_progress', null, '2026-11-10T07:02:00Z')], [H2]: [] } });
    const st = buildState(await loadFactorySnapshot(gh, { now: NOW }));
    assert.deepEqual(st.prs[0].checks, { success: ['Docs Verify'], failure: ['Lint'], pending: ['Build'], action_required: [] });
    assert.equal(st.prs[0].checksUnknown, false);
    assert.ok(paths.some((p) => p === `/actions/runs?head_sha=${H1}&per_page=50`));
    assert.equal(paths.some((p) => /check-runs/.test(p)), false);
  });
  test('dva běhy stejného jména → bere nejnovější podle created_at', () => {
    const c = runsToChecks([run('CI', 'completed', 'success', '2026-11-10T08:00:00Z'), run('CI', 'completed', 'failure', '2026-11-10T09:00:00Z'), run('CI', 'completed', 'success', '2026-11-10T07:00:00Z')]);
    assert.deepEqual(summarizeChecks(c), { success: [], failure: ['CI'], pending: [], action_required: [] });
    assert.deepEqual(summarizeChecks(runsToChecks([run('CI', 'completed', 'failure', '2026-11-10T07:00:00Z'), run('CI', 'completed', 'success', '2026-11-10T09:00:00Z')])).success, ['CI']);
  });
  test('403 u jednoho PR → snímek projde, PR má kontroly neznámé', async () => {
    const gh = fakeGh({ runsBySha: { [H1]: new Error('403'), [H2]: [run('CI', 'completed', 'success', NOW)] } });
    const st = buildState(await loadFactorySnapshot(gh, { now: NOW }));
    assert.equal(st.prs.length, 2);
    assert.equal(st.prs[0].checksUnknown, true);
    assert.equal(st.prs[1].checksUnknown, false);
    assert.deepEqual(st.prs[1].checks.success, ['CI']);
    assert.match(renderText(st), /CI: neznámé/);
  });
});
