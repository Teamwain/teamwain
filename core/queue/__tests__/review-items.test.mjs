// T37 (#492): the REVIEW.md checklist — the parser, the match with `touches`, the validator line of `check --repo`, the starter checklists (cs / en / de).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { main } from '#core/queue/bin/prompt-queue.mjs';
import { REVIEW_FILE, parseReviewItems, reviewItemLines, reviewItemsFor } from '../review-items.mjs';
import { SECTIONS } from './parity-helpers.mjs';
import { queueProject } from './queue-cli-helpers.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const starter = (lang) => readFileSync(join(ROOT, 'templates', 'template-repo', `REVIEW.${lang}.md`), 'utf8');
const SAMPLE = '# REVIEW.md\n\n## R1 — Any change\nTrigger: always.\n\n## R2 — Workflows only\nPaths: .github/**, scripts/**\nTrigger: x\n\n## R3 — Wildcard\nPaths: **\n';

describe('parseReviewItems / reviewItemsFor', () => {
  test('reads id, title and the optional Paths line; a wildcard or no line = every change', () => {
    assert.deepEqual(parseReviewItems(SAMPLE), [
      { id: 'R1', title: 'Any change', paths: null },
      { id: 'R2', title: 'Workflows only', paths: ['.github/**', 'scripts/**'] },
      { id: 'R3', title: 'Wildcard', paths: null },
    ]);
  });
  test('an item with Paths applies only when a touches entry meets it ("+" of a new file ignored)', () => {
    assert.deepEqual(reviewItemsFor(SAMPLE, ['core/a.mjs']).map((i) => i.id), ['R1', 'R3']);
    assert.deepEqual(reviewItemsFor(SAMPLE, ['+scripts/new.mjs']).map((i) => i.id), ['R1', 'R2', 'R3']);
    assert.deepEqual(reviewItemsFor(SAMPLE, ['.github/workflows/ci.yml']).map((i) => i.id), ['R1', 'R2', 'R3']);
    assert.deepEqual(reviewItemLines(parseReviewItems(SAMPLE).slice(0, 1)), ['R1 — Any change']);
  });
  test('missing or empty text, or a text without items = nothing (never a throw)', () => {
    for (const t of [undefined, null, '', 'just prose\n']) assert.deepEqual(reviewItemsFor(t, ['a']), []);
  });
});

describe('the starter checklists', () => {
  for (const lang of ['cs', 'en', 'de']) {
    test(`${lang}: seven items with the same ids, each with a trigger; the Paths lines parse`, () => {
      const items = parseReviewItems(starter(lang));
      assert.deepEqual(items.map((i) => i.id), ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']);
      assert.deepEqual(items.map((i) => i.paths !== null), [false, false, true, false, true, false, false], lang);
      assert.equal(starter(lang).split(/^## /m).slice(1).every((b) => /^(Trigger|Spouštěč|Trigger):/m.test(b)), true);
    });
  }
  test('the English checklist has no Czech letters and no adapter names', () => {
    assert.doesNotMatch(starter('en'), /[ěščřžýáíéůúďťň]/i);
    // the upstream project names are guarded by the release snapshot check (scripts/release/publish-public.mjs, FORBIDDEN_TEXT); core may not import scripts/ (coupling gate)
    for (const lang of ['cs', 'en', 'de']) assert.doesNotMatch(starter(lang), /firebase/i);
  });
  test('the starter names the mode switch and the read-from-default-branch rule', () => {
    for (const lang of ['cs', 'en', 'de']) assert.match(starter(lang), /checklistMode[\s\S]*stin[\s\S]*vynucovat/);
  });
});

describe('check --repo lists the items that match the touches', () => {
  const root = queueProject();
  const body = (touches) => `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 1\ndepends:\nwindow: any\nrisk: A\ntouches: ${touches}\nbudget: 60\n-->\n\n# X\nMODEL: Sonnet\n${SECTIONS.map((s) => `${s}\n- ${s === '## Kritéria přijetí' ? 'testy zelené' : 'text'}`).join('\n')}`;
  async function run(touches, readFile) {
    const fake = fakeGithub({ issues: { 1: { body: body(touches), labels: ['prompt', 'prompt:pripraveno'] } } });
    const out = [];
    const repoInputs = { repoFiles: ['a.mjs', 'scripts/x.mjs'], issues: {}, commitInMaster: () => true, readFile };
    const code = await main(['check', '1', '--repo'], { client: ghClient({ token: 't', repo: 'o/r', fetchImpl: fake.fetchImpl, retries: 0 }), write: (s) => out.push(s), repoInputs, root });
    return { code, out: out.join('\n') };
  }
  test('reads REVIEW.md from the default branch (the readFile of the repo inputs) and names the matching items', async () => {
    const asked = [];
    const r = await run('scripts/x.mjs', (f) => { asked.push(f); return f === REVIEW_FILE ? SAMPLE : null; });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(asked.filter((f) => f === REVIEW_FILE), [REVIEW_FILE]);
    assert.match(r.out, /REVIEW\.md[\s\S]*R1 — Any change[\s\S]*R2 — Workflows only[\s\S]*R3 — Wildcard/);
    assert.doesNotMatch((await run('a.mjs', (f) => (f === REVIEW_FILE ? SAMPLE : null))).out, /R2 — Workflows only/);
  });
  test('no checklist, or a read that throws = the check output is unchanged and the exit code stays', async () => {
    const none = await run('scripts/x.mjs', () => null);
    assert.equal(none.code, 0);
    assert.doesNotMatch(none.out, /REVIEW\.md/);
    const broken = await run('scripts/x.mjs', (f) => { if (f === REVIEW_FILE) throw new Error('boom'); return null; });
    assert.equal(broken.code, 0);
    assert.doesNotMatch(broken.out, /REVIEW\.md|boom/);
  });
});
