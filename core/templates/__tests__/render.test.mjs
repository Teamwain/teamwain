import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { render, listVariables, lookup, problems } from '../render.mjs';
import { buildContext, flatten, hookGlobsJs, textJs } from '../context.mjs';
import { VARIABLES, nest } from '../variables.mjs';
import { SAMPLE_CONFIG, SAMPLE_VARS } from './sample.mjs';

describe('render: placeholders', () => {
  test('replaces simple, dotted and spaced placeholders, an empty string is a valid value', () => {
    const ctx = { repo: 'a/b', labels: { ready: 'go' }, none: '', n: 3, yes: true };
    assert.equal(render('{{repo}} {{ labels.ready }} [{{none}}] {{n}} {{yes}}', ctx), 'a/b go [] 3 true');
  });
  test('an unknown variable is an error, never an empty string', () => {
    assert.throws(() => render('x {{nope}}', {}), /unknown variable: nope/);
    assert.throws(() => render('{{a.b}}', { a: {} }), /unknown variable: a\.b/);
    assert.throws(() => render('{{a}}', { a: null }), /unknown variable: a/);
  });
  test('all problems are listed at once, with the template name', () => {
    assert.throws(() => render('{{x}} {{y}}', {}, 'recenzent.md'), (e) => e.message.startsWith('recenzent.md:') && e.message.includes('x') && e.message.includes('unknown variable: y'));
  });
  test('a non-scalar value is an error (objects / arrays do not stringify to [object Object])', () => {
    assert.throws(() => render('{{a}}', { a: { b: 1 } }), /not a scalar: a/);
    assert.throws(() => render('{{a}}', { a: ['x'] }), /not a scalar: a/);
  });
  test('a malformed `{{` is an error (no silent leftover in a prompt)', () => {
    for (const t of ['{{ a b }}', '{{}}', '{{ 1a }}', 'x {{a']) assert.throws(() => render(t, { a: 'x' }), /malformed placeholder/, t);
  });
  test('single pass: a value containing a placeholder is not expanded again', () => {
    assert.equal(render('{{a}}', { a: '{{b}}', b: 'secret' }), '{{b}}');
  });
  test('only own properties resolve (constructor / __proto__ / toString)', () => {
    for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) assert.throws(() => render(`{{${k}}}`, {}), /unknown variable/, k);
    assert.equal(lookup({ a: { b: 1 } }, 'a.b.c'), undefined);
  });
  test('text without placeholders is returned unchanged ($ and backslashes are not special)', () => {
    const t = 'cost $1 $& \\n ${HOME} `code` $(cmd)';
    assert.equal(render(t, {}), t);
    assert.equal(render('{{a}}', { a: '$& $1 $$' }), '$& $1 $$');
  });
  test('listVariables: order of first use, no duplicates; problems() of a complete context is empty', () => {
    assert.deepEqual(listVariables('{{b}} {{a.c}} {{b}}'), ['b', 'a.c']);
    assert.deepEqual(problems('{{b}}', { b: 'x' }), []);
  });
});

describe('buildContext', () => {
  const build = (over = {}, inputs = {}) => buildContext(SAMPLE_CONFIG, { vars: { ...SAMPLE_VARS, ...over }, ...inputs });
  test('the sample is complete; every variable of the table is defined (adapter firebase)', () => {
    const { context, missing } = build();
    assert.deepEqual(missing, []);
    for (const v of VARIABLES) assert.notEqual(lookup(context, v.name), undefined, v.name);
  });
  test('config values: repo, branch, timezone, owner = first trust actor, approve channel', () => {
    const { context } = build();
    assert.equal(context.repo, 'acme/demo');
    assert.equal(context.defaultBranch, 'main');
    assert.equal(context.owner, 'acme-owner');
    assert.equal(context.approveChannel, 'none');
    assert.equal(context.files.workQueue, 'ops/work-queue.json');
  });
  test('missing required variables are all reported (teamwainDir has no default); an empty trust list = no owner', () => {
    const { missing } = buildContext({ ...SAMPLE_CONFIG, trust: { actors: [] } }, { vars: {} });
    assert.ok(missing.includes('teamwainDir') && missing.includes('owner'));
  });
  test('labels: generic defaults, data files override them', () => {
    assert.equal(build().context.labels.needsHuman, 'needs-human');
    const { context } = build({}, { releaseTrain: { labels: { ready: 'merge-me' } }, prRepair: { labels: { needsHuman: 'help', opravarAttempts: ['fix-a', 'fix-b'] } } });
    assert.equal(context.labels.ready, 'merge-me');
    assert.equal(context.labels.needsHuman, 'help');
    assert.equal(context.labels.opravar2, 'fix-b');
    assert.equal(context.labels.blocked, 'ship-blocked');
  });
  test('names come from the release-train data; an invalid name falls back to the defaults of the templates', () => {
    assert.equal(build({}, { releaseTrain: { names: { environment: 'prod-train' } } }).context.names.environment, 'prod-train');
    assert.equal(build().context.names.environment, 'teamwain-workflows');
  });
  test('dataPaths = config file + every set files.* path (unset ones are left out)', () => {
    const { context } = buildContext({ ...SAMPLE_CONFIG, files: { risk: 'r.json', workQueue: 'w.json' } }, { vars: SAMPLE_VARS });
    assert.equal(context.dataPaths, 'teamwain.config.json r.json w.json');
    assert.equal(context.files.runtimeSa, '(nenastaveno)');
  });
  test('without the Firebase adapter the firebase-only variables are not part of the context', () => {
    const { context, missing } = buildContext({ ...SAMPLE_CONFIG, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, adapterOptions: {} }, { vars: SAMPLE_VARS });
    assert.deepEqual(missing, []);
    assert.equal(context.firebase, undefined);
    assert.throws(() => render('{{firebase.region}}', context), /unknown variable/);
  });
  test('with the Firebase adapter a missing projectId is reported, not guessed', () => {
    const cfg = { ...SAMPLE_CONFIG, adapterOptions: { 'deploy-firebase': { region: 'x' } } };
    assert.ok(buildContext(cfg, { vars: SAMPLE_VARS }).missing.includes('firebase.projectId'));
  });
  test('vars: flat and nested forms are equal; arrays join; non-scalars are ignored', () => {
    assert.deepEqual(flatten({ docs: { routines: 'r.md' }, 'docs.gate': 'g', list: ['a', 'b'], bad: { x: {} }, n: null }), { 'docs.routines': 'r.md', 'docs.gate': 'g', list: 'a, b' });
    assert.equal(build({ docs: { routines: 'nested.md' } }).context.docs.routines, 'nested.md');
  });
  const globs = (paths) => JSON.parse(execFileSync('bash', ['-c', `node -e "console.log(JSON.stringify(${hookGlobsJs(paths)}))"`], { encoding: 'utf8' })); // read through the double quotes of a shell, as in the instruction
  test('hooksGlobsJs: a folder, an exact file and a real glob, each with everything under it', () => {
    assert.equal(build({ hooksPaths: '.a/**' }).context.hooksGlobsJs, "['.a','.a/\\u002a\\u002a']");
    assert.deepEqual(globs('.husky/** lefthook.yml, scripts/hooks/*.sh **/.husky/** háčky/'), ['.husky', '.husky/**', 'lefthook.yml', 'lefthook.yml/**', 'scripts/hooks/*.sh', 'scripts/hooks/*.sh/**', '**/.husky', '**/.husky/**', 'háčky', 'háčky/**']);
  });
  test('hooksGlobsJs: an entry that cannot be compared covers every file (fail closed)', () => {
    for (const odd of ['.{husky}/**', '.[h]usky/**', '!.husky/**', '"hooks/**"', '$HOME/**', '`id`/**', './.husky/**', '/hooks/**', '../hooks/**', 'a\\b/**', '/']) assert.deepEqual(globs(odd), ['**'], odd);
  });
  test('hooksPathsJs is the same text after the double quotes of a shell', () => {
    const odd = 'a"b/** c\'d/** $(id)/** `id`/** e\\f/** háčky/**';
    assert.equal(execFileSync('bash', ['-c', `node -e "process.stdout.write(${textJs(odd)})"`], { encoding: 'utf8' }), odd);
    assert.equal(build({ hooksPaths: '.a/**' }).context.hooksPathsJs, textJs('.a/**'));
  });
  test('nest: flat paths to a nested object', () => {
    assert.deepEqual(nest({ 'a.b': '1', 'a.c': '2', d: '3' }), { a: { b: '1', c: '2' }, d: '3' });
  });
  test('the variable table has no duplicates and a doc line for every entry', () => {
    const names = VARIABLES.map((v) => v.name);
    assert.equal(new Set(names).size, names.length);
    for (const v of VARIABLES) assert.ok(v.doc && ['config', 'data', 'derived', 'vars'].includes(v.source), v.name);
  });
});
