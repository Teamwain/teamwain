// T243 (#1539): who wrote a change, who reviewed it and the second look of another AI in the overview. OFFLINE: made-up comments, no network, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ADDONS, PLANNED, findAddon } from '#core/addons/catalog.mjs';
import { CLAUDE_SIGNATURE, textForAi } from '#core/init/ai-text.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { buildPulpit } from '../pulpit.mjs';
import { validateStatus } from '../status.mjs';
import { render, STRINGS } from '../render.mjs';
import { readRow, secondLook, secondLookProblems } from '../second-look.mjs';
import { samplePulpit, sampleStatus } from './fixture.mjs';

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const ROWS = {
  cs: 'Druhý pohled: ChatGPT, výtek 5, platilo 4',
  en: 'Second look: ChatGPT, findings 5, valid 4',
  de: 'Zweiter Blick: ChatGPT, Hinweise 5, zutreffend 4',
};
const by = (login, body, over = {}) => ({ user: { login }, body, created_at: '2026-12-28T10:00:00Z', updated_at: '2026-12-28T10:00:00Z', ...over });
const review = (row, { login = 'owner', sha = SHA, lang = 'cs', head = 'review.approvedA', sign = CLAUDE_SIGNATURE, ...over } = {}) => by(login, `${emit(head, lang)}\n\n| Bod | Výsledek |\n|---|---|\n| 1. Rozsah | ✅ |\n${row ? `| ${row} | ✅ |\n` : ''}\n---\n${sign}\n\n<!-- recenzent:${sha} -->`, over);
const report = (login = 'owner', sign = CLAUDE_SIGNATURE) => by(login, `${emit('heading.report', 'cs')}\n\nHotovo.\n\n---\n${sign}`);
const CODEX_SESSION = '_Session: Codex, role `implementator`, run https://github.com/acme/demo/actions/runs/1_';
const OPTS = { sha: SHA, trust: { actors: ['owner'] }, pageSize: 100 };
const look = (comments, over = {}) => secondLook(comments, { ...OPTS, ...over });
const SECOND = { ai: 'codex', same: false, findings: 5, held: 4 };

test('the row is read in cs, en and de: in a table, in a list and alone', () => {
  for (const [lang, row] of Object.entries(ROWS)) {
    assert.deepEqual(look([report(), review(row, { lang })]), { wrote: ['claude'], checked: 'claude', second: SECOND }, lang);
    for (const t of [row, `- ${row}.`, `| 13. ${row} | ✅ |`, `**${row}**`]) assert.deepEqual(readRow(t), { ai: 'codex', findings: 5, held: 4 }, t);
  }
});

test('a row that is quoted, in a code block, doubled, impossible or negated is not used', () => {
  const r = ROWS.cs;
  for (const t of ['', `> ${r}`, `\`\`\`\n${r}\n\`\`\``, `<!--\n${r}\n-->`, `${r}\n${r}`, `Výtka 1: „${r}“`, 'Druhý pohled: ChatGPT, výtek 4, platilo 5', 'Druhý pohled: ChatGPT, výtek 5, neplatilo 1',
    'Second look: ChatGPT, findings 5, invalid 1', 'Zweiter Blick: ChatGPT, Hinweise 5, unzutreffend 1', 'Druhý pohled: ChatGPT, výtek 5', 'druhá AI neodpověděla včas']) assert.equal(readRow(t), null, t);
});

test('a forged row does not count: description, stranger, the second AI itself, another version, a comment that is no review', async () => {
  const forged = [
    [by('stranger', review(ROWS.cs).body)],
    [by('Owner', review(ROWS.cs).body)], // the login must match exactly
    [by('chatgpt-codex-connector[bot]', review(ROWS.cs).body)],
    [review(ROWS.cs, { sha: OLD })],
    [by('owner', ROWS.cs)],
    [by('owner', `Podívej: ${review(ROWS.cs).body}`)],
    [review(ROWS.cs, { head: 'review.waitSha' })],
  ];
  for (const comments of forged) assert.equal(look([report(), ...comments]), null, comments[0].body.slice(0, 60));
  assert.equal(look([review(ROWS.cs, { login: 'muse' })], { trust: { actors: ['owner', 'muse'] }, secondAccount: 'Muse' }), null, 'the account of the second AI never speaks for the review');
  assert.ok(look([review(ROWS.cs, { login: 'muse' })], { trust: { actors: ['owner', 'muse'] } }));
  assert.equal(look([review(ROWS.cs, { login: 'dev' })], { trust: { actors: ['owner', 'dev'], roles: { reviewers: ['owner'] } } }), null, 'not a reviewer');
  assert.equal(look([review(ROWS.cs)], { trust: undefined }), null, 'nobody is trusted');
  assert.equal(look([review(ROWS.cs)], { sha: null }), null);
  const p = await pulpit([report()], { body: review(ROWS.cs).body });
  assert.ok(!('ai' in p.approvals[0]), 'the description of the change is not read');
});

test('the newest review decides; the wait for the label is not a review; an unread page or an edit in a team = nothing', () => {
  const newer = ROWS.cs.replace('platilo 4', 'platilo 3');
  assert.equal(look([review(ROWS.cs), review(newer)]).second.held, 3);
  assert.equal(look([review(ROWS.cs), review('')]), null, 'the newer review says nothing about a second look');
  assert.equal(look([review(ROWS.cs), review('', { head: 'review.waitSha' })]).second.held, 4);
  assert.equal(look([review(ROWS.cs, { head: 'review.riskB' }), by('owner', `${emit('review.ok', 'cs')}\n<!-- chat-ok:${SHA} -->`)]).second.held, 4, 'the yes of a person does not hide the review');
  assert.equal(look([review(ROWS.cs)], { pageSize: 1 }), null);
  const edited = review(ROWS.cs, { updated_at: '2026-12-28T11:00:00Z' });
  assert.ok(look([edited]));
  assert.equal(look([edited], { trust: { actors: ['owner', 'eva'] } }), null);
});

test('who wrote it comes from the signature of the REPORT; what nobody can place is not claimed', () => {
  const wrote = (reports, over) => look([...reports, review(ROWS.cs)], over).wrote;
  for (const ai of ['claude', 'codex', 'gemini', 'copilot']) { // the signatures the role templates really use
    const sign = textForAi(`x\n\n\`\`\`\n---\n${CLAUDE_SIGNATURE}\n\`\`\``, ai).split('\n').at(-2);
    assert.deepEqual(wrote([report('owner', sign)]), [ai]);
  }
  assert.deepEqual(wrote([report('github-actions[bot]', CODEX_SESSION)]), ['codex']);
  assert.deepEqual(wrote([report('github-actions[bot]', CODEX_SESSION.replace('Codex', 'agent `gemini`'))]), ['gemini']);
  assert.deepEqual(wrote([report('github-actions[bot]', CODEX_SESSION.replace('Codex', 'agent `muse`'))]), ['muse']); // T256
  assert.deepEqual(wrote([report('github-actions[bot]', CODEX_SESSION.replace('Codex', 'agent `aider`'))]), []); // runs any model
  assert.deepEqual(wrote([]), []);
  assert.deepEqual(wrote([report('stranger')]), []);
  assert.deepEqual(wrote([report(), report('owner', 'bez podpisu')]), [], 'one unknown author = nothing is claimed');
  assert.deepEqual(wrote([report(), report('github-actions[bot]', CODEX_SESSION)]), ['claude', 'codex']);
  assert.deepEqual(wrote([], { author: { login: 'Copilot', type: 'Bot' } }), ['copilot']);
  assert.deepEqual(wrote([], { author: { login: 'Copilot', type: 'User' } }), []);
  assert.equal(look([review(ROWS.cs, { sign: 'Jana' })]).checked, null);
});

test('the signatures of the session workflows still look the way they are read here', () => {
  const wf = (f) => readFileSync(new URL(`../../../.github/workflows/${f}`, import.meta.url), 'utf8');
  assert.ok(wf('teamwain-lib-codex-session.yml').includes('_Session: Codex, role `%s`, run '));
  assert.ok(wf('teamwain-lib-agent-session.yml').includes('_Session: agent `%s`, role `%s`, run '));
});

const PR = { html_url: 'https://github.com/acme/demo/pull/13', head: { sha: SHA }, changed_files: 3, user: { login: 'owner', type: 'User' } };
/** The overview of a project with one change and these comments. */
function pulpit(comments, pr = {}) {
  const api = async (m, p) => {
    if (/\/pulls\/13$/.test(p)) return { ...PR, ...pr };
    if (/check-runs/.test(p)) return { check_runs: [{ status: 'completed', conclusion: 'success' }] };
    if (/\/issues\/13\/comments/.test(p)) return comments;
    return [];
  };
  return buildPulpit({ api, repo: 'acme/demo', root: '/nonexistent', config: { trust: OPTS.trust }, activity: [{ kind: 'pr', number: 13, status: 'review' }], lang: 'cs' });
}
const page = (p, lang) => render({ ...sampleStatus(), pulpit: p }, lang);
const lineOf = (html) => [...html.matchAll(/data-looked>([^<]*)</g)].map((m) => m[1]);

test('the overview: one sentence with the three pieces, in three languages; the document stays valid and carries no text of the comment', async () => {
  const p = await pulpit([report(), review(ROWS.cs)]);
  assert.deepEqual(validateStatus({ ...sampleStatus(), pulpit: p }), []);
  assert.deepEqual(lineOf(page(p, 'cs')), ['Napsal Claude · Zkontroloval Claude · Druhý pohled: ChatGPT, 5 výtek, 4 platily']);
  assert.deepEqual(lineOf(page(p, 'en')), ['Written by Claude · Checked by Claude · Second look: ChatGPT, 5 findings, 4 were right']);
  assert.deepEqual(lineOf(page(p, 'de')), ['Geschrieben von Claude · Geprüft von Claude · Zweiter Blick: ChatGPT, 5 Hinweise, 4 trafen zu']);
  const own = await pulpit([review('Druhý pohled: <b>jana-robot</b>, výtek 1, platilo 1')]);
  assert.equal(own.approvals[0].ai.second.ai, 'own');
  assert.ok(!JSON.stringify(own).includes('jana-robot'));
  p.approvals.push({ ...p.approvals[0], number: 14 }); // a further change is a row
  assert.equal(lineOf(page(p, 'cs')).length, 2);
});

test('the sentence: numbers in good Czech, unknown pieces left out, the same maker is never called another one', () => {
  const say = (ai, lang = 'cs') => { const p = samplePulpit(); p.approvals[0].ai = ai; return lineOf(page(p, lang))[0]; };
  const s = (findings, held, over = {}) => ({ wrote: [], checked: null, second: { ...SECOND, findings, held, ...over } });
  assert.equal(say(s(0, 0)), 'Druhý pohled: ChatGPT, žádná výtka');
  assert.equal(say(s(1, 1)), 'Druhý pohled: ChatGPT, 1 výtka, 1 platila');
  assert.equal(say(s(3, 0)), 'Druhý pohled: ChatGPT, 3 výtky, 0 platilo');
  assert.equal(say(s(9, 5, { ai: 'own' })), 'Druhý pohled: vlastní AI projektu, 9 výtek, 5 platilo');
  const same = look([report(), review(ROWS.cs.replace('ChatGPT', 'Claude'))]);
  assert.equal(same.second.same, true);
  for (const [lang, re] of [['cs', /od stejného výrobce/], ['en', /from the same maker/], ['de', /vom selben Hersteller/]]) {
    assert.match(say(same, lang), re);
    assert.doesNotMatch(say(same, lang), /jin(á|ého)|another|ander/i);
  }
});

test('without a second look the changes look exactly as before', async () => {
  const p = await pulpit([report(), review('')]);
  assert.deepEqual(Object.keys(p.approvals[0]).sort(), ['changes', 'checks', 'number', 'url']);
  assert.ok(!('codex' in p.settings));
  for (const lang of ['cs', 'en', 'de']) {
    assert.deepEqual(lineOf(page(p, lang)), []);
    const desk = page(p, lang).match(/id="screen-desk"[\s\S]*?<\/section>\s*<section id="screen-/)[0];
    for (const k of ['ai.wrote', 'ai.checked']) assert.ok(!desk.includes(STRINGS[lang][k].replace('{ai}', '').trim()), `${lang} ${k}`);
  }
});

test('the card "Second AI for review": what for, one more company sees the code, in preparation; no button and no promise', () => {
  assert.equal(findAddon('second-ai-review', ADDONS).state, PLANNED, 'once the add-on can be switched on, the card must say something else');
  for (const [lang, soon, company] of [['cs', 'Připravujeme', /uviděla další firma/], ['en', 'In preparation', /one more company/], ['de', 'In Vorbereitung', /weitere Firma/]]) {
    const html = page(samplePulpit(), lang);
    const card = html.match(/<div class="card" id="set-second">[\s\S]*?<\/div>/)[0];
    assert.ok(card.includes(`<strong>${soon}</strong>`), lang);
    assert.match(card, company);
    assert.doesNotMatch(card, /<a |<button|class="btn|ChatGPT|Codex/);
    assert.doesNotMatch(card, /zapn|připojíte|funguje|hotov|switch on|connect|works|ready|verbinden|einschalten|funktioniert|fertig/i);
    assert.doesNotMatch(html, /id="set-codex"|chatgpt\.com/);
  }
});

test('validateStatus: `ai` is a closed set; an older document with the ChatGPT link stays valid', () => {
  const good = { wrote: ['claude'], checked: null, second: SECOND };
  assert.deepEqual(secondLookProblems(good), []);
  for (const bad of [null, 'x', { ...good, login: 'jana' }, { ...good, wrote: ['jana'] }, { ...good, checked: 'jana' }, { ...good, second: null }, ...[{ text: 'x' }, { ai: 'jana' }, { same: 'yes' }, { held: 6 }, { findings: 1e9 }, { held: -1 }].map((o) => ({ ...good, second: { ...SECOND, ...o } }))]) {
    assert.ok(secondLookProblems(bad).length, JSON.stringify(bad));
    const p = samplePulpit(); p.approvals[0].ai = bad;
    assert.match(validateStatus({ ...sampleStatus(), pulpit: p }).join('\n'), /approvals\[0\]\.ai/);
  }
  const old = samplePulpit();
  assert.ok(old.settings.codex);
  assert.deepEqual(validateStatus({ ...sampleStatus(), pulpit: old }), []);
  delete old.settings.codex;
  assert.deepEqual(validateStatus({ ...sampleStatus(), pulpit: old }), []);
});

test('mutations: each protection switched off lets a forged row through', async () => {
  const src = readFileSync(new URL('../second-look.mjs', import.meta.url), 'utf8');
  const file = fileURLToPath(new URL(`./second-look.mut-${process.pid}.mjs`, import.meta.url));
  const cases = [
    ["hasRole(c?.user?.login, 'reviewers', trust)", 'true', [by('stranger', review(ROWS.cs).body)], {}],
    [' && !sameLogin(c.user.login, secondAccount)', '', [review(ROWS.cs)], { secondAccount: 'owner' }],
    ['body.includes(`<!-- recenzent:${sha} -->`)', 'true', [review(ROWS.cs, { sha: OLD })], {}],
    [' || comments.length >= pageSize', '', [review(ROWS.cs)], { pageSize: 1 }],
    [' && (!isTeam(trust) || c.updated_at === c.created_at)', '', [review(ROWS.cs, { updated_at: 'x' })], { trust: { actors: ['owner', 'eva'] } }],
    ['.filter((l) => !/^\\s*>/.test(l))', ".map((l) => l.replace(/^> /, ''))", [review(`x |\n> ${ROWS.cs}\n|`)], {}],
  ];
  try {
    for (const [i, [from, to, comments, over]] of cases.entries()) {
      assert.equal(src.split(from).length, 2, from);
      assert.equal(look(comments, over), null, from);
      writeFileSync(file, src.replace(from, () => to));
      const m = await import(`${file}?${i}`);
      assert.ok(m.secondLook(comments, { ...OPTS, ...over }), `the mutant accepts it: ${from}`);
    }
  } finally { rmSync(file, { force: true }); }
});
