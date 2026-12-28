// T100g (#1121): nothing is built until the files are confirmed: the Dispatcher, `claim`, the restart of the role and the instructions of every provider.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as claimInput } from '#core/dispatch/bin/claim-input.mjs';
import { ideaState, zadavatelCandidates } from '#core/dispatch/dispatch-zadavatel.mjs';
import { connectionsStep, heldByClaim } from '../hold.mjs';
import { NOTE_MARKS, noteText } from '../closed.mjs';
import { ACTORS, agentsOf, roleOf, comment, github, handed, idea, question, task } from './fixture.mjs';

const READY = 'prompt:pripraveno';
const wq = { labels: { state: { pripraveno: READY } }, nightShift: { noteHeading: '## NOC' } };
const names = (i) => i.labels.map((l) => l.name ?? l);
async function tick(o, { write = true, issues = [task(8), task(9)], ...rules } = {}) {
  const client = github(o), snap = { issues };
  const { lines } = await connectionsStep({ client, snap, wq, actors: ACTORS, write, ...rules });
  return { snap, client, lines, ready: snap.issues.filter((i) => names(i).includes(READY)).map((i) => i.number), writes: client.calls.filter((c) => c.method !== 'GET') };
}
const YES = comment(2, 'Sedí, postav to'), DONE = comment(3, '<!-- teamwain-idea v1 done -->');

describe('the Dispatcher', () => {
  test('without a confirmation no task starts, with it both do', async () => {
    for (const comments of [[], [question()], [question(), comment(2, 'Je to jinak')], [question(), { ...YES, user: { login: 'cizi', type: 'User' } }], [question(), YES], [DONE, question(4), comment(5, 'Sedí')]]) assert.deepEqual((await tick({ comments })).ready, []);
    assert.deepEqual((await tick({ comments: [question(), YES, DONE] })).ready, [8, 9]);
  });
  test('one file, a sentence, a task without an idea and an idea that is gone: nothing new', async () => {
    for (const body of ['Chci appku', handed(1)]) assert.deepEqual((await tick({ issue: idea({ body }) })).ready, [8, 9]);
    assert.deepEqual((await tick({ issue: null })).ready, [8, 9]);
    const own = await tick({}, { issues: [task(8, { body: 'bez nápadu' })] });
    assert.deepEqual([own.ready, own.client.calls], [[8], []]);
  });
  test('the real instructions of the role in every language, also in AGENTS.md, are a project that asks', async () => {
    for (const lang of ['cs', 'en', 'de']) {
      assert.deepEqual((await tick({ role: roleOf(lang) })).ready, [], lang);
      assert.deepEqual((await tick({ role: null, agents: agentsOf(lang) })).ready, [], `AGENTS.md ${lang}`);
    }
  });
  test('a closed idea: each task is told once to open it, nobody gets the label back; confirmed before it was closed = built', async () => {
    const issue = idea({ state: 'closed', labels: [] }), text = noteText('closed', 5, { heading: '## NOC', lang: 'cs' });
    const r = await tick({ issue, comments: [question()] }, { issues: [task(8)] });
    assert.deepEqual([r.ready, r.writes.length, r.writes[0].path], [[], 1, '/issues/8/comments']);
    assert.ok(r.writes[0].body.body.startsWith(text) && text.includes(NOTE_MARKS.closed) && text.includes('#5'));
    assert.match(r.lines[0], /nápad je zavřený/);
    assert.equal((await tick({ issue, told: [comment(9, text)] })).writes.length, 0);
    assert.equal((await tick({ issue, told: [comment(9, text, { user: { login: 'cizi', type: 'User' } })] }, { issues: [task(8)] })).writes.length, 1);
    assert.equal((await tick({ issue }, { write: false })).writes.length, 0);
    assert.deepEqual((await tick({ issue, comments: [question(), YES, DONE] })).ready, [8, 9]);
    for (const user of [{ login: 'github-actions[bot]', type: 'Bot' }, { login: ACTORS[0], type: 'User' }]) assert.equal((await tick({ issue, told: [comment(9, text, { user })] })).writes.length, 0, user.login); // said by a bot is said too
  });
  test('an idea moved to another repository: the task is told once, no label is written there; confirmed or with one file it holds nothing', async () => {
    const there = (over = {}) => idea({ number: 12, labels: [], repository_url: 'https://api.github.com/repos/x/y', ...over }), text = noteText('moved', 5, { heading: '## NOC', lang: 'cs' });
    const r = await tick({ issue: there(), comments: [question()] }, { issues: [task(8)] });
    assert.deepEqual([r.ready, r.writes.map((w) => w.path)], [[], ['/issues/8/comments']]);
    assert.ok(r.writes[0].body.body.startsWith(text) && text.includes(NOTE_MARKS.moved));
    assert.equal((await tick({ issue: there(), told: [comment(9, text)] })).writes.length, 0);
    assert.equal((await tick({ issue: there(), told: [comment(9, noteText('closed', 5, { heading: '## NOC', lang: 'cs' }))] }, { issues: [task(8)] })).writes.length, 1); // it was closed before, that is another sentence
    assert.deepEqual((await tick({ issue: there(), comments: [question(), YES, DONE] })).ready, [8, 9]);
    assert.deepEqual((await tick({ issue: there({ body: 'Chci appku' }) })).ready, [8, 9]);
    const other = await tick({ issue: idea({ number: 6, body: 'Chci appku' }) }); // not the one we asked for
    assert.deepEqual([other.ready, other.writes.length], [[], 0]);
  });
  test('exactly two files are more files; the labels are written only when they are missing', async () => {
    const two = handed(2), all = [{ name: 'teamwain:idea' }, { name: 'teamwain:ceka-na-info' }];
    assert.deepEqual((await tick({ issue: idea({ body: two }) })).ready, []);
    assert.deepEqual((await tick({ issue: idea({ labels: all }), comments: [question()] })).writes, []);
    assert.deepEqual((await tick({ issue: idea(), comments: [question()] })).writes.map((w) => w.body.labels), [['teamwain:ceka-na-info']]);
    assert.deepEqual((await tick({ issue: idea(), comments: [question(), comment(2, 'jinak')] })).writes, []);
  });
  test('a project with older instructions stays as it was; GitHub out of order starts nothing', async () => {
    assert.deepEqual((await tick({ role: 'starší pokyny' })).ready, [8, 9]);
    assert.deepEqual((await tick({ role: null })).ready, [8, 9]);
    assert.deepEqual((await tick({ comments: [question(), YES, DONE], cut: true })).ready, []); // more comments than we read: the newest answer is not known
    for (const fail of ['/issues/5', '/contents/']) assert.deepEqual((await tick({ fail })).ready, []);
  });
  test('T102: a project that wants a plan, with instructions that cannot ask for it: built as before, and the record says so; a closed or moved idea speaks about its plan', async () => {
    const rules = { first: true }, sentence = { issue: idea({ body: 'Chci appku' }) };
    const old = await tick({ ...sentence, role: 'starší pokyny' }, rules); assert.deepEqual(old.ready, [8, 9]); assert.deepEqual(old.lines.filter((l) => /nápad #5: staví se bez potvrzeného plánu/.test(l)).length, 1);
    assert.deepEqual((await tick({ role: 'starší pokyny' })).lines, [], 'nothing about a plan where nobody wants one');
    const closed = await tick({ issue: idea({ body: 'Chci appku', state: 'closed' }) }, { ...rules, issues: [task(8)] }), moved = await tick({ issue: idea({ body: 'Chci appku', number: 12, repository_url: 'https://api.github.com/repos/x/y' }) }, { ...rules, issues: [task(8)] });
    for (const r of [closed, moved]) { const { body } = r.writes.find((w) => w.path === '/issues/8/comments').body; assert.match(body, /plán/); assert.doesNotMatch(body, /soubor/); }
    for (const lang of ['cs', 'en', 'de']) for (const reason of ['closed', 'moved']) assert.notEqual(noteText(reason, 5, { heading: '## X', lang, plan: true }), noteText(reason, 5, { heading: '## X', lang }));
  });
  test('a skipped question: the idea gets its label back once and the role starts again', async () => {
    const issue = idea({ labels: [] }), r = await tick({ issue, comments: [DONE] });
    assert.deepEqual(r.writes.map((w) => [w.path, w.body]), [['/issues/5/labels', { labels: ['teamwain:idea'] }]]);
    assert.equal((await tick({ issue, comments: [DONE] }, { write: false })).writes.length, 0);
    const snap = { ideas: [idea({ comments: [DONE] })] }, ctx = { actors: ACTORS };
    assert.equal(zadavatelCandidates(snap, ctx).candidates.length, 0);
    assert.equal(zadavatelCandidates({ ...snap, askAgain: r.snap.askAgain }, ctx).candidates.length, 1);
  });
});

test('the role: only a person answers the question about the files, it may be asked again and also after "done"', () => {
  const state = (...comments) => { const s = ideaState({ comments }, ACTORS); return [s.state, s.asks]; };
  assert.deepEqual(state(question(), comment(2, 'Sedí', { performed_via_github_app: { id: 1 } })), ['ask', 0]);
  assert.deepEqual(state(question(), comment(2, 'jinak')), ['answered', 0]);
  assert.deepEqual(state(question(), comment(2, 'jinak'), question(3)), ['ask', 0]);
  assert.deepEqual(state(DONE, question(4), comment(5, 'jinak')), ['answered', 0]);
  assert.deepEqual(state(DONE, comment(4, '<!-- teamwain-idea v1 ask -->\nPro koho?'), comment(5, 'pro mě')), ['done', 0]);
});

test('the role: a "done" before the confirmation does not count, and starts it at most once per answer', () => {
  const at = (...comments) => { const s = ideaState({ comments }, ACTORS); return [s.state, s.cue]; }, done = (n) => comment(n, DONE.body);
  assert.deepEqual(at(question(), done(2))[0], 'ask');
  assert.deepEqual(at(question(), done(2), YES)[0], 'answered');
  assert.deepEqual(at(question(), comment(2, 'jinak'), done(3)), ['answered', 3]);
  assert.deepEqual(at(question(), comment(2, 'jinak'), done(3), done(4)), ['answered', 3]);
  assert.deepEqual(at(question(), comment(2, 'jinak'), done(3), comment(5, 'Sedí'), done(6)), ['done', 6]);
  assert.deepEqual(at(question(), comment(2, 'jinak'), done(3), comment(5, 'zase jinak'), done(6)), ['answered', 6]); // a new answer = the skipped question starts the role once more
  assert.deepEqual(at(question(), YES, comment(3, 'Díky!'), done(4)), ['done', 4]);
  assert.deepEqual(at(question(), comment(2, 'Díky!'))[0], 'ask');
  assert.deepEqual(at(question(), comment(2, '<!-- teamwain-idea v1 ask -->\nPro koho?'), done(3)), ['answered', 3]); // the question about the files was buried: once more
  assert.deepEqual(at(question(1, { updated_at: '2026-12-26T12:09:00Z' }), YES)[0], 'ask'); // the question was changed after the answer
});

test('claim of the hourly task: held until confirmed, held when the idea was not downloaded, as before without --ideas', () => {
  const ready = (ideas) => { const r = heldByClaim([task(8), task(9, { body: 'x' })], { ideas, actors: ACTORS, ready: READY }); return [r.issues.filter((i) => names(i).includes(READY)).map((i) => i.number), r.lines.length]; };
  assert.deepEqual(ready(undefined), [[8, 9], 0]);
  assert.deepEqual(ready({}), [[9], 1]);
  assert.deepEqual(ready({ 5: { issue: idea(), comments: [question()] } }), [[9], 1]);
  assert.deepEqual(ready({ 5: { issue: idea(), comments: [question(), YES] } }), [[9], 1]);
  assert.deepEqual(ready({ 5: { issue: idea(), comments: [question(), YES, DONE] } }), [[8, 9], 0]);
  assert.deepEqual(ready({ 5: { issue: { number: 5, moved: true }, comments: [] } }), [[9], 1]);
  assert.deepEqual(ready({ 5: { issue: idea({ moved: true, body: 'x' }), comments: [] } }), [[8, 9], 0]);
  const [files, plan] = [undefined, { first: true }].map((rules) => heldByClaim([task(8)], { ideas: { 5: { issue: { number: 5, moved: true }, comments: [] } }, actors: ACTORS, ready: READY, ...rules }).lines[0]); // T102: its text is not known, the words follow the setting
  assert.doesNotMatch(files, /plán/); assert.match(plan, /plán/);
  assert.match(heldByClaim([task(8)], { ideas: { 5: { issue: idea({ moved: true }), comments: [] } }, actors: ACTORS, ready: READY }).lines[0], /\(#5: moved\)/);
  assert.deepEqual(ready({ 5: { issue: { number: 5, gone: true }, comments: [] } }), [[8, 9], 0]);
  assert.match(heldByClaim([task(8)], { ideas: { 5: { issue: idea({ state: 'closed' }), comments: [] } }, actors: ACTORS, ready: READY }).lines[0], /\(#5: ask, closed\)/);
  const dir = mkdtempSync(join(tmpdir(), 'claim-'));
  try {
    const put = (name, data) => writeFileSync(join(dir, name), JSON.stringify(data));
    put('raw.json', [task(8)]); put('idea-5.json', idea()); put('idea-comments-5.json', [question()]); put('idea-6.json', idea());
    const args = ['--raw', join(dir, 'raw.json'), '--deps', dir, '--out', join(dir, 'out.json')];
    assert.equal(claimInput(args).ideas, undefined);
    assert.deepEqual(Object.keys(claimInput([...args, '--ideas', 'yes']).ideas), ['5']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the instructions are the same for every provider: the commands, the limit and the criteria are in every language', () => {
  const read = (lang, role) => readFileSync(new URL(`../../../templates/${lang}/routines/${role}.md`, import.meta.url), 'utf8');
  for (const lang of ['cs', 'en', 'de']) {
    const role = read(lang, 'zadavatel');
    for (const part of ['connections.mjs state --issue', 'connections.mjs render --issue', '`waiting`', '`changed`', '`context`', '`criteria`', '`settled: false`']) assert.ok(role.includes(part), `${lang}: ${part}`);
    for (const name of ['implementator', 'nocni-smena']) {
      assert.match(read(lang, name), /fetch-ideas\.mjs --repo \{\{repo\}\} --out "\$TMP" --raw[\s\S]*--ideas yes/, `${lang} ${name}`);
      for (const part of ['`(#I: ask)`', '`(#I: changed)`', '`(#I: confirmed)`', '`(#I: waiting)`', '`closed`', '`moved`', 'connections.mjs closed --issue', ...Object.values(NOTE_MARKS)]) assert.ok(read(lang, name).includes(part), `${lang} ${name}: ${part}`);
    }
    assert.match(read(lang, 'hodinova'), /\n {3}b\) [^\n]*teamwain-connections v1[^\n]* c\): `"state": "waiting"`/, lang); // only thanks = not taken every hour
    assert.match(read(lang, 'hodinova'), /\n {3}c\) [^\n]*teamwain-idea v1 done[^\n]*connections\.mjs state --issue[^\n]*"state": "ask"[^\n]*"state": "changed"[^\n]*"settled": false/, lang); // a returned idea is started again
  }
});
