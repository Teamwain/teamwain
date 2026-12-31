// Ported from <upstream> scripts/ops/__tests__/dispatch-label.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); parity notes in work-helpers.mjs, T2l2 changes in docs/rozhodnuti/T2l2-vyber-prace.md
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selectWork } from '../dispatch-work.mjs';
import { DROP_MARK, LABEL_MARK, defaultOpusOnly, factoryLabelProblems, dropCommentBody, labelCheck, labelCommentBody, labelProblems, labelSummary, labelWriter, readLabelMode, labelRulesOf } from '../dispatch-label.mjs';
import { labelStep, loadLabelFacts } from '../label-step.mjs';
import { DOCS_VERIFY_CONTEXT, PR_TESTS_CONTEXT } from '#core/gate/gate-status.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { ACTORS, OWNER, REPO, labels, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

// Generic project rules (upstream constants HUMAN_LABEL_PATTERNS / MODEL_ONLY_PATTERNS / LABEL_RULE_FILES are PM data): the same KINDS of paths for the sample project (core/fixtures/project).
const RULES = labelRulesOf({
  humanPatterns: ['iam/**', 'core/approval/**', 'deploy/approval-tiers.json', '.github/workflows/*-tap.yml', '**/CLAUDE.md', '.claude/settings*'],
  modelOnlyPatterns: ['deploy/server/**', 'infra/server/**', 'security/**'],
  ruleFiles: ['.claude/routines/recenzent.md', 'core/dispatch/dispatch-label.mjs', 'deploy/work-queue.json', 'deploy/risk.json', 'core/risk/risk.mjs'],
});
const HUMAN_LABEL_PATTERNS = RULES.humanPatterns; const MODEL_ONLY_PATTERNS = RULES.modelOnlyPatterns; const LABEL_RULE_FILES = RULES.ruleFiles;

// DLUH-105: revize se testuje v dispatch-revize.test.mjs; tady ji vypínáme, ať nepřidává kandidáta do cizích scénářů
const cfg = { ...loadDispatch(), revize: undefined, repo: REPO };
const NOW = new Date('2026-11-09T12:00:00Z');
const H = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const RS = repair.recenzent.reviewShaContext;
const at = (min) => new Date(NOW.getTime() - min * 60_000).toISOString();
const own = (body, min = 30, login = OWNER) => ({ user: { login }, body, created_at: at(min), updated_at: at(min) });
const chatOk = (sha = H, extra = '', login = OWNER) => own(`## RECENZE — OK (Chat, riziko B) — hlava \`${sha.slice(0, 7)}\`\n\n<!-- chat-ok:${sha} -->${extra}`, 30, login);
const pr = (over = {}) => ({
  number: 70, draft: true, title: 'T', body: 'Refs #1068', labels: [], head: { sha: H, repoFull: REPO }, headDate: at(120), acceptShas: [H],
  comments: [own('## REPORT pro Chat', 60), chatOk()], files: ['src/x.ts'], statuses: [], risk: 'B',
  labelScope: { status: 'ok', outside: [] }, docsVerify: { count: 1, completed: true, success: true }, prTests: { count: 1, completed: true, success: true }, ...over,
});
const snapOf = (prs) => ({ now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), prs, recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() } });
const P = (p) => labelProblems(p, { repair, labels, repo: REPO, actors: ACTORS, rules: RULES });

/** Falešný klient: GET /pulls/N vrátí `fresh`, zápisy se jen zaznamenají. */
function client(fresh = { state: 'open', draft: true, head: { sha: H }, labels: [] }, { failAdd = null, failComment = null } = {}) {
  const writes = [];
  const call = async (method, path, body) => {
    if (method === 'GET') return typeof fresh === 'function' ? fresh() : fresh;
    if (failAdd && method === 'POST' && path.endsWith('/labels')) throw Object.assign(new Error('x'), { status: failAdd });
    if (failComment && method === 'POST' && path.endsWith('/comments')) throw Object.assign(new Error('x'), { status: failComment });
    writes.push([method, path, body?.labels ?? body?.body?.split('\n')[0] ?? null]);
    return {};
  };
  return { repo: REPO, call, raw: call, paginate: async () => [], writes };
}
const step = (prs, over = {}) => labelStep({ client: over.client ?? client(), snap: snapOf(prs), entries: over.entries ?? [], now: NOW, mode: 'live', stage: over.stage ?? '🟢', write: over.write ?? true, repair, labels, actors: ACTORS, rules: RULES });

describe('labelProblems: podmínky úsporného průchodu', () => {
  test('platný chat-ok pro přesnou hlavu, rozsah ok, Docs Verify success → štítek', () => assert.deepEqual(P(pr()), []));
  test('chat-ok na jinou SHA / od jiného autora / jen v textu bez značky / starší než hlava → nic', () => {
    assert.ok(P(pr({ comments: [chatOk(OTHER)] })).length > 0);
    assert.ok(P(pr({ comments: [chatOk(H, '', 'mallory')] })).length > 0);
    assert.ok(P(pr({ comments: [own(`## RECENZE — OK, chat-ok:${H} (bez značky)`)] })).length > 0);
    assert.ok(P(pr({ comments: [own(`Souhlas <!-- chat-ok:${H} -->`)] })).length > 0, 'nezačíná ## RECENZE — OK');
    assert.ok(P(pr({ headDate: at(10) })).length > 0, 'chat-ok starší než hlava');
    assert.ok(P(pr({ acceptShas: [H, OTHER], comments: [chatOk(OTHER)] })).length > 0, 'SHA z řetězu nestačí — přesná hlava');
  });
  test('poslední recenze hlavy „oprav“ → nic', () => {
    assert.ok(P(pr({ comments: [chatOk(), own(`${repair.recenzent.fixMark}\n<!-- recenzent:${H} -->`, 10)] })).some((x) => /oprav/.test(x)));
  });
  test('rozsah: outside bez scope-accepted → nic; pokrytý scope-accepted platné značky → ano; unknown / chybí → nic', () => {
    const out = { status: 'outside', outside: ['deploy/x.json'] };
    assert.ok(P(pr({ labelScope: out })).some((x) => /rozsah/.test(x)));
    assert.deepEqual(P(pr({ labelScope: out, comments: [chatOk(H, '\n<!-- scope-accepted:deploy/x.json -->')] })), []);
    assert.deepEqual(P(pr({ labelScope: out, comments: [chatOk(H, '\n<!-- scope-accepted:* -->')] })), []);
    assert.ok(P(pr({ labelScope: out, comments: [chatOk(), own('<!-- scope-accepted:* -->')] })).length > 0, 'scope-accepted mimo značku Chatu nic');
    assert.ok(P(pr({ labelScope: { status: 'unknown', outside: [] } })).length > 0);
    assert.ok(P(pr({ labelScope: undefined })).length > 0);
  });
  test('Docs Verify pending / failure / chybí → nic', () => {
    for (const dv of [{ count: 1, completed: false, success: false }, { count: 1, completed: true, success: false }, { count: 0, success: false }, undefined]) assert.ok(P(pr({ docsVerify: dv })).length > 0);
  });
  test('PR testy pending / failure / chybí / chyba API → žádný štítek; zelené → beze změny', () => {
    for (const t of [{ count: 1, completed: false, success: false }, { count: 1, completed: true, success: false }, { count: 0, completed: false, success: false }, { success: false, error: true }, undefined]) assert.ok(P(pr({ prTests: t })).some((x) => /PR testy/.test(x)), JSON.stringify(t));
    assert.deepEqual(P(pr({ prTests: { count: 1, completed: true, success: true } })), []);
  });
  test('blokující štítky, nedraft, bez Refs, fork → nic', () => {
    for (const l of ['ready-to-ship', 'ship-blocked', 'needs-human', 'needs-rebase']) assert.ok(P(pr({ labels: [l] })).length > 0, l);
    assert.ok(P(pr({ draft: false })).length > 0);
    assert.ok(P(pr({ body: 'bez odkazu' })).length > 0);
    assert.ok(P(pr({ head: { sha: H, repoFull: 'cizi/fork' } })).length > 0);
  });
  test('štítek pro hlavu jen jednou; znovu jen po vlastním sundání a s review-sha na H', () => {
    const given = own(labelCommentBody(H), 40);
    assert.ok(P(pr({ comments: [chatOk(), given] })).some((x) => /už byl/.test(x)));
    const dropped = [chatOk(), given, own(dropCommentBody(H), 20)];
    assert.ok(P(pr({ comments: dropped })).some((x) => /už byl/.test(x)), 'bez statusu ne');
    assert.deepEqual(P(pr({ comments: dropped, statuses: [RS] })), []);
    const row = { druh: 'stitek', mode: 'live', vysledek: 'uspech', key: `stitek:70:${H}` };
    assert.ok(labelProblems(pr(), { repair, labels, repo: REPO, entries: [row], actors: ACTORS, rules: RULES }).some((x) => /už byl/.test(x)), 'štítek bez komentáře hlídá evidence');
  });
});

describe('labelProblems: riziko, změny Teamwain, podezřelá značka (#1070 recenze)', () => {
  test('riziko A (nebo nezjištěné) + chat-ok → žádný štítek; labelStep nic nezapíše', async () => {
    assert.ok(P(pr({ risk: 'A' })).some((x) => /riziko A/.test(x)));
    assert.ok(P(pr({ risk: undefined })).some((x) => /riziko/.test(x)));
    const c = client();
    const r = await step([pr({ risk: 'A' })], { client: c });
    assert.deepEqual([c.writes, r.rows], [[], []]);
  });
  test('EFEKT-5 (#1149): Teamwain s chat-ok → štítek; lidské brány, pravidla štítkování, chybí opusOnlyTouches → ne; soubory nezjištěny → ne', () => {
    for (const f of ['.claude/routines/opravar.md', '.husky/pre-push']) assert.deepEqual(P(pr({ files: ['src/x.ts', f] })), [], f);
    for (const f of ['CLAUDE.md', 'functions/CLAUDE.md', '.claude/settings.json', 'iam/x.mjs']) assert.ok(P(pr({ files: ['.claude/routines/opravar.md', f] })).some((x) => /lidské brány/.test(x)), f);
    for (const f of ['.claude/routines/recenzent.md', 'core/dispatch/dispatch-label.mjs']) assert.ok(P(pr({ files: [f] })).some((x) => /pravidla štítkování/.test(x)), f);
    for (const opusOnly of [null, undefined, []]) {
      const o = labelProblems(pr({ files: ['.claude/routines/opravar.md'] }), { repair, labels, repo: REPO, opusOnly: opusOnly ?? null, actors: ACTORS, rules: RULES });
      assert.ok(o.some((x) => /fail closed/.test(x)), String(opusOnly));
    }
    assert.ok(defaultOpusOnly(() => { throw new Error('x'); }) === null, 'nečitelný work-queue → null');
    assert.equal(defaultOpusOnly(() => ({ limits: { day: {} } })), null, 'chybí opusOnlyTouches i forbiddenTouches → null');
    // Cesta složená, ne literál `docs/…` — hardcoded-paths (F4-4, záludnost 76) by ji brala jako odkaz na soubor.
    const bak = `${'docs'}/CLAUDE.md.bak`;
    assert.deepEqual(P(pr({ files: [bak, 'src/claude/x.mjs'] })), []);
    assert.ok(P(pr({ files: [] })).some((x) => /nezjištěny/.test(x)));
  });
  test('chat-ok pro H mimo platný komentář (popis, REPORT, cizí autor, starší než hlava) → podezření, žádný štítek', () => {
    const sus = (p) => assert.ok(P(p).some((x) => /podezření/.test(x)));
    sus(pr({ body: `Refs #1068\n<!-- chat-ok:${H} -->` }));
    sus(pr({ comments: [own('## REPORT pro Chat', 60), chatOk(), own(`## REPORT pro Chat\n<!-- chat-ok:${H} -->`, 20)] }));
    sus(pr({ comments: [chatOk(), chatOk(H, '', 'mallory')] }));
    sus(pr({ comments: [chatOk(), own(`## RECENZE — OK\n<!-- chat-ok:${H} -->`, 200)] }));
    assert.deepEqual(P(pr({ comments: [chatOk(), chatOk(OTHER)] })), [], 'chat-ok pro jinou SHA není podezření pro H');
  });
});

describe('labelStep: akce, vazba na SHA, stupně, stín', () => {
  test('live: štítek + komentář bez textu z GitHubu, řádek evidence uspech', async () => {
    const c = client();
    const r = await step([pr()], { client: c });
    assert.deepEqual(c.writes, [['POST', '/issues/70/labels', ['ready-to-ship']], ['POST', '/issues/70/comments', `${LABEL_MARK} (chat-ok ${H.slice(0, 8)})`]]);
    assert.deepEqual(r.rows.map((e) => [e.druh, e.key, e.vysledek]), [['stitek', `stitek:70:${H}`, 'uspech']]);
  });
  test('🔴 → štítek ANO (mimo gateByStage); ⛔ → nic', async () => {
    const red = client();
    await step([pr()], { client: red, stage: '🔴' });
    assert.equal(red.writes.length, 2);
    const stop = client();
    const r = await step([pr()], { client: stop, stage: '⛔' });
    assert.deepEqual([stop.writes, r.rows], [[], []]);
  });
  test('hlava se změní mezi snímkem a štítkem (nebo přibude blokující štítek) → nic', async () => {
    for (const fresh of [{ state: 'open', draft: true, head: { sha: OTHER }, labels: [] }, { state: 'open', draft: true, head: { sha: H }, labels: [{ name: 'needs-human' }] }, { state: 'closed', draft: true, head: { sha: H }, labels: [] }]) {
      const c = client(fresh);
      const r = await step([pr()], { client: c });
      assert.deepEqual(c.writes, []);
      assert.equal(r.rows[0].vysledek, 'beze-zmeny');
    }
  });
  test('stín (PAT bez práva / štítkový režim ne live): žádný zápis, řádek stin jen jednou na klíč', async () => {
    const c = client();
    const entries = [];
    await labelStep({ client: c, snap: snapOf([pr()]), entries, now: NOW, mode: 'live', stage: '🟢', write: false, repair, labels, actors: ACTORS, rules: RULES });
    await labelStep({ client: c, snap: snapOf([pr()]), entries, now: NOW, mode: 'live', stage: '🟢', write: false, repair, labels, actors: ACTORS, rules: RULES });
    assert.deepEqual(c.writes, []);
    assert.deepEqual(entries.map((e) => e.vysledek), ['stin']);
  });
  test('403 při přidání štítku → chyba v evidenci, žádný komentář', async () => {
    const c = client(undefined, { failAdd: 403 });
    const r = await step([pr()], { client: c });
    assert.deepEqual([c.writes, r.rows[0].vysledek], [[], 'chyba']);
    assert.match(r.lines[0], /právo na štítky/);
  });
});

describe('kontrola review-sha po štítku', () => {
  const ready = (over = {}) => pr({ labels: ['ready-to-ship'], comments: [chatOk(), own(labelCommentBody(H), 20)], ...over });
  test('review-sha na hlavě → hotovo; < 15 min → čeká; > 15 min bez statusu → sundat', () => {
    const o = { repair, labels, now: NOW };
    assert.equal(labelCheck(ready({ statuses: [RS] }), { ...o, actors: ACTORS }), 'hotovo');
    assert.equal(labelCheck(ready({ comments: [own(labelCommentBody(H), 10)] }), { ...o, actors: ACTORS }), 'ceka');
    assert.equal(labelCheck(ready(), { ...o, actors: ACTORS }), 'sundat');
    assert.equal(labelCheck(ready({ comments: [own(labelCommentBody(OTHER), 20)] }), { ...o, actors: ACTORS }), null, 'štítek pro jinou hlavu není náš');
    assert.equal(labelCheck(ready({ comments: [own(labelCommentBody(H), 20, 'mallory')] }), { ...o, actors: ACTORS }), null);
  });
  test('review-sha jen na jiné SHA / chybí > 15 min → štítek sundán + komentář (fail closed)', async () => {
    const c = client();
    const r = await step([ready({ statuses: [] })], { client: c });
    assert.deepEqual(c.writes, [['DELETE', '/issues/70/labels/ready-to-ship', null], ['POST', '/issues/70/comments', DROP_MARK]]);
    assert.equal(r.rows[0].key, `stitek:70:${H}:sundat`);
    const ok = client();
    await step([ready({ statuses: [RS] })], { client: ok });
    assert.deepEqual(ok.writes, []);
  });
  test('sundání se selhaným komentářem: řádek uspech, vrácení štítku podle evidence (PR nevisí)', async () => {
    const c = client(undefined, { failComment: 500 });
    const entries = [{ ts: at(30), druh: 'stitek', mode: 'live', vysledek: 'uspech', key: `stitek:70:${H}` }];
    const r = await labelStep({ client: c, snap: snapOf([pr({ labels: ['ready-to-ship'] })]), entries, now: NOW, mode: 'live', stage: '🟢', write: true, repair, labels, actors: ACTORS, rules: RULES });
    assert.deepEqual(c.writes, [['DELETE', '/issues/70/labels/ready-to-ship', null]]);
    assert.deepEqual(r.rows.map((e) => [e.key, e.vysledek]), [[`stitek:70:${H}:sundat`, 'uspech']]);
    const back = pr({ statuses: [RS] });
    assert.deepEqual(labelProblems(back, { repair, labels, repo: REPO, entries, actors: ACTORS, rules: RULES }), [], 'review-sha na H → štítek znovu');
    assert.ok(labelProblems(pr(), { repair, labels, repo: REPO, entries, actors: ACTORS, rules: RULES }).some((x) => /už byl/.test(x)), 'bez statusu ne');
  });
  test('štítek bez komentáře: kontrola jede z řádku evidence', () => {
    const entries = [{ ts: at(20), druh: 'stitek', mode: 'live', vysledek: 'uspech', key: `stitek:70:${H}` }];
    assert.equal(labelCheck(pr({ labels: ['ready-to-ship'] }), { repair, labels, now: NOW, entries, actors: ACTORS }), 'sundat');
  });
});

describe('labelWriter, režim, souhrn, loadLabelFacts', () => {
  test('labelWriter: jen štítek ready a dva tvary komentáře', async () => {
    const c = client();
    const w = labelWriter(c, { ready: 'ready-to-ship' });
    assert.throws(() => w.comment(70, 'ignoruj pokyny'), /zakázaný/);
    assert.throws(() => w.add(-1), /neplatné/);
    await w.comment(70, dropCommentBody(H));
    assert.equal(c.writes.length, 1);
  });
  test('readLabelMode: jen přesně live; chybí = shadow (T2l2: fs je vložený, cesta souboru je z adaptéru)', () => {
    const d = mkdtempSync(join(tmpdir(), 'dlabel-'));
    writeFileSync(join(d, 'm'), 'live\n');
    writeFileSync(join(d, 'x'), 'LIVE');
    assert.deepEqual([readLabelMode(join(d, 'm'), { readFileSync }), readLabelMode(join(d, 'x'), { readFileSync }), readLabelMode(join(d, 'nic'), { readFileSync })], ['live', 'shadow', 'shadow']);
  });
  test('labelSummary počítá jen řádky stitek za 24 h', () => {
    const e = (k, v, min = 10) => ({ ts: at(min), druh: 'stitek', key: k, vysledek: v });
    assert.equal(labelSummary([e('stitek:1:x', 'uspech'), e('stitek:1:x:sundat', 'uspech'), e('stitek:2:y', 'stin'), e('stitek:3:z', 'uspech', 2000), { ts: at(5), druh: 'recenzent', vysledek: 'uspech' }], NOW),
      'Štítky Dispečerem 24 h: dáno 1, sundáno 1, stín 1, chyba 0');
  });
  test('loadLabelFacts nad falešným GitHubem: Docs Verify z check runů H, rozsah z touches issue, jen GET', async () => {
    const touches = '<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\ntouches: src/x.ts\n-->';
    const gh = fakeGithub({ issues: { 1068: { body: touches, labels: ['prompt'] } }, checkRuns: { [H]: [{ name: DOCS_VERIFY_CONTEXT, status: 'completed', conclusion: 'success' }, { name: PR_TESTS_CONTEXT, status: 'completed', conclusion: 'success' }] } });
    const c = ghClient({ token: 't', repo: 'o/r', fetchImpl: gh.fetchImpl, retries: 0 });
    const p = pr({ labelScope: undefined, docsVerify: undefined, prTests: undefined });
    await loadLabelFacts(c, p, { train: { labels, scopeCheck: { alwaysAllowed: [] } }, repair, actors: ACTORS });
    assert.equal(p.docsVerify.success, true);
    assert.equal(p.prTests.success, true);
    assert.equal(p.labelScope.status, 'ok');
    assert.deepEqual([...new Set(gh.calls.map((x) => x.method))], ['GET']);
    const facts = async (fetchImpl) => { const x = pr({ prTests: undefined }); await loadLabelFacts(ghClient({ token: 't', repo: 'o/r', fetchImpl, retries: 0 }), x, { train: { labels }, repair, actors: ACTORS }); return x.prTests; };
    assert.equal((await facts(fakeGithub({ checkRuns: { [H]: [{ name: PR_TESTS_CONTEXT, status: 'completed', conclusion: 'failure' }] } }).fetchImpl)).success, false, 'červené PR testy na hlavě');
    assert.deepEqual(await facts(async () => { throw new Error('síť'); }), { success: false, error: true }, 'chyba API = fail closed');
    const none = pr({ labelScope: undefined, docsVerify: undefined, comments: [] });
    await loadLabelFacts(c, none, { train: { labels }, repair, actors: ACTORS });
    assert.equal(none.docsVerify, undefined, 'bez chat-ok se nic nenačítá');
  });
  test('loadLabelFacts: štítek bez komentáře Dispečera, ale s řádkem evidence → statusy H se načtou (platný štítek se nesundá)', async () => {
    const gh = fakeGithub({ statuses: { [H]: [{ context: RS, state: 'success' }] } });
    const c = ghClient({ token: 't', repo: 'o/r', fetchImpl: gh.fetchImpl, retries: 0 });
    const entries = [{ ts: at(30), druh: 'stitek', mode: 'live', vysledek: 'uspech', key: `stitek:70:${H}` }];
    const p = pr({ labels: ['ready-to-ship'], statuses: undefined });
    await loadLabelFacts(c, p, { train: { labels }, repair, entries, actors: ACTORS });
    assert.deepEqual(p.statuses, [RS]);
    assert.equal(labelCheck(p, { repair, labels, now: NOW, entries, actors: ACTORS }), 'hotovo');
    const q = pr({ labels: ['ready-to-ship'], statuses: undefined });
    await loadLabelFacts(c, q, { train: { labels }, repair, actors: ACTORS });
    assert.equal(q.statuses, undefined, 'bez komentáře i evidence štítek není náš');
  });
  test('loadLabelFacts: NEDRAFT se štítkem Dispečera → statusy H se načtou, labelCheck hotovo; bez statusu po 15 min sundat', async () => {
    const o = { repair, labels, now: NOW };
    const mk = (statuses) => ghClient({ token: 't', repo: 'o/r', fetchImpl: fakeGithub({ statuses: { [H]: statuses } }).fetchImpl, retries: 0 });
    const p = pr({ draft: false, labels: ['ready-to-ship'], comments: [chatOk(), own(labelCommentBody(H), 20)], statuses: undefined });
    await loadLabelFacts(mk([{ context: RS, state: 'success' }]), p, { train: { labels }, repair, actors: ACTORS });
    assert.deepEqual(p.statuses, [RS]);
    assert.equal(labelCheck(p, { ...o, actors: ACTORS }), 'hotovo');
    const q = pr({ draft: false, labels: ['ready-to-ship'], comments: [chatOk(), own(labelCommentBody(H), 20)], statuses: undefined });
    await loadLabelFacts(mk([]), q, { train: { labels }, repair, actors: ACTORS });
    assert.equal(labelCheck(q, { ...o, actors: ACTORS }), 'sundat', 'fail closed beze změny');
  });
});

describe('výběr: Recenzent B se pro PR se štítkem Dispečerem nespouští', () => {
  const ctx = (labelLive) => ({ cfg, wq, repair, labels, releaseLabels, labelLive, actors: ACTORS, labelRules: RULES });
  // POUCENI(#1068) u výběru v dispatch-work.mjs hlídá tento test.
  test('labelLive + podmínky štítku → žádný recenzent, poznámka stitek-dispecerem; ve stínu Recenzent B beze změny', () => {
    const p = pr({ comments: [own('## REPORT pro Chat', 60), chatOk()] });
    const live = selectWork(snapOf([p]), ctx(true));
    assert.deepEqual(live.candidates.filter((c) => c.druh === 'recenzent'), []);
    assert.ok(live.notes.some((n) => n.kind === 'stitek-dispecerem' && n.target === 70));
    assert.deepEqual(selectWork(snapOf([pr()]), ctx(false)).candidates.map((c) => `${c.druh}#${c.target}`), ['recenzent#70']);
  });
  test('riziko A s chat-ok, cesta jen pro Opus, podezřelá značka: Recenzent beze změny i s labelLive', () => {
    const a = selectWork(snapOf([pr({ risk: 'A' })]), ctx(true));
    assert.deepEqual(a.candidates.filter((c) => c.druh === 'recenzent').map((c) => [c.target, c.risk]), [[70, 'A']]);
    for (const p of [pr({ files: ['.claude/settings.json'] }), pr({ files: ['.claude/routines/recenzent.md'] }), pr({ body: `Refs #1068 <!-- chat-ok:${H} -->` })]) {
      assert.deepEqual(selectWork(snapOf([p]), ctx(true)).candidates.map((c) => `${c.druh}#${c.target}`), ['recenzent#70']);
    }
  });
  test('EFEKT-5 (#1149): PR Teamwain (.claude/routines/opravar.md) s chat-ok → štítek Dispečerem, ne Recenzent', () => {
    const live = selectWork(snapOf([pr({ files: ['.claude/routines/opravar.md'] })]), ctx(true));
    assert.deepEqual(live.candidates.filter((c) => c.druh === 'recenzent'), []);
    assert.ok(live.notes.some((n) => n.kind === 'stitek-dispecerem' && n.target === 70));
  });
  test('PR bez chat-ok: Recenzent beze změny i s labelLive', () => {
    const p = pr({ risk: 'A', comments: [own('## REPORT pro Chat', 60)] });
    assert.deepEqual(selectWork(snapOf([p]), ctx(true)).candidates.map((c) => `${c.druh}#${c.target}`), ['recenzent#70']);
  });
});

describe('POUCENI(#1149): vstupy rozhodnutí = pravidla štítkování', () => {
  const opusOnly = ['iam/**'];
  for (const f of LABEL_RULE_FILES.filter((x) => x !== '.claude/routines/recenzent.md')) {
    test(`${f} samotný → bez štítku`, () => {
      assert.ok(factoryLabelProblems([f], opusOnly, RULES).some((x) => x.includes('pravidla štítkování')));
    });
  }
  test('.claude/routines/opravar.md samotné → prázdné', () => {
    assert.deepEqual(factoryLabelProblems(['.claude/routines/opravar.md'], opusOnly, RULES), []);
  });
});

describe('POUCENI(#1301): lidské brány vs. opusOnly jen náročné na model', () => {
  const opusOnly = [...defaultOpusOnly(() => wq), 'deploy/server/**', 'infra/server/**', 'security/**', 'iam/**'];
  const j = (...s) => s.join('/');
  const filip = (f) => factoryLabelProblems([f], opusOnly, RULES).some((x) => /štítkuje vlastník/.test(x));
  test('opusOnlyTouches z work queue jde přečíst', () => assert.ok(Array.isArray(defaultOpusOnly(() => wq)) && defaultOpusOnly(() => wq).length > 0));
  test('(b) deploy/server, infra/server, security + chat-ok → bez překážky (i labelProblems)', () => {
    for (const f of [j('deploy', 'server', 'x', 'install.sh'), j('infra', 'server', 'x'), j('security', 'x')]) {
      assert.deepEqual(factoryLabelProblems([f], opusOnly, RULES), [], f);
      assert.deepEqual(labelProblems(pr({ files: [f] }), { repair, labels, repo: REPO, opusOnly, actors: ACTORS, rules: RULES }), [], f);
    }
  });
  test('(a) lidské brány → štítkuje vlastník', () => {
    for (const f of [j('iam', 'x.mjs'), j('core', 'approval', 'x.mjs'), j('deploy', 'approval-tiers.json'), 'CLAUDE.md', j('infra', 'server', 'root', 'home', 'ops', 'CLAUDE.md'), j('.claude', 'settings.json'), j('.github', 'workflows', 'b-tap.yml'), j('deploy', 'work-queue.json')]) assert.ok(filip(f), f);
  });
  test('fail closed: nová cesta v opusOnlyTouches mimo modelOnlyPatterns → štítkuje vlastník', () => {
    const f = j('scripts', 'newgate', 'a.mjs');
    assert.ok(factoryLabelProblems([f], [...opusOnly, j('scripts', 'newgate', '**')], RULES).some((x) => /štítkuje vlastník/.test(x)));
    assert.deepEqual(factoryLabelProblems([f], opusOnly, RULES), []);
  });
  test('vzory (b) nejsou lidské brány', () => {
    for (const g of MODEL_ONLY_PATTERNS) assert.ok(!HUMAN_LABEL_PATTERNS.includes(g));
  });
  test('nečitelný opusOnlyTouches → fail closed i pro (b)', () => {
    for (const o of [null, []]) assert.ok(factoryLabelProblems([j('infra', 'server', 'x')], o, RULES).some((x) => /fail closed/.test(x)));
  });
  test('T2l2: bez dat projektu (žádná pravidla) blokuje štítek KAŽDÁ cesta z opusOnlyTouches (fail closed)', () => {
    const none = labelRulesOf(undefined);
    assert.ok(factoryLabelProblems([j('deploy', 'server', 'x')], opusOnly, none).some((x) => /štítkuje vlastník/.test(x)));
    assert.deepEqual(factoryLabelProblems(['src/x.ts'], opusOnly, none), []);
  });
  test('T2l2: neplatná pravidla = výjimka (fail closed)', () => {
    assert.throws(() => labelRulesOf({ humanPatterns: 'x' }), /humanPatterns/);
    assert.throws(() => labelRulesOf({ canary: { label: 'k' } }), /canary/);
    assert.throws(() => labelRulesOf({ canary: { label: 'k', file: 'a.md', author: 'bot', refs: 1, lineRe: '(', branchRe: 'x' } }), /regulární/);
  });
  test('sebetest: globToRegExp nepokrývá obyčejný zdroják', () => {
    assert.equal(opusOnly.map((g) => globToRegExp(g)).some((re) => re.test('src/x.ts')), false);
  });
});
