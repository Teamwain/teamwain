// T10h (#281): the role `zadavatel` — an idea issue (label `teamwain:idea`) starts the role once; a risk B task waits for a person (a rule of the role prompt, checked as text).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zadavatelCandidates, zadavatelOutcome, ideaState } from '../dispatch-zadavatel.mjs';
import { selectWork } from '../dispatch-work.mjs';
import { runTick } from '../dispatcher-tick.mjs';
import { fireVia } from '../dispatcher-io.mjs';
import { opusPaths, validateDispatch } from '../dispatch-model.mjs';
import { loadIdeas } from '../master-files.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { IDEA_ASK_MARK, IDEA_DONE_MARK, IDEA_LABEL } from '#core/human/constants.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const base = loadDispatch();
const cfg = { ...base, repo: REPO, routines: { ...base.routines, 'zadavatel-sonnet': { druh: 'zadavatel', model: 'sonnet', enabled: true } } };
const NOW = new Date('2026-12-13T12:00:00Z');
const min = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const note = (body, ago, id, login = OWNER) => ({ id, user: { login }, body, created_at: min(ago) });
const idea = (number, over = {}) => ({ number, state: 'open', user: { login: OWNER }, labels: [{ name: IDEA_LABEL }], body: 'Chci seznam úkolů', comments: [], ...over });
const snapOf = (ideas, extra = {}) => ({ now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), prs: [], recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() }, ideas, ...extra });
const cands = (ideas, c = cfg) => zadavatelCandidates(snapOf(ideas), { cfg: c, actors: ACTORS });

describe('kandidát zadavatel', () => {
  test('nový nápad od důvěryhodného autora → jeden kandidát, klíč = otisk textu, žádný text v klíči', () => {
    const r = cands([idea(5)]).candidates;
    assert.equal(r.length, 1);
    assert.deepEqual([r[0].druh, r[0].target], ['zadavatel', 5]);
    assert.match(r[0].keyPart, /^[0-9a-f]{16}$/);
    assert.ok(!JSON.stringify(r).includes('seznam'));
  });
  test('role vypnutá / bez Routine → nic', () => {
    assert.equal(cands([idea(5)], base).candidates.length, 0);
    assert.equal(cands([idea(5)], { ...cfg, routines: { 'zadavatel-sonnet': { druh: 'zadavatel', model: 'sonnet', enabled: false } } }).candidates.length, 0);
  });
  test('cizí autor, zavřené, PR, bez štítku, prázdní actors → nic', () => {
    assert.equal(cands([idea(5, { user: { login: 'cizi' } }), idea(6, { state: 'closed' }), idea(7, { pull_request: {} }), idea(8, { labels: [] })]).candidates.length, 0);
    assert.equal(zadavatelCandidates(snapOf([idea(5)]), { cfg, actors: [] }).candidates.length, 0);
  });
  test('hotový nápad (značka done od autora) se nespouští; značka od cizího se nepočítá', () => {
    assert.equal(cands([idea(5, { comments: [note(`${IDEA_DONE_MARK}\nRozdělil jsem to`, 10, 1)] })]).candidates.length, 0);
    assert.equal(cands([idea(5, { comments: [note(`${IDEA_DONE_MARK}\nx`, 10, 1, 'cizi')] })]).candidates.length, 1);
  });
  test('otázka čeká na odpověď; po odpovědi člověka nový klíč, po odpovědi cizího nic', () => {
    const ask = note(`${IDEA_ASK_MARK}\nCo má vidět uživatel?`, 30, 1);
    assert.equal(cands([idea(5, { comments: [ask] })]).candidates.length, 0);
    assert.equal(cands([idea(5, { comments: [ask, note('odpověď', 5, 2, 'cizi')] })]).candidates.length, 0);
    const first = cands([idea(5)]).candidates[0].key ?? cands([idea(5)]).candidates[0].keyPart;
    const again = cands([idea(5, { comments: [ask, note('Seznam s tlačítkem', 5, 2)] })]).candidates;
    assert.equal(again.length, 1);
    assert.match(again[0].keyPart, /^[0-9a-f]{16}:2$/);
    assert.notEqual(again[0].keyPart, first);
  });
  test('ideaState: stavy', () => {
    assert.equal(ideaState(idea(1), ACTORS).state, 'new');
    assert.equal(ideaState(idea(1, { comments: [note(IDEA_ASK_MARK, 3, 1)] }), ACTORS).state, 'ask');
    assert.equal(ideaState(idea(1, { comments: [note(IDEA_ASK_MARK, 3, 1), note('ano', 2, 2)] }), ACTORS).state, 'answered');
  });
  test('selectWork nese kandidáta zadavatel; validateDispatch zná druh', () => {
    const { candidates } = selectWork(snapOf([idea(5)]), { cfg, wq, repair, labels: {}, releaseLabels, actors: ACTORS, entries: [], train: trainConfig() });
    assert.deepEqual(candidates.filter((c) => c.druh === 'zadavatel').map((c) => c.target), [5]);
    assert.doesNotThrow(() => validateDispatch(cfg));
  });
});

describe('ledger: výsledek běhu', () => {
  const e = { druh: 'zadavatel', target: 5, ts: min(10) };
  test('značka po startu = uspech; bez značky = čeká; nápad zmizel = uspech; nečitelné nápady = čeká', () => {
    assert.equal(zadavatelOutcome(e, snapOf([idea(5, { comments: [note(IDEA_DONE_MARK, 2, 1)] })]), ACTORS), 'uspech');
    assert.equal(zadavatelOutcome(e, snapOf([idea(5, { comments: [note(IDEA_ASK_MARK, 2, 1)] })]), ACTORS), 'uspech');
    assert.equal(zadavatelOutcome(e, snapOf([idea(5, { comments: [note(IDEA_DONE_MARK, 20, 1)] })]), ACTORS), null);
    assert.equal(zadavatelOutcome(e, snapOf([idea(5)]), ACTORS), null);
    assert.equal(zadavatelOutcome(e, snapOf([]), ACTORS), 'uspech');
    assert.equal(zadavatelOutcome(e, snapOf([], { ideasError: 'HTTP 500' }), ACTORS), null);
  });
});

describe('tick Dispečera: spuštění role', () => {
  const paths = opusPaths(cfg, wq);
  const tick = (snap, entries, fire) => runTick({ snap, entries, cfg, wq, mode: 'live', now: NOW, paths, readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS });
  const sessions = (payloads) => ({ fire: async (a) => { payloads.push(a.payload); return { fired: true, http: 200 }; } });
  test('nápad → role spuštěna jednou, payload = číslo issue; další tick tentýž nápad nespustí znovu', async () => {
    const payloads = [];
    const fire = (routine, _s, n, extra) => fireVia(sessions(payloads), routine, n, extra);
    const r1 = await tick(snapOf([idea(5)]), [], fire);
    assert.deepEqual(payloads, ['#5']);
    assert.equal(r1.entries.at(-1).druh, 'zadavatel');
    assert.equal(r1.entries.at(-1).routine, 'zadavatel-sonnet');
    assert.ok(!JSON.stringify(r1.entries).includes('seznam'));
    await tick(snapOf([idea(5)]), r1.entries, fire); // the run is still waiting
    assert.deepEqual(payloads, ['#5']);
    const done = idea(5, { comments: [note(IDEA_DONE_MARK, 0, 9)] });
    const r3 = await tick(snapOf([done]), r1.entries, fire); // done: the mark wins
    assert.deepEqual(payloads, ['#5']);
    assert.equal(r3.entries.find((x) => x.druh === 'zadavatel').vysledek, 'uspech');
  });
  test('shadow: stínový záznam, nic se nevolá', async () => {
    const r = await runTick({ snap: snapOf([idea(5)]), entries: [], cfg, wq, mode: 'shadow', now: NOW, paths, readSecret: () => ({ ok: true }), fire: async () => assert.fail('no fire'), releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS });
    assert.equal(r.entries.at(-1).vysledek, 'stin');
  });
  test('stupeň ⛔ nespustí nic', async () => {
    const r = await runTick({ snap: snapOf([idea(5)]), entries: [], cfg, wq, mode: 'live', now: NOW, paths, readSecret: () => ({ ok: true }), fire: async () => assert.fail('no fire'), releaseLabels, stage: '⛔', train: trainConfig(), repair, actors: ACTORS });
    assert.equal(r.fired, 0);
  });
});

describe('načtení nápadů', () => {
  test('čte štítek, komentáře; chyba API nepoloží snímek', async () => {
    const calls = [];
    const gh = { paginate: async (u) => { calls.push(u); return u.startsWith('/issues?') ? [{ number: 3, labels: [] }, { number: 4, pull_request: {} }] : [{ id: 1 }]; } };
    const r = await loadIdeas(gh);
    assert.deepEqual(r.ideas.map((i) => i.number), [3]);
    assert.ok(calls[0].includes(encodeURIComponent(IDEA_LABEL)));
    assert.deepEqual(await loadIdeas({ paginate: async () => { throw Object.assign(new Error('x'), { status: 403 }); } }), { ideas: [], ideasError: 'HTTP 403' });
  });
});

describe('prompt role: pravidla rizika a značky (text šablony)', () => {
  for (const lang of ['cs', 'en']) {
    const t = readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', lang, 'routines', 'zadavatel.md'), 'utf8');
    test(`${lang}: stav zadání určuje příkaz (jinak návrh), model sonnet, značky a limit 5 zadání`, () => {
      assert.ok(t.includes(IDEA_ASK_MARK) && t.includes(IDEA_DONE_MARK));
      assert.match(t, /`start` → `(?:\{\{tokens\.label\.pripraveno\}\}|prompt:pripraveno)`, `ask` (?:or anything else|nebo cokoli jiného) → `(?:\{\{tokens\.label\.navrh\}\}|prompt:navrh)`/);
      assert.ok(t.includes('connections.mjs start --issue')); // T152 (#1338): the machine decides, not the impression of the AI
      assert.ok(t.includes('model: sonnet') && t.includes('5'));
      assert.ok(t.includes('teamwain-idea-source'));
    });
  }
});
