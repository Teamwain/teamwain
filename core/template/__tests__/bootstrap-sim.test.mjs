// T10b (#252): the whole path of a beginner, OFFLINE: `template build` -> a new repository made from it -> the form issue -> `setup --ci --from-issue` with the fake `gh` (pattern of core/setup/__tests__/ci.test.mjs)
// -> `teamwain sync --check` shows no drift (T50g: but the schedule of the tick, which the first `sync` adds) and the offline doctor has no error. The template has no config, so the bootstrap writes it: with `workflows.repoRef`, which is what makes the workflows equal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { runInit } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { runSetupCi } from '#core/setup/ci.mjs';
import { secretsOf } from '#core/ui/extras.mjs';
import { runRoutines } from '#core/setup/routines-run.mjs';
import { TEMPLATE_BY_KIND } from '#core/setup/routines.mjs';
import { BEGINNER_MAX_MANUAL, MARKER, installItems, manualStepCount, profileOfConfig, progress, verifyItems } from '#core/setup/checklist.mjs';
import { EMPTY_RESPONSE, formLabel } from '#core/setup/issue-form.mjs';
import { DATE, fakeGithub } from '#core/setup/__tests__/fake-gh.mjs';
import { buildTemplate } from '../build.mjs';
import { BEGINNER, TEMPLATE_FORM_KEYS } from '../profile.mjs';

const TOKEN = `${'ghs'}_${'FAKE-INSTALLATION-TOKEN-0123456789'}`; // assembled, so no scanner takes the fixture for a real token
const walk = (d, base = d) => readdirSync(d).sort().flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f), base) : [join(d, f).slice(base.length + 1)]));
const YES = { en: 'yes', cs: 'ano', de: 'ja' };
const TICK = '.github/workflows/dispatch-tick.yml';

/**
 * T50g: the template tick has NO schedule (a private repository would pay for runs that end on the gate). This bootstrap is the `routines-api` path, so its config renders the tick WITH the
 * schedule: until the first `teamwain sync` the ONLY drift is that file (a clean "would update", never a conflict), and the sync adds exactly the schedule block.
 */
function onlyTickCronDrift(dir) {
  const check = runSync({ dir, check: true });
  const text = check.lines.join('\n');
  assert.equal(check.code, 1, text);
  assert.deepEqual([...new Set([...text.matchAll(/\.github\/workflows\/[\w.-]+/g)].map((m) => m[0]))], [TICK], text);
  assert.doesNotMatch(text, /^(conflict|konflikt|Konflikt):/im, text);
  assert.match(check.lines.at(-1), /\b1 (to change|ke změně|zu ändern), 0 (conflict|konflikt|Konflikt)/);
}
/** After the first `sync` the project has the schedule and no drift. */
function syncAddsTickCron(dir) {
  const applied = runSync({ dir });
  assert.equal(applied.code, 0, applied.lines.join('\n'));
  assert.match(readFileSync(join(dir, TICK), 'utf8'), /schedule:\n\s+- cron: '\*\/15 \* \* \* \*'/);
  const after = runSync({ dir, check: true });
  assert.equal(after.code, 0, after.lines.join('\n'));
  assert.match(after.lines.at(-1), /\b0 (to change|ke změně|zu ändern), 0 (conflict|konflikt|Konflikt)/);
}

/** The body GitHub renders from the three questions of the template form (what the owner answered in `answerLang`). */
const formBody = (answerLang, { approvers = EMPTY_RESPONSE, advisor = EMPTY_RESPONSE } = {}) => TEMPLATE_FORM_KEYS.map((k) => `### ${formLabel(k, answerLang)}\n\n${{ projectLanguage: answerLang, approvers, trialIssue: YES[answerLang], design: 'none', designDetail: EMPTY_RESPONSE, advisor }[k]}`).join('\n\n');

/** A repository made from the template: a directory with the built files only. */
function fromTemplate(lang) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-tpl-repo-')));
  const r = buildTemplate({ out: dir, lang });
  assert.equal(r.code, 0, r.lines.join('\n'));
  return dir;
}

async function bootstrap({ templateLang, answerLang, repo = 'acme/demo', owner = 'acme', approvers }) {
  const dir = fromTemplate(templateLang);
  const template = walk(dir).length;
  const f = fakeGithub({ users: { [owner]: 11, 'second-user': 22 }, issues: [{ number: 1, state: 'open', title: 'start', author_association: 'OWNER', body: formBody(answerLang, { approvers }), labels: [] }], forbidden: [/\/rulesets$/] });
  const doctor = async (o) => (o.online ? { code: 0, lines: [], findings: [] } : runDoctor(o)); // the online doctor would call GitHub; the offline one is the real one
  const r = await runSetupCi({ issue: 1, dir, env: { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: repo }, exec: f.exec, doctor, date: DATE });
  return { dir, r, f, template };
}

for (const templateLang of LANGUAGES) for (const answerLang of LANGUAGES) {
  test(`template ${templateLang}, answered ${answerLang}: the bootstrap succeeds, sync --check shows only the tick schedule (T50g) that the first sync adds, the offline doctor has no error, the workflows stay byte for byte`, async () => {
    const dir = fromTemplate(templateLang);
    const before = new Map(walk(join(dir, '.github', 'workflows')).map((p) => [p, readFileSync(join(dir, '.github', 'workflows', p), 'utf8')]));
    const f = fakeGithub({ users: { acme: 11 }, issues: [{ number: 1, state: 'open', title: 'start', author_association: 'OWNER', body: formBody(answerLang), labels: [] }], forbidden: [/\/rulesets$/] });
    const doctor = async (o) => (o.online ? { code: 0, lines: [], findings: [] } : runDoctor(o));
    const r = await runSetupCi({ issue: 1, dir, env: { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' }, exec: f.exec, doctor, date: DATE });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
    assert.equal(cfg.project.repo, 'acme/demo');
    assert.equal(cfg.workflows.repoRef, 'github.repository');
    assert.equal(cfg.project.language, answerLang);
    assert.deepEqual([cfg.adapters.sessions, cfg.adapters.deploy, cfg.dispatch.mode], [BEGINNER.sessions, BEGINNER.deploy, BEGINNER.dispatch]);
    for (const [p, text] of before) assert.equal(readFileSync(join(dir, '.github', 'workflows', p), 'utf8'), text, `${p} was not touched`);
    assert.deepEqual(walk(join(dir, '.github', 'workflows')), [...before.keys()]);
    onlyTickCronDrift(dir);
    const doc = await runDoctor({ dir, online: false });
    assert.equal(doc.code, 0, doc.lines.join('\n'));
    assert.deepEqual((doc.findings ?? []).filter((x) => x.level === 'error'), []);
    syncAddsTickCron(dir);
  });
}

test('another repository and owner: the very same template files give the same result (nothing in them is tied to a repository)', async () => {
  const a = await bootstrap({ templateLang: 'en', answerLang: 'en' });
  const b = await bootstrap({ templateLang: 'en', answerLang: 'en', repo: 'zed/two-x', owner: 'zed', approvers: 'second-user' });
  for (const x of [a, b]) { assert.equal(x.r.code, 0, x.r.lines.join('\n')); onlyTickCronDrift(x.dir); }
  assert.equal(JSON.parse(readFileSync(join(b.dir, 'teamwain.config.json'), 'utf8')).project.repo, 'zed/two-x');
  assert.deepEqual(walk(join(a.dir, '.github', 'workflows')), walk(join(b.dir, '.github', 'workflows')));
  for (const p of walk(join(a.dir, '.github', 'workflows'))) assert.equal(readFileSync(join(a.dir, '.github', 'workflows', p), 'utf8'), readFileSync(join(b.dir, '.github', 'workflows', p), 'utf8'), p);
});

test('the bootstrap wrote what the template does not have (config, routines, data, package.json), and no workflow', async () => {
  const { dir, template, f } = await bootstrap({ templateLang: 'en', answerLang: 'en' });
  const files = walk(dir);
  for (const p of ['teamwain.config.json', '.teamwain/manifest.json', 'package.json', 'deploy/work-queue.json', '.claude/routines/implementator.md']) assert.ok(files.includes(p), p);
  assert.ok(files.length > template);
  const adds = f.calls.filter((c) => c.cmd === 'git' && c.args[0] === 'add').map((c) => c.args.join(' '));
  assert.ok(adds.length > 0 && adds.every((l) => !/\.github\/workflows/.test(l)), adds.join('\n'));
});

test('without `repoRef` the init would write the repository into the workflows, so they would differ from the template (this is what the key prevents)', () => {
  const template = readFileSync(join(fromTemplate('en'), '.github/workflows/setup-check.yml'), 'utf8');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-tpl-x-')));
  assert.equal(runInit({ ...BEGINNER, repoRef: undefined, dir, repo: 'acme/demo', owner: 'acme' }).code, 0);
  const plain = readFileSync(join(dir, '.github/workflows/setup-check.yml'), 'utf8');
  assert.ok(plain.includes('repo: acme/demo') && !template.includes('acme/demo'));
  assert.notEqual(plain, template);
});

test('init: `repoRef` is validated (an unknown value is refused, nothing written) and written into the config', () => {
  const bad = runInit({ ...BEGINNER, repoRef: 'github.actor', dir: realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-tpl-y-'))), repo: 'acme/demo', owner: 'acme' });
  assert.equal(bad.code, 2);
  assert.match(bad.lines.at(-1), /repoRef must be one of github\.repository/);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-tpl-z-')));
  assert.equal(runInit({ ...BEGINNER, dir, repo: 'acme/demo', owner: 'acme' }).code, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).workflows.repoRef, 'github.repository');
  assert.match(readFileSync(join(dir, '.github/workflows/setup-check.yml'), 'utf8'), /repo: \$\{\{ github\.repository \}\}/);
});

// T10c (#258): the beginner profile end to end — the minimum of Routines, the checklist with ONE mandatory item for the person and the optional ⚪ group, `teamwain routines` with the enabled roles only.
for (const lang of LANGUAGES) {
  test(`beginner profile (${lang}): ONE Routine, one repository token, optional security listed apart and not counted, at most four manual steps`, async () => {
    const dir = fromTemplate(lang);
    const f = fakeGithub({ users: { acme: 11 }, issues: [{ number: 1, state: 'open', title: 'start', author_association: 'OWNER', body: formBody(lang), labels: [] }], forbidden: [/\/rulesets$/] });
    const doctor = async (o) => (o.online ? { code: 0, lines: [], findings: [] } : runDoctor(o));
    const r = await runSetupCi({ issue: 1, dir, env: { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' }, exec: f.exec, doctor, date: DATE });
    assert.equal(r.code, 0, r.lines.join('\n'));
    // the Dispatcher data: the implementer, the reviewer A and the idea role (T10h, it shares the reviewer's Routine) are on, the rest is switched off but present
    const dispatch = JSON.parse(readFileSync(join(dir, 'deploy', 'dispatch.json'), 'utf8')).routines;
    assert.deepEqual(Object.values(dispatch).filter((x) => x.enabled !== false).map((x) => x.druh).sort(), ['implementator', 'recenzent', 'zadavatel']);
    // the role map of the config names variables for the enabled roles only
    const cfg = JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
    assert.deepEqual(Object.keys(cfg.adapterOptions['sessions-claude-routines'].routines), ['implementator-sonnet', 'recenzent-a', 'zadavatel-sonnet']); // T10h / T28b: both sharers are mapped to the variables of the implementer
    // `teamwain routines`: a package per enabled role
    const pk = runRoutines({ dir, write: false });
    assert.equal(pk.code, 0, pk.lines.join('\n'));
    assert.deepEqual(pk.packages.map((p) => p.role), ['implementator-sonnet']); // T28b: ONE Routine, the reviewer A and the idea role share it
    const one = pk.packages[0];
    assert.deepEqual(one.kinds, ['implementator', 'recenzent', 'zadavatel']);
    for (const k of one.kinds) assert.ok(one.prompt.includes(`role: ${k}`) && one.prompt.includes(`.claude/routines/${TEMPLATE_BY_KIND[k]}`), `the shared prompt points at the role prompt of ${k}`);
    assert.ok(one.prompt.split('\n').length < 40, 'a short switch, not the role prompts glued together');
    assert.ok(!one.prompt.includes('teamwain-idea v1 done'), 'the rules of a role are NOT copied into the shared prompt (single source: the role file)');
    for (const k of one.kinds) assert.ok(existsSync(join(dir, '.claude', 'routines', TEMPLATE_BY_KIND[k])), `the role prompt of ${k} exists in the repository`);
    // T28b: the secret composer of the dashboard asks for ONE id and ONE token
    const sec = secretsOf({ profile: profileOfConfig(cfg), root: dir, repo: 'acme/demo' });
    assert.deepEqual(sec.roles, [{ role: 'implementator-sonnet', idName: 'ROUTINE_IMPLEMENTATOR_SONNET_ID', tokenName: 'ROUTINE_IMPLEMENTATOR_SONNET_TOKEN' }]);
    // the checklist issue: the beginner shape
    const issue = f.st.issues.find((i) => String(i.body).includes(MARKER));
    assert.ok(issue, 'the checklist issue exists');
    const body = String(issue.body);
    assert.match(body, { cs: /## ⚪ Volitelné/, en: /## ⚪ Optional/, de: /## ⚪ Optional/ }[lang]);
    assert.equal((body.match(/^- \[[ x]\] /gm) ?? []).length, progress(await verifyItems(installItems(profileOfConfig(cfg)).filter((i) => !i.ongoing), { api: null })).total, 'one task-list line per REQUIRED item, none for ⚪');
    const mine = installItems(profileOfConfig(cfg)).filter((i) => i.who === 'user' && !i.optional && !i.ongoing);
    assert.deepEqual(mine.map((i) => i.id), ['routines', 'step-ruleset']);
    assert.ok(manualStepCount(profileOfConfig(cfg)) <= BEGINNER_MAX_MANUAL);
    // the comment on the form issue promises four things and nothing else is mandatory
    const comment = (f.st.comments ?? []).map((c) => c.body ?? c).join('\n');
    assert.match(comment, { cs: /Uděláte 4 věci/, en: /You do 4 things/, de: /Sie machen 4 Dinge/ }[lang]);
    assert.doesNotMatch(comment + body, /sk-ant-|trig_/);
  });
}
