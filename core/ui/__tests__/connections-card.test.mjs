// T100g (#1121): the overview shows how the files belong together and prepares the answer. The page writes nothing, and a published page of a private project says nothing about the files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { UI_DIR } from '../stage.mjs';
import { buildWaiting, waitingProblems } from '../waiting.mjs';
import { validateStatus } from '../status.mjs';
import { printOf, readReply } from '#core/connections/format.mjs';
import { ACTORS, DRAFT, comment, idea, question } from '#core/connections/__tests__/fixture.mjs';

const require = createRequire(import.meta.url);
const script = (name) => require(join(UI_DIR, 'js', `${name}.js`));
const F = script('connections'), R = script('render'), S = script('strings');
const DEMO = JSON.parse(readFileSync(join(UI_DIR, 'demo-status.json'), 'utf8'));
const URL5 = 'https://github.com/acme/demo/issues/5';

async function waiting({ comments = [question()], repo = { private: true }, source = 'local', actors = ACTORS } = {}) {
  const asked = [];
  const api = async (m, path) => { asked.push(path); if (path.includes('/comments')) { const page = Number(/&page=(\d+)/.exec(path)[1]); return comments.slice((page - 1) * 100, page * 100); } if (path.includes('/issues?')) return [idea({ html_url: URL5 })]; if (repo instanceof Error) throw repo; return repo; };
  return { ...(await buildWaiting({ api, repo: 'acme/demo', source, actors, lang: 'cs' })).items[0], asked };
}

test('the question is told on the computer of the person and in a public project, never on a page of a private one', async () => {
  const { connections } = await waiting();
  assert.deepEqual(connections, { files: 27, print: printOf(DRAFT), yes: 'Sedí, postav to', links: DRAFT.links, questions: DRAFT.questions });
  assert.ok((await waiting({ source: 'workflow', repo: { private: false } })).connections);
  for (const repo of [{ private: true }, {}, null, new Error('x')]) {
    const w = await waiting({ source: 'workflow', repo });
    assert.deepEqual([w.number, w.url, w.connections, w.asked.some((p) => p.includes('/comments'))], [5, URL5, undefined, false]);
  }
});

test('only a question that still waits, of a trusted account; the rest stays a plain link', async () => {
  for (const comments of [[], [question(), comment(2, 'Sedí')], [question(), comment(2, 'jinak')], [question(1, { user: { login: 'cizi', type: 'User' } })], [question(), ...Array(120).fill(comment(2, 'x', { user: { login: 'cizi', type: 'User' } })), comment(3, 'Sedí')]]) assert.equal((await waiting({ comments })).connections, undefined);
  assert.equal((await waiting({ actors: [] })).connections, undefined);
});

test('the document: the sample is valid, a foreign field or a long text is refused', () => {
  assert.deepEqual(validateStatus(DEMO), []);
  const bad = (change) => { const w = structuredClone(DEMO.waiting); change(w.items[0].connections); return waitingProblems({ waiting: w }).length; };
  for (const change of [(c) => { c.title = 'x'; }, (c) => { c.links[0].why = 'x'.repeat(201); }, (c) => { c.questions = Array(4).fill(c.questions[0]); }, (c) => { c.files = -1; }, (c) => { c.print = 'x'; }, (c) => { c.links[0].url = 'x'; }]) assert.ok(bad(change) > 0);
  assert.equal(bad(() => {}), 0);
});

test('the overview draws every link, every question with a field, both buttons, in all its languages', () => {
  const c = DEMO.waiting.items[0].connections;
  for (const lang of S.LANGS) {
    const html = R.render(DEMO, lang), need = html.slice(html.indexOf('id="need"'), html.indexOf('class="two"'));
    for (const l of c.links) assert.ok(need.includes(`<b class="chip">${l.from}</b>`) && need.includes(l.why));
    assert.equal(need.match(/data-files-answer/g).length, c.questions.length);
    for (const key of ['files.title', 'files.yes', 'files.no', 'files.unclear']) assert.ok(need.includes(R.tr(lang, key)), `${lang} ${key}`);
    assert.equal(need.match(/button primary/g).length, 1);
  }
  const calm = structuredClone(DEMO); delete calm.waiting;
  assert.doesNotMatch(R.render(calm, 'cs'), /data-files=/);
});

test('text of a file is escaped on the page', () => {
  const s = structuredClone(DEMO), c = s.waiting.items[0].connections;
  c.links[0].from = c.links[0].why = c.questions[0].text = c.questions[0].example = c.yes = '"><img src=x onerror=1>';
  assert.doesNotMatch(R.render(s, 'cs'), /<img src=x/);
});

test('the answer of the page is the answer the project understands', () => {
  const yes = F.answerText('Sedí, postav to', [' ta\nnovější ', '', 'Petr'], 'zapomenuto');
  assert.equal(yes, 'Sedí, postav to\n1: ta novější\n3: Petr');
  assert.deepEqual(readReply(yes, 3), { yes: true, answers: ['ta novější', '', 'Petr'], print: null });
  assert.deepEqual(readReply(F.answerText('Sedí, postav to', ['x'], '', '0123abcd'), 1), { yes: true, answers: ['x'], print: '0123abcd' });
  assert.equal(DEMO.waiting.items[0].connections.print, printOf(DEMO.waiting.items[0].connections));
  assert.ok(R.render(DEMO, 'cs').includes(`data-files-print="${printOf(DEMO.waiting.items[0].connections)}"`));
  const no = F.answerText('', ['ta novější'], 'Ceník\nje starý');
  assert.equal(no, 'Ceník je starý\n1: ta novější');
  assert.equal(readReply(no, 1).yes, false);
});
