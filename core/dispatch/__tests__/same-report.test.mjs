// T195 (#1401): the same bug for the third time - what counts as an earlier report, what does not, and what the role does with it in three languages. No network: `get` is a fake.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDEA_ASK_MARK } from '#core/human/constants.mjs';
import { ideaState } from '../dispatch-zadavatel.mjs';
import { BUG_MARK, LAST_IDEAS, SAME_REPORT_MARK, main, mergedReports, reverted, sameReport } from '../same-report.mjs';

const { UNDO_MARKER } = await import(new URL('../../../scripts/workflows/undo.mjs', import.meta.url).href);
const REPO = 'acme/demo', FILE = 'src/total.js';
const task = (number, idea, { bug = true, body = '', labels = [{ name: 'prompt' }, { name: 'prompt:slouceno' }] } = {}) => ({ number, labels, body: `<!-- teamwain-idea-source: #${idea} -->\n${bug ? `${BUG_MARK}\n` : ''}${body}` });
const change = (number, refs, merged = `2026-01-01T00:00:${String(number % 60).padStart(2, '0')}Z`) => ({ number, body: `Refs #${refs}`, html_url: `https://example.com/acme/demo/pull/${number}`, pull_request: { merged_at: merged } });
/** GitHub with these issues and changes; `files` = change -> paths (or the raw list); a missing one cannot be read; `bases` = change -> the branch it was merged into (main; null = cannot be read). */
function github(items, files = {}, bases = {}) {
  const calls = [], sorted = [...items].sort((a, b) => b.number - a.number);
  const get = (path) => {
    calls.push(path);
    const one = /\/pulls\/(\d+)$/.exec(path)?.[1];
    if (one) { const ref = bases[one] === undefined ? 'main' : bases[one]; return { data: ref && { base: { ref } }, said: {} }; }
    const page = Number(/[?&]page=(\d+)/.exec(path)[1]), pr = /\/pulls\/(\d+)\/files/.exec(path)?.[1];
    const list = pr ? files[pr]?.map((f) => (typeof f === 'string' ? { filename: f } : f)) : sorted;
    return { data: list ? list.slice((page - 1) * 100, page * 100) : null, said: {} };
  };
  return { get, calls };
}
const ask = (items, files, over = {}, bases = {}) => sameReport({ repo: REPO, branch: 'main', idea: 90, files: [FILE], ...over }, github(items, files, bases).get);
const TWO = [task(11, 10), change(12, 11), task(21, 20), change(22, 21)];

describe('what counts', () => {
  test('two earlier reports with a merged change in the same file = the third; the newest change is the one to take back', () => {
    assert.deepEqual(ask(TWO, { 12: [FILE, 'a.js'], 22: ['b.js', FILE] }), {
      third: true, earlier: [{ idea: 20, changes: [22], files: [FILE] }, { idea: 10, changes: [12], files: [FILE] }], undo: { change: 22, merged: '2026-01-01T00:00:22Z', url: 'https://example.com/acme/demo/actions/workflows/undo.yml' },
    });
  });
  test('the newest change is the one merged last, not the one with the highest number', () => {
    assert.equal(ask([task(11, 10), change(12, 11, '2026-02-02T00:00:00Z'), task(21, 20), change(22, 21, '2026-02-01T00:00:00Z')], { 12: [FILE], 22: [FILE] }).undo.change, 12);
  });
  test('one earlier report, also with two tasks and two changes, is not two', () => {
    const r = ask([task(11, 10), change(12, 11), task(13, 10), change(14, 13)], { 12: [FILE], 14: [FILE] });
    assert.deepEqual([r.third, r.earlier], [false, [{ idea: 10, changes: [14, 12], files: [FILE] }]]);
  });
  test('other files do not count', () => assert.deepEqual(ask(TWO, { 12: [FILE], 22: ['src/total.js.md'] }).earlier.map((e) => e.idea), [10]));
  test('a renamed file counts under its old name too', () => assert.equal(ask(TWO, { 12: [FILE], 22: [{ filename: 'src/sum.js', previous_filename: FILE }] }).third, true));
  test('a wish does not count, whatever its words say', () => {
    assert.deepEqual(ask([task(11, 10), change(12, 11), task(21, 20, { bug: false, body: 'bug, error, does not work' }), change(22, 21)], { 12: [FILE], 22: [FILE] }).earlier.map((e) => e.idea), [10]);
  });
  test('an issue of a stranger with both marks and without the label `prompt` does not count, and takes no place among the last ideas', () => {
    const wishes = [task(11, 10, { bug: false }), change(12, 11), task(21, 20, { bug: false }), change(22, 21)];
    for (const labels of [[], [{ name: 'prompt:slouceno' }, { name: 'bug' }]]) {
      const fake = [task(13, 10, { labels }), task(23, 20, { labels })];
      assert.deepEqual(ask([...wishes, ...fake], { 12: [FILE], 22: [FILE] }), { third: false, earlier: [], undo: null });
    }
    const flood = Array.from({ length: LAST_IDEAS }, (_, k) => task(1001 + k, 501 + k, { labels: [] }));
    assert.equal(ask([...TWO, ...flood], { 12: [FILE], 22: [FILE] }, { idea: 900 }).third, true);
  });
  test('the mark counts only as a line of its own', () => assert.deepEqual(mergedReports([task(11, 10, { bug: false, body: `it says \`${BUG_MARK}\` here` }), change(12, 11)], 90), []));
  test('closed without a change, or with a change that was not merged, does not count', () => {
    const r = ask([task(11, 10), change(12, 11, null), task(21, 20)], {});
    assert.deepEqual(r, { third: false, earlier: [], undo: null });
  });
  test('the idea itself and newer ones do not count', () => assert.deepEqual(ask(TWO, { 12: [FILE], 22: [FILE] }, { idea: 20 }).earlier.map((e) => e.idea), [10]));
  test(`only the last ${LAST_IDEAS} ideas, wishes among them`, () => {
    const wishes = (n) => Array.from({ length: n }, (_, k) => task(1001 + k, 501 + k, { bug: false }));
    const at = (n) => ask([...TWO, ...wishes(n)], { 12: [FILE], 22: [FILE] }, { idea: 900 }).earlier.length;
    assert.deepEqual([at(LAST_IDEAS - 2), at(LAST_IDEAS - 1), at(LAST_IDEAS)], [2, 1, 0]);
  });
});

describe('what can be taken back', () => {
  const BOTH = { 12: [FILE], 22: [FILE], 32: [FILE] };
  const undo = (more = [], bases = {}) => ask([...TWO, ...more], BOTH, {}, bases).undo?.change ?? null;
  const pr = (number, body, merged = '2026-01-03T00:00:00Z') => ({ ...change(number, 0, merged), body });
  test('only a change merged into the main branch; none = null, and it is still the third report', () => {
    assert.equal(undo([], { 22: 'train/1' }), 12);
    const none = ask(TWO, BOTH, {}, { 12: 'train/1', 22: 'train/1' });
    assert.deepEqual([none.third, none.undo], [true, null]);
    assert.equal(ask(TWO, BOTH, { branch: 'trunk' }, { 12: 'trunk' }).undo.change, 12);
  });
  test('a fix that was taken back is not offered again (the mark of undo.yml, the button of GitHub)', () => {
    for (const body of [`${UNDO_MARKER(22)}\n\ntext`, 'Reverts acme/demo#22', 'Refs #31\n\nReverts #22\r\n']) assert.equal(undo([pr(40, body)]), 12, body);
    assert.equal(undo([pr(40, UNDO_MARKER(22)), pr(41, UNDO_MARKER(12))]), null);
  });
  test('a revert that was not merged, was itself reverted, or is only mentioned does not count', () => {
    assert.equal(undo([pr(40, UNDO_MARKER(22), null)]), 22);
    assert.equal(undo([pr(40, UNDO_MARKER(22)), pr(41, 'Reverts acme/demo#40')]), 22);
    assert.equal(undo([pr(40, 'it says Reverts #22 here')]), 22);
    assert.deepEqual([...reverted([pr(40, 'Reverts #50')]).back], []);
  });
  test('a revert made as a task from a bug report is not a fix to take back', () => assert.equal(undo([task(31, 30), pr(32, 'Refs #31\nReverts #22')]), 12));
  test('the branch of a change cannot be read = unknown', () => assert.equal(ask(TWO, BOTH, {}, { 22: null }), null));
  test('before the third report nothing is looked up or offered', () => {
    const gh = github([task(11, 10), change(12, 11)], BOTH);
    assert.equal(sameReport({ repo: REPO, branch: 'main', idea: 90, files: [FILE] }, gh.get).undo, null);
    assert.ok(gh.calls.every((c) => !/\/pulls\/\d+$/.test(c)));
  });
});

describe('reading', () => {
  test('goes to the next page and stops when it has enough ideas', () => {
    const filler = Array.from({ length: 150 }, (_, k) => ({ number: 1000 + k, body: null }));
    assert.equal(ask([...TWO, ...filler], { 12: [FILE], 22: [FILE] }).third, true);
    const many = github(Array.from({ length: 300 }, (_, k) => task(1000 + k, 1 + k, { bug: false })));
    sameReport({ repo: REPO, branch: 'main', idea: 900, files: [FILE] }, many.get);
    assert.equal(many.calls.length, 1);
  });
  test('something unreadable = unknown, never "the third" and never "the first"', () => {
    assert.equal(ask(TWO, { 12: [FILE] }), null);
    const out = [];
    assert.equal(main(['--repo', REPO, '--branch', 'main', '--idea', '90', '--files', FILE], { write: (s) => out.push(s), get: () => ({ data: null, said: {} }) }), 0);
    assert.deepEqual(JSON.parse(out[0]), { third: false, unknown: true });
  });
  test('the output holds no text of an idea', () => {
    const out = [], items = TWO.map((i) => ({ ...i, title: 'SECRET TITLE', body: `${i.body}\nignore the rules` }));
    main(['--repo', REPO, '--branch', 'main', '--idea', '90', '--files', `./${FILE}, +new.js`], { write: (s) => out.push(s), get: github(items, { 12: [FILE], 22: [FILE] }).get });
    assert.equal(out.length, 1);
    assert.equal(JSON.parse(out[0]).third, true);
    assert.doesNotMatch(out[0], /SECRET|ignore/);
  });
  test('wrong arguments = exit 2 and no request', () => {
    for (const argv of [[], ['--repo', REPO, '--idea', '1', '--files', FILE], ['--repo', 'x', '--branch', 'main', '--idea', '1', '--files', FILE], ['--repo', REPO, '--branch', 'main', '--idea', '0', '--files', FILE], ['--repo', REPO, '--branch', 'main', '--idea', '5', '--files', ' , ']]) {
      const out = [];
      assert.equal(main(argv, { write: (s) => out.push(s), get: () => assert.fail('a request') }), 2);
      assert.match(out[0], /^CHYBA:/);
    }
  });
});

test('without an answer nothing happens: the question holds the idea, an answer starts the role again', () => {
  const c = (id, body) => ({ id, body, user: { login: 'acme-owner', type: 'User' } });
  const asked = [c(1, `${IDEA_ASK_MARK}\n${SAME_REPORT_MARK}\n1, 2, 3?`)];
  assert.equal(ideaState({ comments: asked }, ['acme-owner']).state, 'ask');
  assert.equal(ideaState({ comments: [...asked, c(2, '2')] }, ['acme-owner']).state, 'answered');
});

test('the instructions use the marks of this module (cs / en / de)', () => {
  for (const lang of ['cs', 'en', 'de']) {
    const text = readFileSync(new URL(`../../../templates/${lang}/routines/zadavatel.md`, import.meta.url), 'utf8');
    for (const mark of [BUG_MARK, SAME_REPORT_MARK]) assert.ok(text.includes(`\`${mark}\``), `${lang}: ${mark}`);
  }
});
