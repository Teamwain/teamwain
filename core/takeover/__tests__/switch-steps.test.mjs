// T94l (#967): a known purpose of a workflow never hides a step we do not know, however it is written; a script of package.json is judged by what it runs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findAutomation } from '../switch-find.mjs';
import { hasUnknownStep } from '../switch-steps.mjs';

const SCRIPTS = { test: 'vitest run', lint: 'eslint .', build: 'npm run lint && NODE_ENV=production vite build', 'build:site': 'vite build', 'build:deploy': 'vite build && fly deploy', ship: './go', prepare: 'husky', both: 'vite build', postboth: 'rsync -a dist srv:/www', loop: 'npm run loop', any: 'yarn' };
const pkg = (scripts = SCRIPTS) => JSON.stringify({ scripts });
const read = (files = {}) => (f) => ({ 'package.json': pkg(), 'api/package.json': pkg({ build: 'fly deploy' }), ...files })[f];
const job = (steps, above = '') => `on: push\n${above}jobs:\n  a:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@v4\n${steps}`;
const run = (...commands) => job(commands.map((c) => `      - run: ${c}\n`).join(''));
const known = (text, o) => assert.equal(hasUnknownStep(text, read(o)), false, text);
const unknown = (text, o) => assert.equal(hasUnknownStep(text, read(o)), true, text);

test('steps that certainly neither merge nor deploy', () => {
  for (const text of [
    run('npm ci', 'npm test'), run('npm ci && npm run build', 'npx vitest run'), run('|\n          npm ci\n          # a note\n\n          npm run lint'), run('npm test', 'echo "done"'), run('npm run build:site'), run('yarn', 'yarn build'), run('npm test -- --coverage'),
    run('"npm test" # why'), run("'npm ci'"), run('npm ci # a note'), run('|\n          npm run \\\n            build'), run('npm install --ignore-scripts'), run('>-\n          npm test'),
    job('      - name: Test\n        env:\n          A: b\n        run: npm test\n        shell: bash\n'), run('npm test').replaceAll('\n', '\r\n'),
    'on: push\ndefaults:\n  run:\n    shell: bash\njobs:\n  a:\n    steps:\n    - uses: "actions/setup-node@v4"\n      with: { node-version: 22 }\n    - run: npm test\n  b:\n    strategy:\n      matrix: { os: [a, b] }\n    steps:\n    - run: npm run lint\n',
  ]) known(text);
});

test('a script is followed to what it runs, with its pre and post, in the folder it runs in', () => {
  for (const c of ['npm run build:deploy', 'npm run ship', 'npm run missing', 'npm run both', 'npm run loop', 'yarn ship', 'npm --prefix api run build', 'npm run build -w api', 'npm run build --workspace=api', 'npm run any -- ship', 'npm test -- --reporter=$X', 'npm install left-pad']) unknown(run(c));
  known(run('npm run build'));
  unknown(run('npm run build'), { 'package.json': pkg({ build: 'vite build && fly deploy' }) });
  unknown(run('npm ci'), { 'package.json': pkg({ postinstall: 'node ship.mjs' }) });
  known(run('npm ci --ignore-scripts'), { 'package.json': pkg({ postinstall: 'node ship.mjs' }) });
  for (const broken of ['not json', undefined, '{"scripts":{"build":1}}']) unknown(run('npm run build'), { 'package.json': broken });
  unknown(run('cd api && npm run build'));
  unknown(run('cd ../api && npm test'));
  unknown(job('      - run: npm run build\n        working-directory: api\n'));
  unknown(job('      - run: npm run build\n        working-directory: ${{ x }}\n'));
  unknown(job('      - run: npm run build\n', 'defaults:\n  run:\n    working-directory: api\n'));
  known(run('cd site && npm run build'), { 'site/package.json': pkg() });
});

test('commands and actions that are not on the list', () => {
  for (const c of ['rsync -a dist/ user@srv:/www', './go', 'npm test && ./go', '|\n          npm run build\n          ssh srv reload', 'echo $(./go)', 'node x.mjs', 'npm test | sh', 'npm test & ./go', 'npx vitest-deploy', 'npx tsc-ship']) unknown(run(c));
  unknown(job('      - uses: SamKirkland/FTP-Deploy-Action@v4\n'));
  unknown(job('      - run: npm test\n        shell: ./ship {0}\n'));
  unknown(run('npm test').replace('jobs:', 'defaults:\n  run:\n    shell: ./ship {0}\njobs:'));
});

test('a way of writing we do not read is a question, not "nothing there"', () => {
  for (const step of [
    '- run: npm run build &&\n          rsync -a dist srv:/www', '- { uses: SamKirkland/FTP-Deploy-Action@v4 }', '- {uses: a/b@v1}', '- run:\n          ./ship', '- "run": ./ship', "- 'uses': a/b@v1", '- name: only a name', '- run: ""', '- run: |', '- run: "npm test\\n./ship"',
    '- *ship', '- &ship\n        run: ./ship', '- run: *ship', '- <<: *ship', '- ? run\n        : ./ship', '- - run: ./ship', '- name: a\n        run: ./ship\n        run: npm test', '- name: a\n        uses: actions/checkout@v4\n        run: npm test', '- name: a\n        env: { run: x }\n        run: npm test', '- ./ship', '-\n        run: ./ship',
  ]) unknown(job(`      ${step}\n`));
  for (const text of [
    'on: push\njobs:\n  a:\n    uses: acme/shared/.github/workflows/x.yml@v1\n  b:\n    steps:\n      - run: npm test\n', 'on: push\njobs: { a: { steps: [{ run: ./ship }] } }\n', 'on: push\njobs:\n  a:\n    steps: [{ run: ./ship }]\n', 'on: push\njobs:\n  a:\n    steps:\n', 'on: push\n', '',
    'on: push\njobs:\n  a:\n    "steps":\n      - run: ./ship\n  b:\n    steps:\n      - run: npm test\n', 'on: push\njobs:\n  a:\n    steps:\n      [{ run: ./ship }]\n  b:\n    steps:\n      - run: npm test\n', 'on: push\njobs:\n  a:\n    steps :\n      - run: ./ship\n  b:\n    steps:\n      - run: npm test\n', 'on: push\njobs:\n  a:\n    uses : acme/shared/.github/workflows/x.yml@v1\n  b:\n    steps:\n      - run: npm test\n', 'on: push\njobs:\n  a: {steps: [{run: ./ship}]}\n  b:\n    steps:\n      - run: npm test\n',
  ]) unknown(text);
});

test('one purpose found does not hide the rest; settings of services that merge or deploy are asked about', () => {
  const sure = (text, part) => findAutomation({ files: ['.github/workflows/a.yml', 'package.json'], read: (f) => (f === 'package.json' ? pkg() : text) }, null, part).own[0].sure;
  for (const part of ['merge', 'deploy']) assert.deepEqual([sure(run('npm test'), part), sure(run('npm test', 'npm run build:deploy'), part)], [true, false], part);
  const services = (part) => findAutomation({ files: ['.mergify.yml', '.kodiak.toml', 'vercel.json', 'shop/netlify.toml', 'docs/vercel.json.md'], read: () => '' }, null, part).scripts;
  assert.deepEqual([services('merge'), services('deploy'), services('checks')], [['.kodiak.toml', '.mergify.yml'], ['shop/netlify.toml', 'vercel.json'], []]);
});

const asked = (files, part) => findAutomation({ files: Object.keys(files), read: (f) => files[f] }, null, part).scripts;
test('Renovate is asked about when it merges, or when we cannot tell', () => {
  const says = (text, file = 'renovate.json') => asked({ [file]: text }, 'merge').length === 1;
  for (const file of ['renovate.json', 'renovate.json5', '.github/renovate.json', '.renovaterc', '.renovaterc.json']) assert.ok(says('{ "automerge": true }', file), file);
  for (const text of ["{ packageRules: [{ matchUpdateTypes: ['patch'], automerge: true }] }", '{ "extends": ["config:recommended", ":automergeMinor"] }', '{ "extends": ["local>acme/renovate-config"] }', '{ "automerge": false, "minor": { "automerge": true } }', '{ "extends": ["@acme/renovate-config"] }', "{ extends: ['config:recommended', 'acme'] }", '{ "extends": ["npm>@acme/x:base"] }', '{ "extends": "@acme" }', undefined]) assert.ok(says(text), text);
  for (const text of ['{ "$schema": "https://docs.renovatebot.com/renovate-schema.json", "extends": ["config:recommended"] }', '{ "automerge": false, "automergeType": "pr", "platformAutomerge": true }', '{ "extends": ["config:recommended", ":dependencyDashboard", "schedule:weekly", "group:allNonMajor"], "assignees": ["@acme"] }']) assert.ok(!says(text), text);
  for (const own of ['"automerge": true', '"extends": ["@acme/renovate-config"]']) assert.ok(says(`{ "renovate": { ${own} } }`, 'package.json'), own);
  for (const text of ['{ "scripts": { "automerge": "x" } }', '{ "renovate": { "extends": ["config:recommended"] } }', 'not json']) assert.ok(!says(text, 'package.json'), text);
  assert.deepEqual(asked({ 'renovate.json': '{ "automerge": true }' }, 'deploy'), []);
});

test('build services outside GitHub are asked about before deploying', () => {
  const names = ['.circleci/config.yml', '.gitlab-ci.yml', 'azure-pipelines.yml', '.travis.yml', 'bitbucket-pipelines.yml', 'cloudbuild.yaml', 'apphosting.yaml', 'codemagic.yaml'];
  for (const name of names) assert.deepEqual(asked({ [name]: 'x: y\n', 'README.md': '' }, 'deploy'), [name]);
});
