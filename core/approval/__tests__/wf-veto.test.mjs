// Ported from <upstream> scripts/release/__tests__/wf-veto.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); names of the train workflows are generic here.
// VETO-WF-R2A-STIN (#1358): pravidla „workflow PR smí vetem“ — čistá funkce, bez sítě a fs.
// Scénáře ze zadání + obcházení přes nezměněný nadřazený klíč (např. `contents: write` pod `permissions:` v kontextu).
// Mutace: (a) bez kontroly `permissions` → padá „permissions: {}“; (b) bez toLowerCase → padá „Secrets:“; (c) chybějící patch → true → padá „chybějící patch“.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workflowVetoEligible as eligibleWith, parsePatch, keyOf } from '#core/approval/wf-veto.mjs';
import { DEFAULT_WORKFLOW_TAP_FILES } from '#core/config/risk-b.mjs';

// Port: the files of the approval mechanism come from `riskB.workflowTapFiles` (generic names; the real project list is in examples/).
const workflowVetoEligible = (a) => eligibleWith({ tapFiles: DEFAULT_WORKFLOW_TAP_FILES, ...a });

const wf = (name) => ['.github', 'workflows', name].join('/');
const CI = wf('ci-example.yml');
const mod = (filename, status = 'modified') => ({ filename, status });
const judge = (patch, file = mod(CI)) => workflowVetoEligible({ files: [file], patchByFile: { [file.filename]: patch } });
const yes = (r) => assert.equal(r.eligible, true, JSON.stringify(r.reasons));
const no = (r, re) => {
  assert.equal(r.eligible, false, 'má být klepnutí');
  assert.ok(r.reasons.length > 0, 'chybí důvod');
  if (re) assert.ok(r.reasons.some((x) => re.test(x)), `žádný důvod neodpovídá ${re}: ${JSON.stringify(r.reasons)}`);
};

// Hunk uvnitř kroku: změna jen `run:` (kotva `- name:` je v kontextu).
const RUN_ONLY = [
  '@@ -20,4 +20,4 @@ jobs:',
  '       - name: Test',
  '-        run: npm test',
  '+        run: npm test -- --reporter=dot',
  '       - name: Build',
  '         run: npm run build',
].join('\n');

const jobHunk = (changed) => ['@@ -1,4 +1,5 @@', ' jobs:', '   build:', ...changed, '     steps:', '       - name: Test'].join('\n');

test('změna jen run: kroku → eligible', () => {
  yes(judge(RUN_ONLY));
  // víceřádkový run blok: kotva je přes `run: |` a `- name:` v kontextu
  yes(judge(['@@ -10,4 +10,5 @@', '       - name: Lint', '         run: |', '           npm ci', '+          npm run lint', '           echo done'].join('\n')));
});

test('přidání / odebrání permissions: → klepnutí', () => {
  no(judge(jobHunk(['+    permissions: {}'])), /obsahuje permissions/);
  no(judge(['@@ -1,5 +1,4 @@', ' jobs:', '   build:', '-    permissions: {}', '     steps:', '       - name: Test'].join('\n')), /obsahuje permissions/);
  no(judge(['@@ -1,3 +1,5 @@', ' name: CI', '+permissions:', '+  contents: write', ' on: push', ' jobs:'].join('\n')), /permissions/);
});

test('secrets.X a Secrets: (velká písmena, mezery kolem :) → klepnutí', () => {
  no(judge(RUN_ONLY.replace('npm test -- --reporter=dot', 'echo ${{ secrets.X }}')), /secrets/);
  no(judge(jobHunk(['+    Secrets :  inherit'])), /obsahuje secrets/);
  no(judge(jobHunk(['+    SECRETS: inherit'])), /obsahuje secrets/);
  no(judge(RUN_ONLY.replace('npm test -- --reporter=dot', "echo ${{ secrets['X'] }}")), /secrets/);
});

test('změna pinu uses:, runs-on, pull_request_target, workflow_run, environment, tokeny → klepnutí', () => {
  const step = (o, n) => ['@@ -5,3 +5,3 @@', '       - name: Checkout', `-        uses: ${o}`, `+        uses: ${n}`, '       - name: Test'].join('\n');
  no(judge(step('actions/checkout@aaa', 'actions/checkout@bbb')), /uses/);
  no(judge(jobHunk(['+    runs-on: runner-arm64'])), /runs-on/);
  no(judge(['@@ -1,3 +1,4 @@', ' on:', '   push:', '+  pull_request_target:', ' jobs:'].join('\n')), /pull_request_target/);
  no(judge(['@@ -1,3 +1,4 @@', ' on:', '   push:', '+  workflow_run:', ' jobs:'].join('\n')), /workflow_run/);
  no(judge(jobHunk(['+    environment: captain-workflows'])), /environment/);
  no(judge(jobHunk(['+    Environment : prod'])), /environment/);
  for (const v of ['${{ github.token }}', '$GITHUB_TOKEN', '$CAPTAIN_WORKFLOWS_TOKEN', 'id-token']) {
    no(judge(RUN_ONLY.replace('npm test -- --reporter=dot', `echo ${v}`)), /token/i);
  }
});

test('obcházení: dítě nezměněného citlivého klíče → klepnutí', () => {
  // `contents: read` → `write` pod `permissions:` v kontextu: slovo permissions v +/- řádku není
  no(judge(['@@ -1,3 +1,3 @@', ' permissions:', '-  contents: read', '+  contents: write', ' on: push'].join('\n')), /oprávnění|permissions/);
  // label runneru v seznamu pod runs-on
  no(judge(['@@ -2,4 +2,4 @@', '   build:', '     runs-on:', '-      - ubuntu-latest', '+      - self-hosted', '     steps:'].join('\n')), /runs-on/);
  // jméno environmentu na dalším řádku
  no(judge(['@@ -2,4 +2,4 @@', '   deploy:', '     environment:', '-      name: staging', '+      name: production', '     steps:'].join('\n')), /environment/);
  // obraz kontejneru
  no(judge(['@@ -2,4 +2,4 @@', '   build:', '     container:', '-      image: node:20', '+      image: node:22', '     steps:'].join('\n')), /container/);
  // rodič mimo hunk (nejde vyloučit permissions) → fail closed
  no(judge(['@@ -40,2 +40,2 @@', '       foo: 1', '-      bar: 2', '+      bar: 3'].join('\n')), /nadřazený klíč/);
  // YAML kotva / merge klíč, escapovaný a složený klíč
  no(judge(jobHunk(['+    <<: *perms'])), /YAML/);
  no(judge(jobHunk(['+    "perm\\x69ssions": {}'])), /escapovaný/);
  no(judge(jobHunk(['+    ? perm'])), /složený/);
});

test('mechanismus schvalování / veta / kapitána → vždy klepnutí, i se změnou jen run:', () => {
  for (const n of ['ship-all.yml', 'b-tap.yml', 'captain.yml', 'captain-after.yml', 'batch.yml', 'batch-gate.yml']) {
    no(judge(RUN_ONLY, mod(wf(n))), /mechanismus/);
  }
});

// #1372 (RECENZE 1. kolo): workflowy vlaku s tokenem / HMAC / razítkem brány; jména skládaná za běhu, po jednom scénáři na soubor.
for (const n of [['ship', 'one'], ['b', 'request'], ['newfn', 'request'], ['window'], ['review', 'record']].map((p) => `${p.join('-')}.yml`)) {
  test(`mechanismus vlaku ${n}: změna jen run: → klepnutí`, () => {
    no(judge(RUN_ONLY, mod(wf(n))), /mechanismus/);
    no(judge(RUN_ONLY, mod(wf(n.replace(/\.yml$/, '.yaml')))), /mechanismus/);
  });
}

test('smazaný, přejmenovaný, zkopírovaný workflow a neznámý stav → klepnutí', () => {
  no(judge(RUN_ONLY, mod(CI, 'removed')), /smazání/);
  no(judge(RUN_ONLY, { filename: CI, status: 'renamed', previous_filename: wf('old.yml') }), /přejmenování/);
  no(judge(RUN_ONLY, { filename: CI, status: 'modified', previous_filename: wf('old.yml') }), /přejmenování/);
  no(judge(RUN_ONLY, mod(CI, 'copied')), /přejmenování/);
  no(judge(RUN_ONLY, mod(CI, 'changed')), /nelze posoudit/);
  no(judge(RUN_ONLY, { filename: CI }), /nelze posoudit/);
});

test('chybějící / neparsovatelný / binární patch → klepnutí', () => {
  no(workflowVetoEligible({ files: [mod(CI)], patchByFile: {} }), /patch chybí/);
  no(workflowVetoEligible({ files: [mod(CI)] }), /patch chybí/);
  no(judge(''), /patch chybí/);
  no(judge('Binary files a and b differ'), /nejde přečíst/);
  no(judge('+run: x'), /nejde přečíst/);
  no(judge('@@ -1,2 +1,2 @@\n x\n+y'), /nejde přečíst/); // počty v hlavičce nesedí
  no(judge('@@ -1 +1 @@\n*x'), /nejde přečíst/);
  no(judge('@@ -1 +1 @@\n x'), /žádný změněný řádek/);
});

test('soubor mimo .github/workflows/**, prázdný a vadný seznam → klepnutí', () => {
  const j = (...p) => p.join('/');
  const outside = [j('docs', 'a.yml'), j('.github', 'workflows', ''), j('.github', 'workflows', '..', 'ci.yml'), ['.github', 'workflows', 'ci.yml'].join('\\'), j('.github', 'actions', 'x', 'action.yml')];
  for (const f of outside) {
    no(judge(RUN_ONLY, mod(f)), /mimo/);
  }
  no(workflowVetoEligible({ files: [], patchByFile: {} }), /prázdný/);
  no(workflowVetoEligible({}), /prázdný/);
  no(workflowVetoEligible(), /prázdný/);
  no(workflowVetoEligible({ files: [CI], patchByFile: { [CI]: RUN_ONLY } }), /filename/);
  // jeden špatný soubor shodí celé PR
  const ok = mod(wf('a.yml'));
  no(workflowVetoEligible({ files: [ok, mod(CI, 'removed')], patchByFile: { [ok.filename]: RUN_ONLY, [CI]: RUN_ONLY } }));
});

test('klíčové slovo jen v kontextu (bez +/-) → eligible', () => {
  yes(judge([
    '@@ -1,8 +1,8 @@',
    ' permissions:',
    '   contents: read',
    ' jobs:',
    '   build:',
    '     runs-on: ubuntu-latest',
    '     steps:',
    '       - name: Test',
    '-        run: npm test',
    '+        run: npm test -- --ci',
  ].join('\n')));
  yes(judge(['@@ -3,4 +3,4 @@', '       - uses: actions/checkout@abc', '       - name: Test', '-        run: echo a', '+        run: echo b', '         env:'].join('\n')));
});

test('přidaný workflow bez citlivých klíčů je přípustný, s nimi ne; Map jako patchByFile', () => {
  const added = mod(wf('new.yml'), 'added');
  yes(judge(['@@ -0,0 +1,3 @@', '+name: X', '+jobs:', '+  build:'].join('\n'), added));
  const r = workflowVetoEligible({ files: [added], patchByFile: new Map([[added.filename, '@@ -0,0 +1,2 @@\n+name: X\n+# komentář']]) });
  yes(r);
  no(workflowVetoEligible({ files: [added], patchByFile: new Map([[added.filename, '@@ -0,0 +1,2 @@\n+on: push\n+name: X']]) }), /klíč on/);
});

test('pomocné funkce: keyOf a parsePatch', () => {
  assert.equal(keyOf('    - Name: x'), 'name');
  assert.equal(keyOf('  "on":'), 'on');
  assert.equal(keyOf('  echo a: b'), null);
  assert.equal(parsePatch(null), null);
  assert.equal(parsePatch('@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file').length, 1);
  assert.equal(parsePatch('@@ -1,2 +1,2 @@\n-a\n+b\n c\n@@ -9 +9 @@\n-x\n+y').length, 2);
  assert.equal(parsePatch('@@ -1,2 +1,1 @@\n-a\n+b\n c\n@@ -9 +9 @@\n-x\n+y'), null);
});
