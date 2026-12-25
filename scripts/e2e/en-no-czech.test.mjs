// T7r (issue #215): a FRESH `--language en --chat` install has no Czech left in any text file it generates: no diacritic in routines, rules, chat layer, data files, workflows, settings.
// Exceptions are listed explicitly with a reason (EXCEPTIONS: empty today — keep it that way). Under cs / without a language the generated output stays as it was (the cs checks below).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../../bin/teamwain.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
/** Czech letters (lower and upper case); `ó` is not Czech. */
export const CZECH = /[ěščřžýáíéůúťďňĚŠČŘŽÝÁÍÉŮÚŤĎŇ]/;
/** `path:line` -> reason. A generated line that may keep Czech (a proper name that must stay verbatim). Empty = no exception. */
export const EXCEPTIONS = Object.freeze({});
/**
 * `path` -> reason. A whole generated FILE that is not translated yet. Only with `--dispatch server`; the file is rendered from templates/server/dispatcher/README.md, which is
 * outside the `touches` of #215 (STOP rule: a patch is in the REPORT). Remove the entry when the server README has an en version (the "stale" test below fails then).
 */
export const FILE_EXCEPTIONS = Object.freeze({
  'deploy/server/dispatcher/README.md': 'templates/server/dispatcher/README.md is Czech only (63 lines); outside the touches of #215, to be translated with the server docs',
});
/** The words a block prints in the language the company chooses (T96j, #993): Czech stands next to English and German in one table. */
const WORD_TABLE = /^\.teamwain\/blocks\/[a-z0-9-]+\/files\/table\.py$/;
const COMBOS = [
  ['--sessions', 'claude-routines', '--dispatch', 'actions'],
  ['--sessions', 'claude-routines', '--dispatch', 'server'],
  ['--sessions', 'codex', '--dispatch', 'manual'],
  ['--sessions', 'copilot', '--dispatch', 'actions'],
];

async function install(extra, language) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-t7r-')));
  execFileSync('git', ['init', '-q', dir]);
  const r = await run(['init', '--dir', dir, ...(language ? ['--language', language] : []), '--repo', 'acme/demo', '--owner', 'acme', '--adapter-deploy', 'none', ...extra, '--chat'], { env: {} });
  assert.equal(r.code, 0, r.lines.join('\n'));
  return dir;
}
const walk = (dir, rel = '') => readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => {
  if (e.name === '.git') return [];
  const p = rel ? `${rel}/${e.name}` : e.name;
  return e.isDirectory() ? walk(dir, p) : [p];
});
/** `path:line: text` of every line with a Czech letter in a text file of the install (binary / non-UTF-8 files are skipped). */
export function czechLines(dir) {
  const out = [];
  for (const f of walk(dir)) {
    if (FILE_EXCEPTIONS[f] || WORD_TABLE.test(f)) continue;
    let text;
    try { text = readFileSync(join(dir, f), 'utf8'); } catch { continue; }
    text.split('\n').forEach((l, i) => { if (CZECH.test(l) && !EXCEPTIONS[`${f}:${i + 1}`]) out.push(`${f}:${i + 1}: ${l.slice(0, 120)}`); });
  }
  return out;
}

describe('T7r: an en install has no Czech', () => {
  test('the detector sees a Czech letter and nothing else', () => {
    assert.ok(CZECH.test('Kapitán') && CZECH.test('ŘÍZENÍ') && !CZECH.test('Captain — 🚫 ≠ ×') && !CZECH.test('ó'));
  });
  for (const extra of COMBOS) {
    test(`--language en --chat ${extra.join(' ')}: no Czech letter in any generated text file`, async () => {
      const dir = await install(extra, 'en');
      assert.deepEqual(czechLines(dir), []);
    });
  }
  test('the exceptions are explained (each has a non-empty reason) and the file exception is still needed', async () => {
    for (const [k, why] of Object.entries({ ...EXCEPTIONS, ...FILE_EXCEPTIONS })) assert.ok(typeof why === 'string' && why.trim() !== '', k);
    const dir = await install(COMBOS[1], 'en');
    for (const f of Object.keys(FILE_EXCEPTIONS)) assert.ok(CZECH.test(readFileSync(join(dir, f), 'utf8')), `${f} is clean now — remove it from FILE_EXCEPTIONS`);
  });
  test('the en install carries the en protocol names (data, routines, chat playbooks)', async () => {
    const dir = await install(COMBOS[0], 'en');
    const wq = JSON.parse(readFileSync(join(dir, 'deploy/work-queue.json'), 'utf8'));
    assert.deepEqual([wq.nightShift.reviewHeading, wq.nightShift.reservationHeading, wq.nightShift.noteHeading], ['## TASK REVIEW', '## NIGHT reservation', '## NIGHT']);
    const impl = readFileSync(join(dir, '.claude/routines/implementator.md'), 'utf8');
    assert.ok(impl.includes('(not set)') && !impl.includes('(nenastaveno)'));
    assert.ok(readFileSync(join(dir, '.teamwain/chat/zadani.md'), 'utf8').includes('prompt:ready'));
    assert.equal(readFileSync(join(dir, '.teamwain/chat/hlidka.md'), 'utf8'), readFileSync(join(ROOT, 'docs/chat/en/hlidka.md'), 'utf8'));
  });
  test('under cs the output is today\'s: Czech defaults, the cs playbooks, the Czech night headings', async () => {
    for (const language of ['cs', undefined]) {
      const dir = await install(COMBOS[0], language);
      const wq = JSON.parse(readFileSync(join(dir, 'deploy/work-queue.json'), 'utf8'));
      assert.deepEqual([wq.nightShift.reviewHeading, wq.nightShift.reservationHeading, wq.nightShift.noteHeading], language ? ['## REVIZE ZADÁNÍ', '## NOC rezervace', '## NOC'] : ['## TASK REVIEW', '## NIGHT reservation', '## NIGHT']);
      if (language) {
        assert.ok(readFileSync(join(dir, '.claude/routines/implementator.md'), 'utf8').includes('(nenastaveno)'));
        assert.equal(readFileSync(join(dir, '.teamwain/chat/zadani.md'), 'utf8'), readFileSync(join(ROOT, 'docs/chat/zadani.md'), 'utf8'));
      }
    }
  });
});
