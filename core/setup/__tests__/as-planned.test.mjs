// T285 (#1650): a plan is written only while the files are what the plan saw, and whole or not at all.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInit } from '#core/init/init.mjs';
import { adoptPlan, applyAdopt } from '../adopt.mjs';
import { ChangedSincePlan, NotPutBack, writeAsPlanned, writeFault } from '../as-planned.mjs';

const CONFIG = 'teamwain.config.json', MANIFEST = '.teamwain/manifest.json', ROLE = '.claude/routines/opravar.md', NEW = 'NEW.md';
const dirs = []; after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const read = (d, p) => readFileSync(join(d, p), 'utf8');
const files = (d) => Object.fromEntries(readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort().map((f) => [f, readFileSync(f, 'utf8')]));
/** An installed project without an AI and the plan that connects Codex: it changes the settings, the record and the roles, and makes new files. */
const planned = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 't285-'))); dirs.push(d); assert.equal(runInit({ dir: d, repo: 'acme/demo', language: 'en' }).code, 0);
  const plan = adoptPlan({ root: d, a: { repo: 'acme/demo', sessions: 'codex', run: 'actions', projectLanguage: 'en' } });
  assert.equal(plan.error, undefined); assert.ok(plan.config.text && plan.manifest && plan.rewrite.some((f) => f.path === ROLE));
  return { d, plan };
};

test('the settings, the record or a role somebody changed after the plan: named, and nothing is written', () => {
  for (const path of [CONFIG, MANIFEST, ROLE]) {
    const { d, plan } = planned(); writeFileSync(join(d, path), `${read(d, path)}\n`); const before = files(d);
    assert.throws(() => applyAdopt(d, plan), (e) => e.message.includes(path) && /run the same command again/.test(e.message), path);
    assert.deepEqual(files(d), before, path);
  }
});
test('a file deleted after the plan, or one that has appeared where a new one was planned: nothing is written', () => {
  const gone = planned(); rmSync(join(gone.d, ROLE)); const left = files(gone.d); assert.throws(() => applyAdopt(gone.d, gone.plan), /opravar/); assert.deepEqual(files(gone.d), left);
  const { d, plan } = planned(); plan.create.push({ path: NEW, text: 'ours\n' }); writeFileSync(join(d, NEW), 'theirs\n'); const before = files(d);
  assert.throws(() => applyAdopt(d, plan), /NEW\.md/); assert.deepEqual(files(d), before);
});
test('a write that fails in the middle puts back what was written, with its rights; the untouched plan then goes through', () => {
  const { d, plan } = planned(); plan.create.push({ path: `made/${NEW}`, text: 'ours\n' }); chmodSync(join(d, CONFIG), 0o600); const before = files(d);
  mkdirSync(join(d, `${MANIFEST}.teamwain-part`)); // the record is written last and cannot be
  assert.throws(() => applyAdopt(d, plan), /not a regular file/); assert.deepEqual(files(d), before); assert.equal(statSync(join(d, CONFIG)).mode & 0o777, 0o600); assert.equal(existsSync(join(d, 'made')), false);
  rmSync(join(d, `${MANIFEST}.teamwain-part`), { recursive: true });
  const written = applyAdopt(d, plan); assert.equal(written.at(-1), MANIFEST); assert.ok([CONFIG, ROLE, `made/${NEW}`].every((p) => written.includes(p))); assert.equal(read(d, CONFIG), plan.config.text);
});

/** A folder with `a` and `b`; `during(change, act)` = somebody does `act` at the very moment that change is being written, after the last look at its file. */
const pair = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 't285-'))); dirs.push(d); for (const f of ['a', 'b']) writeFileSync(join(d, f), 'old\n'); return d; };
const change = (path, was = 'old\n') => ({ path, was, text: 'new\n' }), during = (c, act) => Object.defineProperty(c, 'mode', { enumerable: true, get: () => { act(); return undefined; } });
const thrown = (f) => { try { f(); } catch (e) { return e; } return assert.fail('it was written'); };

test('a file somebody changes while another one is being written is seen right before its turn', () => {
  const d = pair(), e = thrown(() => writeAsPlanned(d, [during(change('a'), () => writeFileSync(join(d, 'b'), 'theirs\n')), change('b')]));
  assert.ok(e instanceof ChangedSincePlan); assert.deepEqual(e.paths, ['b']); assert.deepEqual([read(d, 'a'), read(d, 'b')], ['old\n', 'theirs\n']);
});
test('a new file somebody makes between the look and the write stays theirs and is named as a change', () => {
  const d = pair(), e = thrown(() => writeAsPlanned(d, [change('a'), during(change('c', null), () => writeFileSync(join(d, 'c'), 'theirs\n'))]));
  assert.ok(e instanceof ChangedSincePlan, e); assert.deepEqual(e.paths, ['c']); assert.deepEqual([read(d, 'a'), read(d, 'c')], ['old\n', 'theirs\n']);
});
test('putting back never overwrites what somebody wrote after us; the file is named in the language of the person', () => {
  const d = pair(), e = thrown(() => writeAsPlanned(d, [change('a'), change('b'), during(change('c', null), () => { writeFileSync(join(d, 'a'), 'theirs\n'); writeFileSync(join(d, 'c'), 'theirs\n'); })]));
  assert.ok(e instanceof NotPutBack, e); assert.deepEqual(e.paths, ['a']); assert.deepEqual([read(d, 'a'), read(d, 'b')], ['theirs\n', 'old\n']);
  for (const [lang, words] of [['cs', /^Zápis se nepovedl \(někdo mezitím změnil c\)\. .*nevrátili.*: a$/], ['en', /^The write failed \(somebody changed c meanwhile\)\. .*could not be put back.*: a$/], ['de', /^Das Schreiben ist fehlgeschlagen \(jemand hat inzwischen c geändert\)\. .*zurückgesetzt.*: a$/]]) assert.match(writeFault(e, lang), words);
  assert.equal(e.message, writeFault(e, 'en')); assert.equal(writeFault(new Error('full disk\nmore'), 'cs'), 'full disk');
});
