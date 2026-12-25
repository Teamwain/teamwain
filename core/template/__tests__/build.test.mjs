// T10b (#252): `teamwain template build` — the content of the template repository "teamwain-start". OFFLINE: nothing leaves the process, nothing is written outside temporary directories.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { scanText } from '#core/security/secrets.mjs';
import { parseIssueForm } from '#core/setup/issue-form.mjs';
import { buildTemplate, IDEA_FORM_FILE, README_FILE, START_FORM_FILE, templateFiles } from '../build.mjs';
import { BOOTSTRAP_FILE, bootstrapWorkflow, teamwainSlug } from '../bootstrap.mjs';
import { TEMPLATE_DIR, narrowForm } from '../form.mjs';
import { IDEA_LABEL, PROBES, START_LABEL, START_TITLE_PREFIX, TEMPLATE_FORM_KEYS } from '../profile.mjs';
const { run } = await import(new URL('../../../bin/teamwain.mjs', import.meta.url).href); // computed URL: a literal relative import out of core/ counts as coupling

const tmp = () => mkdtempSync(join(tmpdir(), 'teamwain-tpl-test-'));
const walk = (d, base = d) => readdirSync(d).sort().flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f), base) : [join(d, f).slice(base.length + 1)]));
const built = (lang) => { const out = tmp(); const r = buildTemplate({ out, lang }); assert.equal(r.code, 0, r.lines.join('\n')); return out; };

test('build: the expected files exist in en and cs (workflows, bootstrap, both forms, both READMEs)', () => {
  for (const lang of LANGUAGES) {
    const out = built(lang);
    const files = walk(out);
    for (const f of [BOOTSTRAP_FILE, START_FORM_FILE, IDEA_FORM_FILE, README_FILE, `README.${LANGUAGES.find((l) => l !== lang)}.md`, '.github/workflows/setup-check.yml', '.github/workflows/dispatch-tick.yml', '.github/workflows/pr-tests.yml']) assert.ok(files.includes(f), `${lang}: ${f}`);
    assert.ok(files.filter((f) => f.startsWith('.github/workflows/')).length >= 20, 'all the caller workflows of the beginner profile');
  }
});

test('build: NOTHING that names the repository is shipped: no config, manifest, routines, rules, data, package.json (the bootstrap writes them)', () => {
  const files = walk(built('en'));
  for (const f of files) assert.ok(f.startsWith('.github/') || /^README(\.[a-z]+)?\.md$/.test(f), `unexpected file ${f}`);
  assert.ok(!files.includes('teamwain.config.json') && !files.includes('package.json') && !files.some((f) => f.startsWith('.teamwain/') || f.startsWith('.claude/') || f.startsWith('deploy/')));
});

test('the workflows are the same for every repository, owner, teamwain path and language: they name no repository at all', () => {
  const { files, varying } = templateFiles({ lang: 'en' });
  assert.deepEqual(varying, []);
  const text = [...files].filter(([p]) => p.startsWith('.github/workflows/') && p !== BOOTSTRAP_FILE).map(([, f]) => f.text).join('\n');
  for (const p of PROBES) for (const v of [p.repo, p.owner, p.teamwainDir]) assert.ok(!text.includes(v), v);
  assert.ok(text.includes('repo: ${{ github.repository }}'));
  assert.ok(!/__[A-Z_]+__/.test([...files.values()].map((f) => f.text).join('\n')), 'no unresolved placeholder');
});

test('the tag of the workflows, of the bootstrap and of the README is the --ref given', () => {
  const { files, ref } = templateFiles({ lang: 'cs', ref: 'v9.8.7' });
  assert.equal(ref, 'v9.8.7');
  const all = [...files].filter(([p]) => p.startsWith('.github/workflows/'));
  assert.ok(all.every(([, f]) => !/@v0\.1\.0/.test(f.text)));
  assert.ok(all.filter(([, f]) => /@v9\.8\.7/.test(f.text)).length >= 20);
  assert.match(files.get(BOOTSTRAP_FILE).text, /actions\/setup-ci@v9\.8\.7\n/);
  assert.ok(files.get(README_FILE).text.includes('**v9.8.7**'));
});

test('every YAML of the template parses (no duplicate key) and the generated ones carry what the bootstrap looks for', () => {
  for (const lang of LANGUAGES) {
    const { files } = templateFiles({ lang });
    for (const [p, f] of files) if (p.endsWith('.yml')) assert.doesNotThrow(() => parse(f.text), p);
    const start = parse(files.get(START_FORM_FILE).text);
    assert.deepEqual(start.labels, [START_LABEL]);
    assert.ok(start.title.startsWith(START_TITLE_PREFIX));
    const idea = parse(files.get(IDEA_FORM_FILE).text);
    assert.deepEqual(idea.labels, [IDEA_LABEL]);
    assert.equal(idea.body.find((b) => b.id === 'idea').validations.required, true);
    assert.ok(idea.name.length && idea.description.length);
  }
});

test('the start form: exactly the three beginner questions, from the setup form (same labels), the language of the template is preselected', () => {
  for (const lang of LANGUAGES) {
    const form = parse(templateFiles({ lang }).files.get(START_FORM_FILE).text);
    assert.deepEqual(form.body.filter((b) => b.id).map((b) => b.id), [...TEMPLATE_FORM_KEYS]);
    const language = form.body.find((b) => b.id === 'projectLanguage');
    assert.equal(language.attributes.options[language.attributes.default], lang);
    // every section GitHub would render from this form is understood by the parser of the setup (no unknown section)
    const body = form.body.filter((b) => b.id).map((b) => `### ${b.attributes.label}\n\n${b.attributes.options ? b.attributes.options[b.attributes.default] : '_No response_'}`).join('\n\n');
    const r = parseIssueForm(body);
    assert.deepEqual(r.errors, [], lang);
    assert.equal(r.lang, lang);
    assert.equal(r.answers.projectLanguage, lang);
  }
  assert.throws(() => narrowForm('name: x\nbody:\n  - type: markdown\n', ['nope']), /no question nope/);
});

test('the bootstrap workflow: on issues opened + manual run, the permissions of the interface, checkout then setup-ci with the issue number, never in the template itself', () => {
  const { files, slug, ref } = templateFiles({ lang: 'en' });
  const wf = parse(files.get(BOOTSTRAP_FILE).text);
  assert.deepEqual(wf.on.issues.types, ['opened', 'edited']);
  assert.ok(wf.on.workflow_dispatch.inputs['issue-number'].required);
  assert.deepEqual(wf.permissions, { contents: 'write', issues: 'write', 'pull-requests': 'write' });
  const job = wf.jobs.bootstrap;
  assert.ok(job.if.includes(START_LABEL) && job.if.includes('is_template != true') && job.if.includes("'workflow_dispatch'"), job.if);
  assert.match(job.steps[0].uses, /^actions\/checkout@[0-9a-f]{40}$/);
  assert.equal(job.steps[1].uses, `${slug}/actions/setup-ci@${ref}`);
  assert.equal(job.steps[1].with['issue-number'], '${{ github.event.issue.number || inputs.issue-number }}');
  assert.ok(!/run:/.test(files.get(BOOTSTRAP_FILE).text), 'no shell: nothing of the issue can reach a script');
  assert.throws(() => bootstrapWorkflow({ slug: 'a b', ref: 'v1' }), /bad repository/);
  assert.throws(() => bootstrapWorkflow({ slug: 'a/b', ref: 'v1; rm -rf /' }), /bad ref/);
  assert.throws(() => teamwainSlug(new Map([['x.yml', { text: 'uses: a/b/.github/workflows/x.yml@v1\nuses: c/d/.github/workflows/y.yml@v1\n' }]])), /2 repositories/);
});

test('the README carries the 4 steps, who does what, and the limits of phase 1 (Claude only; Codex via the classic installation) in en and cs', () => {
  const { files } = templateFiles({ lang: 'en' });
  const en = files.get(README_FILE).text;
  const cs = files.get('README.cs.md').text;
  assert.match(en, /Use this template/); assert.match(en, /Install teamwain/); assert.match(en, /checklist/i);
  assert.match(en, /Claude \(Routines\)/); assert.match(en, /ChatGPT \/ Codex/); assert.match(en, /no terminal|terminal/i);
  assert.match(cs, /Use this template/); assert.match(cs, /Install teamwain/); /* the README names the form of the BUILD language (en here), as GitHub shows it */ assert.match(cs, /checklist/);
  assert.match(cs, /Claude \(Routines\)/); assert.match(cs, /ChatGPT \/ Codex/);
  for (const l of LANGUAGES) assert.match(templateFiles({ lang: l }).files.get(README_FILE).text, /\*\*4\. [^\n]+\n[^\n]*templates\/setup\/main-lock\.json[^\n]*Import a ruleset/, `${l}: the lock is a step (T88d)`);
  assert.match(en, /\(README\.cs\.md\)/); assert.match(cs, /\(README\.md\)/);
  assert.ok(templateFiles({ lang: 'cs' }).files.get(README_FILE).text.includes('4 kroky'), 'README.md is in the language of the build');
});

test('no secret in the template (the secret scan of the repository runs over the built tree)', () => {
  for (const lang of LANGUAGES) {
    const out = built(lang);
    for (const f of walk(out)) assert.deepEqual(scanText(readFileSync(join(out, f), 'utf8')), [], f);
  }
});

test('the output directory: new / empty / only .git is fine; a directory with files is refused and nothing is written', () => {
  const full = tmp();
  writeFileSync(join(full, 'old.txt'), 'x');
  const r = buildTemplate({ out: full });
  assert.equal(r.code, 2);
  assert.deepEqual(readdirSync(full), ['old.txt']);
  const clone = tmp();
  mkdirSync(join(clone, '.git'));
  assert.equal(buildTemplate({ out: clone }).code, 0);
  assert.equal(buildTemplate({ out: join(tmp(), 'new', 'dir') }).code, 0);
  assert.equal(buildTemplate({}).code, 2);
  assert.equal(buildTemplate({ out: tmp(), lang: 'xx' }).code, 2);
  assert.equal(buildTemplate({ out: tmp(), ref: 'v1; x' }).code, 2);
});

test('CLI: `teamwain template build` writes the files; wrong arguments are refused with the usage', async () => {
  const out = tmp();
  const ok = await run(['template', 'build', '--out', out, '--lang', 'cs']);
  assert.equal(ok.code, 0, ok.lines.join('\n'));
  assert.ok(existsSync(join(out, BOOTSTRAP_FILE)));
  for (const argv of [['template'], ['template', 'build'], ['template', 'build', '--out', tmp(), '--dir', '.'], ['template', 'make', '--out', tmp()], ['template', 'build', '--out', tmp(), '--nope']]) {
    const r = await run(argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.ok(r.lines.some((l) => l.includes('teamwain template build')), argv.join(' '));
  }
});

test('actionlint (when installed; CI runs it on the built template too): the workflows of the template have no finding', (t) => {
  if (spawnSync('actionlint', ['--version']).status !== 0) return t.skip('actionlint is not installed here');
  for (const lang of LANGUAGES) {
    const out = built(lang);
    const files = walk(out).filter((f) => f.startsWith('.github/workflows/'));
    try { execFileSync('actionlint', ['-shellcheck=', ...files], { cwd: out, encoding: 'utf8' }); } catch (e) { assert.fail(`${lang}: ${e.stdout}${e.stderr}`); }
  }
});

// ---- T28a (#465): what the beginner test found ----
test('T28a: README names the form exactly as GitHub shows it (`name:` of the form) - every README, every build language, no second spelling', () => {
  for (const lang of LANGUAGES) {
    const { files } = templateFiles({ lang });
    const name = parse(files.get(START_FORM_FILE).text).name;
    for (const readme of LANGUAGES.map((l) => (l === lang ? README_FILE : `README.${l}.md`))) {
      assert.ok(files.get(readme).text.includes(`**${name}**`), `${lang}: ${readme} must say **${name}**`);
    }
  }
  // the sources hold the placeholder, never a literal name that could drift (the old names are the ones the test found)
  for (const l of LANGUAGES) {
    const src = readFileSync(join(TEMPLATE_DIR, `README.${l}.md`), 'utf8');
    assert.ok(src.includes('__FORM_NAME__'), l);
    assert.ok(!/Start the factory|Spustit Teamwain|Instalace Teamwain|Install teamwain|teamwain installieren/.test(src), `${l}: a literal form name in the README source`);
  }
});

test('T28a: step 1 of every README tells which button of "Use this template" to pick (not a codespace)', () => {
  const { files } = templateFiles({ lang: 'en' });
  for (const readme of [README_FILE, 'README.cs.md', 'README.de.md']) {
    const text = files.get(readme).text;
    assert.match(text, /\*\*Create a new repository\*\*/, readme);
    assert.match(text, /\*Open in a codespace\*/, readme);
  }
});

test('T28a: the bootstrap also runs on an EDIT of a still open form issue (a form error is fixed by Edit + save), never on a finished one', () => {
  const { files } = templateFiles({ lang: 'en' });
  const wf = parse(files.get(BOOTSTRAP_FILE).text);
  assert.ok(wf.on.issues.types.includes('edited'));
  const cond = wf.jobs.bootstrap.if;
  assert.ok(cond.includes("github.event.action != 'edited' || github.event.issue.state == 'open'"), cond);
  // the closed-issue guard sits INSIDE the issue-recognition branch: an edited, closed issue with the start label must not pass
  const evalIf = (ctx) => Function('ev', `with (ev) { return ${cond.replace(/^\$\{\{|\}\}$/g, '').replaceAll('github.event.repository.is_template', 'tpl').replaceAll('github.event_name', 'name').replaceAll('github.event.action', 'action').replaceAll('github.event.issue.state', 'state').replace(/contains\(github\.event\.issue\.labels\.\*\.name, '([^']+)'\)/, (_, l) => `labels.includes('${l}')`).replace(/startsWith\(github\.event\.issue\.title, '([^']+)'\)/, (_, p) => `title.startsWith('${p}')`)}; }`)(ctx);
  const base = { tpl: false, name: 'issues', action: 'opened', state: 'open', labels: [START_LABEL], title: 'x' };
  assert.equal(evalIf(base), true);
  assert.equal(evalIf({ ...base, action: 'edited' }), true, 'edit of an open form issue');
  assert.equal(evalIf({ ...base, action: 'edited', state: 'closed' }), false, 'edit of a finished (closed) form issue');
  assert.equal(evalIf({ ...base, action: 'edited', state: 'closed', labels: [], title: `${START_TITLE_PREFIX} Install` }), false, 'the title route is guarded too');
  assert.equal(evalIf({ ...base, action: 'edited', labels: [], title: 'another issue' }), false, 'a foreign issue');
  assert.equal(evalIf({ ...base, tpl: true }), false, 'never in the template itself');
});
