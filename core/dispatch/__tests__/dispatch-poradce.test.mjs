// T14n (#357): the first task of an installation (bot + hidden mark) is taken by the Zadavatel; the role `poradce` (label `teamwain:poradce`) is started for a trusted author's result block.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zadavatelCandidates, zadavatelOutcome, isFirstWinFromBot } from '../dispatch-zadavatel.mjs';
import { poradceCandidates } from '../dispatch-poradce.mjs';
import { selectWork } from '../dispatch-work.mjs';
import { loadIdeas } from '../master-files.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ADVISOR_ASK_MARK, ADVISOR_DONE_MARK, ADVISOR_LABEL, FIRST_WIN_MARK, IDEA_LABEL, INSTALL_BOT_LOGIN } from '#core/human/constants.mjs';
import { FIRST_WIN_MARK as ADVISOR_FIRST_WIN_MARK } from '#core/template/advisor.mjs';
import { BLOCK_MARKER } from '#core/profiles/catalog.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const base = loadDispatch();
const cfg = { ...base, repo: REPO, routines: { ...base.routines, 'zadavatel-sonnet': { druh: 'zadavatel', model: 'sonnet', enabled: true } } };
const NOW = new Date('2026-12-14T12:00:00Z');
const min = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const note = (body, ago, id, login = OWNER) => ({ id, user: { login }, body, created_at: min(ago) });
const BOT = { login: INSTALL_BOT_LOGIN, type: 'Bot' };
const firstWin = (number, over = {}) => ({ number, state: 'open', user: BOT, labels: [{ name: IDEA_LABEL }], body: `${FIRST_WIN_MARK}\n\nPrvní zadání`, comments: [], ...over });
const advisor = (number, over = {}) => ({ number, state: 'open', user: { login: OWNER }, labels: [{ name: ADVISOR_LABEL }], body: `${BLOCK_MARKER}\n{}`, comments: [], ...over });
const snapOf = (extra = {}) => ({ now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), prs: [], recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() }, ideas: [], advisors: [], ...extra });
const ideaCands = (ideas, actors = ACTORS) => zadavatelCandidates(snapOf({ ideas }), { cfg, actors }).candidates;
const advCands = (advisors, c = cfg) => poradceCandidates(snapOf({ advisors }), { cfg: c, actors: ACTORS }).candidates;

describe('první zadání instalace (bot + značka)', () => {
  test('značka je jeden zdroj (advisor.mjs ji jen re-exportuje)', () => assert.equal(ADVISOR_FIRST_WIN_MARK, FIRST_WIN_MARK));
  test('správný případ: bot instalace + značka na začátku těla → Zadavatel převezme', () => {
    const r = ideaCands([firstWin(7)]);
    assert.deepEqual(r.map((c) => [c.druh, c.target]), [['zadavatel', 7]]);
    assert.match(r[0].keyPart, /^[0-9a-f]{16}$/);
    assert.ok(!JSON.stringify(r).includes('První'));
  });
  test('bot bez značky → odmítnuto', () => {
    assert.equal(ideaCands([firstWin(7, { body: 'Chci seznam úkolů' })]).length, 0);
    assert.equal(ideaCands([firstWin(7, { body: `text\n${FIRST_WIN_MARK}` })]).length, 0); // značka musí být na začátku
  });
  test('značka od cizího autora → odmítnuto (jiný bot, člověk, bot bez typu Bot)', () => {
    for (const user of [{ login: 'cizi', type: 'User' }, { login: 'dependabot[bot]', type: 'Bot' }, { login: INSTALL_BOT_LOGIN, type: 'User' }, { login: INSTALL_BOT_LOGIN }, undefined]) {
      assert.equal(ideaCands([firstWin(7, { user })]).length, 0, JSON.stringify(user));
    }
  });
  test('bot bez štítku / zavřené / PR / prázdní actors → nic; text s botem se nikdy nebere z těla', () => {
    assert.equal(ideaCands([firstWin(7, { labels: [] }), firstWin(8, { state: 'closed' }), firstWin(9, { pull_request: {} })]).length, 0);
    assert.equal(ideaCands([firstWin(7)], []).length, 0);
    assert.equal(isFirstWinFromBot({ user: { login: 'cizi', type: 'User' }, body: `${FIRST_WIN_MARK} ${INSTALL_BOT_LOGIN}` }), false);
  });
  test('komentáře bota se nepočítají jako značky (jen trust.actors)', () => {
    const doneByBot = note('<!-- teamwain-idea v1 done -->', 5, 1, INSTALL_BOT_LOGIN);
    assert.equal(ideaCands([firstWin(7, { comments: [doneByBot] })]).length, 1);
  });
  test('mutace: bez kontroly autora by cizí značka prošla (test ochranu hlídá)', () => {
    // simulace vypnuté ochrany: přijmout jen podle značky v těle
    const mutant = (i) => String(i.body).startsWith(FIRST_WIN_MARK);
    assert.equal(mutant(firstWin(7, { user: { login: 'cizi', type: 'User' } })), true); // mutant by přijal
    assert.equal(isFirstWinFromBot(firstWin(7, { user: { login: 'cizi', type: 'User' } })), false); // skutečný kód ne
  });
});

describe('role poradce', () => {
  test('issue poradce od důvěryhodného autora s blokem → jeden kandidát (druh zadavatel, klíč poradce-<otisk>)', () => {
    const r = advCands([advisor(11)]);
    assert.equal(r.length, 1);
    assert.deepEqual([r[0].druh, r[0].target], ['zadavatel', 11]);
    assert.match(r[0].keyPart, /^poradce-[0-9a-f]{16}$/);
  });
  test('štítek poradce od cizího autora → ignorováno', () => {
    assert.equal(advCands([advisor(11, { user: { login: 'cizi' } })]).length, 0);
    assert.equal(advCands([advisor(11, { user: BOT })]).length, 0); // ani bot instalace: výjimka platí jen pro první zadání
  });
  test('zavřené, PR, bez štítku, bez bloku, hotové, čeká na odpověď → nic; značka od cizího se nepočítá', () => {
    assert.equal(advCands([advisor(1, { state: 'closed' }), advisor(2, { pull_request: {} }), advisor(3, { labels: [] }), advisor(4, { body: 'jen povídání' })]).length, 0);
    assert.equal(advCands([advisor(5, { comments: [note(ADVISOR_DONE_MARK, 5, 1)] })]).length, 0);
    assert.equal(advCands([advisor(6, { comments: [note(ADVISOR_ASK_MARK, 5, 1)] })]).length, 0);
    assert.equal(advCands([advisor(7, { comments: [note(ADVISOR_DONE_MARK, 5, 1, 'cizi')] })]).length, 1);
  });
  test('nový blok = nový klíč; stejný text = stejný klíč; role bez Routine zadavatele = nic', () => {
    const a = advCands([advisor(11)])[0].keyPart;
    assert.equal(advCands([advisor(11)])[0].keyPart, a);
    assert.notEqual(advCands([advisor(11, { comments: [note(`${BLOCK_MARKER}\n{"x":1}`, 3, 2)] })])[0].keyPart, a);
    assert.equal(advCands([advisor(11)], base).length, 0);
  });
  test('chyba čtení issue poradce = poznámka, ne pád; selectWork nese oba druhy kandidátů', () => {
    assert.equal(poradceCandidates(snapOf({ advisorsError: 'HTTP 500' }), { cfg, actors: ACTORS }).notes.length, 1);
    const { candidates } = selectWork(snapOf({ ideas: [firstWin(7)], advisors: [advisor(11)] }), { cfg, wq, repair, labels: {}, releaseLabels, actors: ACTORS, entries: [], train: trainConfig() });
    assert.deepEqual(candidates.filter((c) => c.druh === 'zadavatel').map((c) => c.target).sort((x, y) => x - y), [7, 11]);
  });
  test('mutace: bez stavového automatu by hotový poradce běžel znovu (test to chytí)', () => {
    const done = advisor(5, { comments: [note(ADVISOR_DONE_MARK, 5, 1)] });
    assert.equal(advCands([done]).length, 0);
    assert.equal(advCands([{ ...done, comments: [] }]).length, 1); // bez značky by běžel
  });
});

describe('výsledek běhu poradce v ledgeru + načtení', () => {
  const e = { druh: 'zadavatel', target: 11, ts: min(10) };
  test('značka done / ask po startu = uspech; bez značky čeká; zmizelé issue = uspech; chyba čtení = čeká', () => {
    assert.equal(zadavatelOutcome(e, snapOf({ advisors: [advisor(11, { comments: [note(ADVISOR_DONE_MARK, 2, 1)] })] }), ACTORS), 'uspech');
    assert.equal(zadavatelOutcome(e, snapOf({ advisors: [advisor(11, { comments: [note(ADVISOR_ASK_MARK, 2, 1)] })] }), ACTORS), 'uspech');
    assert.equal(zadavatelOutcome(e, snapOf({ advisors: [advisor(11, { comments: [note(ADVISOR_DONE_MARK, 20, 1)] })] }), ACTORS), null);
    assert.equal(zadavatelOutcome(e, snapOf({ advisors: [advisor(11, { comments: [note(ADVISOR_DONE_MARK, 2, 1, 'cizi')] })] }), ACTORS), null);
    assert.equal(zadavatelOutcome(e, snapOf({ advisors: [advisor(11)] }), ACTORS), null);
    assert.equal(zadavatelOutcome(e, snapOf(), ACTORS), 'uspech');
    assert.equal(zadavatelOutcome(e, snapOf({ advisorsError: 'HTTP 500' }), ACTORS), null);
  });
  test('loadIdeas čte i štítek poradce; chyba poradce nepoloží nápady', async () => {
    const urls = [];
    const gh = { paginate: async (u) => { urls.push(u); return u.startsWith('/issues?') ? [{ number: 3, labels: [] }] : [{ id: 1 }]; } };
    const r = await loadIdeas(gh);
    assert.deepEqual(r.advisors.map((i) => i.number), [3]);
    assert.ok(urls.some((u) => u.includes(encodeURIComponent(ADVISOR_LABEL))));
    const half = await loadIdeas({ paginate: async (u) => { if (u.includes(encodeURIComponent(ADVISOR_LABEL))) throw Object.assign(new Error('x'), { status: 502 }); return u.startsWith('/issues?') ? [{ number: 3, labels: [] }] : []; } });
    assert.deepEqual([half.ideas.length, half.advisors.length, half.advisorsError], [1, 0, 'HTTP 502']);
  });
});

describe('prompt role (text šablony): bot jen pro první zadání, poradce bez výjimky pro bota', () => {
  for (const lang of ['cs', 'en', 'de']) {
    const t = readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', lang, 'routines', 'zadavatel.md'), 'utf8');
    test(`${lang}: značka, bot a příkaz poradce jsou v promptu`, () => {
      assert.ok(t.includes(FIRST_WIN_MARK) && t.includes(INSTALL_BOT_LOGIN) && t.includes('teamwain:poradce'));
      assert.ok(t.includes('profile advise'));
    });
  }
});
