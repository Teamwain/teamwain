// T94m (#968): the list of known fields (dispatch-shape.mjs) stops the start of the Dispatcher, so it must not lag behind the code. This test reads the SOURCES and the docs: every field of the Dispatcher
// data that something reads or names must be on the list. A new field that is not = red here, not a project that does not start.
// The scan is textual: it sees `cfg.section.field`, an alias (`const t = cfg.section` … `t.field`) and the fields of a Routine. A reader that hides the name (a computed key, another function's parameter) is not seen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DISPATCH_DEFAULTS, loadDispatchConfig } from '#core/config/dispatch.mjs';
import { dispatchProblems, knownFields } from '#core/config/dispatch-shape.mjs';
import { loadSchema } from '#core/config/index.mjs';
import { copyProject } from '#core/fixtures/project.mjs';
import { packageOf } from '#core/setup/routines.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const { fields, routine } = knownFields(DISPATCH_DEFAULTS);
const sources = (dirs, ext) => dirs.flatMap((d) => readdirSync(join(ROOT, d), { recursive: true }).map((f) => join(d, f)))
  .filter((f) => ext.test(f) && !/node_modules|__tests__|\.test\.mjs$/.test(f)).map((f) => ({ file: f, text: readFileSync(join(ROOT, f), 'utf8') }));
const CODE = sources(['core', 'adapters', 'bin', 'scripts', 'templates'], /\.mjs$/);
const DOCS = sources(['docs', 'templates'], /\.md$/);

/** Names of the variables that hold the Dispatcher data (or the whole config of the loop). */
const HOLDER = "(?:cfg|dispatch|dispatchData|loadDispatchConfig\\([^)]*\\)|loadProjectFile\\('dispatch'[^)]*\\))";
/** Every `section.field` read in the code -> the file; the alias counts only to the end of its top-level function. */
function fieldsRead() {
  const found = new Map();
  for (const { file, text } of CODE) for (const section of Object.keys(fields)) {
    for (const m of text.matchAll(new RegExp(`(?<![.\\w])${HOLDER}\\??\\.${section}\\??\\.([A-Za-z]\\w*)(?![\\w*])`, 'g'))) found.set(`${section}.${m[1]}`, file);
    for (const a of text.matchAll(new RegExp(`(?:const|let|,)\\s*(\\w+) = ${HOLDER}\\??\\.${section}\\s*(?:\\?\\?[^;]*)?;`, 'g'))) {
      const rest = text.slice(a.index); const end = rest.search(/\n\}/);
      for (const m of rest.slice(0, end < 0 ? undefined : end).matchAll(new RegExp(`(?<![.\\w])${a[1]}\\??\\.([A-Za-z]\\w*)`, 'g'))) found.set(`${section}.${m[1]}`, file);
    }
  }
  return found;
}
/** Fields of one Routine: `routine.x`, `r.x` of an entry of `routines`, `routines[key].x`. */
function routineFieldsRead() {
  const found = new Map();
  for (const { file, text } of CODE) {
    if (!/\bpackageOf\b|cfg\??\.routines|dispatchData|dispatch\.routines/.test(text)) continue;
    for (const m of text.matchAll(/(?<![.\w])(?:routine\??\.|(?:cfg\.routines|routines|r)\??\.?\[[^\]]+\]\??\.)([A-Za-z]\w*)/g)) found.set(m[1], file);
    for (const line of text.split('\n').filter((l) => /routines/.test(l) || /\[, r\]/.test(l))) for (const m of line.matchAll(/(?<![.\w])r\??\.([A-Za-z]\w*)/g)) found.set(m[1], file);
  }
  return found;
}
const known = (section, field) => fields[section] === null || Object.hasOwn(fields[section], field);

test('every field the code reads is known', () => {
  const read = fieldsRead();
  for (const must of ['model.reviewOpusPaths', 'stateIssue.number', 'tick.maxFiresPerTick', 'sign.notifyEnv', 'tokenWatch.usageFile', 'adaptive.underPlanGapPct', 'revize.timezone']) assert.ok(read.has(must), `the scan no longer sees ${must}`);
  assert.deepEqual([...read].filter(([k]) => !known(...k.split('.'))), []);
});

test('every field of a Routine the code reads is known', () => {
  const read = routineFieldsRead();
  for (const must of ['druh', 'model', 'modelReason', 'enabled', 'riziko', 'sharesWith']) assert.ok(read.has(must), `the scan no longer sees ${must}`);
  assert.deepEqual([...read].filter(([k]) => !Object.hasOwn(routine, k)), []);
});

test('every field the docs name is known', () => {
  const named = new Map();
  const re = new RegExp(`(?:\`|dispatch\\.|dispatch\\.json\` › \`)(${Object.keys(fields).join('|')})\\.([A-Za-z]\\w*)`, 'g');
  const other = (section, field) => /^(?:mjs|py|yml|json|env|test)$/.test(field) || Object.hasOwn(loadSchema().properties[section]?.properties ?? {}, field); // a file name, or a section of the same name in teamwain.config.json (`commands`)
  for (const { file, text } of DOCS) for (const m of text.matchAll(re)) named.set(`${m[1]}.${m[2]}`, file);
  const inPublic = !existsSync(join(ROOT, 'docs/rozhodnuti')); // the only place of `tokenWatch.usageFile`, not part of a public release
  for (const must of ['mergeWatch.allowed', ...(inPublic ? [] : ['tokenWatch.usageFile']), 'identity.patFallback', 'roles.reviewerB']) assert.ok(named.has(must), `the scan no longer sees ${must}`);
  assert.deepEqual([...named].filter(([k]) => !known(...k.split('.')) && !other(...k.split('.'))), []);
});

test('an Opus Routine with `modelReason` and the review rules in `model` start as before', () => {
  const root = copyProject(); const file = join(root, 'deploy/dispatch.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  data.routines['implementator-opus'].modelReason = 'hard work';
  Object.assign(data.model, { reviewOpusPaths: ['a/**'], reviewOpusContentPaths: ['b/**'], reviewOpusPatterns: ['x'] });
  writeFileSync(file, JSON.stringify(data));
  const cfg = loadDispatchConfig(root);
  assert.equal(packageOf({ role: 'implementator-opus', routine: cfg.routines['implementator-opus'], prompt: 'p', repo: 'a/b', base: 'main' }).model, 'opus');
  assert.deepEqual(cfg.model.reviewOpusPaths, ['a/**']);
  assert.deepEqual(dispatchProblems({ raw: { ...data, routines: { x: { druh: 'chat', model: 'opus', modelReson: 'typo' } } } }, { defaults: DISPATCH_DEFAULTS }).map((p) => p.vars), [{ field: 'routines.x.modelReson', near: 'modelReason' }]);
});
