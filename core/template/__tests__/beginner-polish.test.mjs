// T10j (#284): the polish of the beginner path, OFFLINE (the pattern of bootstrap-sim.test.mjs): the comment under the form = the checklist (the same mandatory steps, at most 3),
// ⚪ for environments / ruleset / the read token, the Routines package as a file in the repository, GitHub Pages switched on by the installation, `deploy: pages` in the template.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { runSync } from '#core/init/sync.mjs';
import { runSetupCi } from '#core/setup/ci.mjs';
import { BEGINNER_MAX_MANUAL, LOCK_FILE_URL, MARKER, installItems, manualStepCount, profileOfConfig } from '#core/setup/checklist.mjs';
import { SETUP_FILE, routinesPackageUrl } from '#core/setup/routines-run.mjs';
import { wantedSecrets } from '#core/setup/steps/secret-names.mjs';
import { ACTIONS_SECRETS } from '#core/dispatch/actions-config.mjs';
import { EMPTY_RESPONSE, formLabel } from '#core/setup/issue-form.mjs';
import { DATE, fakeGithub } from '#core/setup/__tests__/fake-gh.mjs';
import { loadProject } from '#core/init/project.mjs';
import { buildTemplate } from '../build.mjs';
import { BEGINNER, TEMPLATE_FORM_KEYS } from '../profile.mjs';

const TOKEN = `${'ghs'}_${'FAKE-INSTALLATION-TOKEN-0123456789'}`; // assembled, so no scanner takes the fixture for a real token
const YES = { en: 'yes', cs: 'ano', de: 'ja' };
const walk = (d, base = d) => readdirSync(d).sort().flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f), base) : [join(d, f).slice(base.length + 1)]));
const formBody = (lang) => TEMPLATE_FORM_KEYS.map((k) => `### ${formLabel(k, lang)}\n\n${{ projectLanguage: lang, approvers: EMPTY_RESPONSE, trialIssue: YES[lang], design: 'none', designDetail: EMPTY_RESPONSE, advisor: EMPTY_RESPONSE }[k]}`).join('\n\n');

async function bootstrap(lang, github = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-t10j-')));
  const b = buildTemplate({ out: dir, lang });
  assert.equal(b.code, 0, b.lines.join('\n'));
  const f = fakeGithub({ users: { acme: 11 }, issues: [{ number: 1, state: 'open', title: 'start', author_association: 'OWNER', body: formBody(lang), labels: [] }], forbidden: [/\/rulesets$/], ...github });
  const doctor = async (o) => (o.online ? { code: 0, lines: [], findings: [] } : runDoctor(o));
  const r = await runSetupCi({ issue: 1, dir, env: { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' }, exec: f.exec, doctor, date: DATE });
  const comment = (f.st.comments ?? []).map((c) => c.body ?? c).join('\n');
  const checklist = String(f.st.issues.find((i) => String(i.body).includes(MARKER))?.body ?? '');
  return { dir, r, f, comment, checklist };
}
// One default installation per language for the whole file (it is the expensive part). The tests only READ it; a test that writes into the directory takes copyOf().
const shared = new Map();
const installed = (lang) => shared.get(lang) ?? shared.set(lang, bootstrap(lang)).get(lang);
const copyOf = (dir) => {
  const copy = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-t10j-c-')));
  cpSync(dir, copy, { recursive: true });
  return copy;
};
/** The numbered manual list of the comment (before the optional ⚪ part) and the ⚪ list. */
const parts = (comment, lang) => {
  const [head, optional = ''] = comment.split(t('setup.ci.optionalHeader', {}, lang));
  return { numbered: head.split('\n').filter((l) => /^\d+\. /.test(l)), optional: optional.split('\n').filter((l) => l.startsWith('- ⚪')) };
};

test('wantedSecrets: the beginner profile asks for REPOSITORY secrets, the read token is optional; the classic result is unchanged', async () => {
  const { dir } = await installed('en');
  const p = loadProject(dir);
  const classic = wantedSecrets(p.config, p.releaseTrain);
  assert.ok(classic.length > 0 && classic.every((w) => w.scope === 'env' && w.optional === false), 'the classic profile: environment secrets, nothing optional');
  const beginner = wantedSecrets(p.config, p.releaseTrain, 'en', { beginner: true });
  assert.deepEqual(beginner.map((w) => [w.name, w.scope, w.optional]), [[ACTIONS_SECRETS.env, 'repo', false], [ACTIONS_SECRETS.githubToken, 'repo', true]]);
});

for (const lang of LANGUAGES) {
  test(`(${lang}) the comment under the form shows the same mandatory steps as the checklist (at most 4), the rest is ⚪`, async () => {
    const { dir, r, comment, checklist } = await installed(lang);
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { numbered, optional } = parts(comment, lang);
    const cfg = JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
    const required = installItems(profileOfConfig(cfg)).filter((i) => i.who === 'user' && !i.optional && !i.ongoing);
    assert.deepEqual(required.map((i) => i.id), ['routines', 'step-ruleset']);
    // T88d: the lock is three clicks of the person, so it stands in the plain part of the comment, not under "For IT"
    const lock = comment.split('<details>')[0].split('\n').filter((l) => l.includes(LOCK_FILE_URL));
    assert.equal(lock.length, 1, comment);
    assert.ok(lock[0].includes('https://github.com/acme/demo/settings/rules'), lock[0]);
    assert.equal(numbered.length + lock.length, required.length, `the comment lists exactly the mandatory items of the checklist:\n${comment}`);
    assert.ok(numbered.length + 2 <= BEGINNER_MAX_MANUAL + 1 && manualStepCount(profileOfConfig(cfg)) <= BEGINNER_MAX_MANUAL, 'the template, the form, the token and the lock: at most four');
    assert.ok(numbered[0].includes(ACTIONS_SECRETS.env) && numbered[0].includes('settings/secrets/actions'), numbered[0]);
    // the optional part: the read token (⚪) and the environments notes are NOT numbered steps
    assert.ok(optional.some((l) => l.includes(ACTIONS_SECRETS.githubToken)), optional.join('\n'));
    assert.ok(!optional.some((l) => /settings\/rules/.test(l)), 'the lock of a public project is not optional (T88d)');
    assert.ok(!numbered.some((l) => l.includes(ACTIONS_SECRETS.githubToken) || /settings\/rules|settings\/environments/.test(l)), numbered.join('\n'));
    // the checklist: the same mandatory item as a task, the token / environments in the ⚪ group (plain bullets)
    assert.equal((checklist.match(/^- \[[ x]\] /gm) ?? []).filter((l) => !l.includes('Pages')).length >= 1, true);
    for (const id of ['step-environments', 'github-token']) assert.ok(checklist.split('\n').some((l) => /^- (⚪|✅)/.test(l) && l.includes(t(`overview.item.${id}.what`, {}, lang))), `${id} is a ⚪ bullet`);
    assert.doesNotMatch(comment + checklist, /sk-ant-[A-Za-z0-9]|trig_[A-Za-z0-9]{6,}/);
  });

  test(`(${lang}) \`.teamwain/routines-setup.md\` is written (no secret) and both the comment and the checklist link to it`, async () => {
    const { dir, comment, checklist, f } = await installed(lang);
    assert.ok(existsSync(join(dir, SETUP_FILE)), `${SETUP_FILE} exists`);
    const text = readFileSync(join(dir, SETUP_FILE), 'utf8');
    assert.match(text, /implementator-sonnet/);
    assert.doesNotMatch(text, /sk-ant-[A-Za-z0-9]|trig_[A-Za-z0-9]{6,}|ghs_[A-Za-z0-9]/); // the placeholders `trig_…` / `sk-ant-…` of the instructions are fine, a real-looking value is not
    const url = routinesPackageUrl('acme/demo');
    assert.equal(url, `https://github.com/acme/demo/blob/HEAD/${SETUP_FILE}`);
    assert.ok(comment.includes(url), 'the comment links to the package');
    assert.ok(checklist.includes(url), 'the checklist item `routines` links to the package');
    const adds = f.calls.filter((c) => c.cmd === 'git' && c.args[0] === 'add').map((c) => c.args.join(' '));
    assert.ok(adds.some((l) => l.includes(SETUP_FILE)), 'the file is committed with the rest');
  });

  test(`(${lang}) Pages are switched on by the installation (step "pages"), also in --ci; the comment then has no manual line for it`, async () => {
    const { r, f, comment } = await installed(lang);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(f.st.pages?.build_type, 'workflow', 'POST /pages with the source "GitHub Actions"');
    assert.ok(f.calls.some((c) => c.cmd === 'gh' && c.args.includes('POST') && /\/pages$/.test(c.args[3] ?? '')));
    assert.ok(!/settings\/pages/.test(parts(comment, lang).numbered.join('\n')), 'nothing to do by hand');
  });

  test(`(${lang}) Pages refused with 403: one line for the person with the settings URL, not under "For IT" (T85h), the run goes on (exit 0)`, async () => {
    const { r, comment } = await bootstrap(lang, { forbidden: [/\/rulesets$/, /\/pages$/] });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const [plain] = comment.split('<details>');
    assert.equal(plain.split('\n').filter((l) => l.startsWith('- ') && l.includes('https://github.com/acme/demo/settings/pages')).length, 1, plain);
    assert.ok(!parts(comment, lang).numbered.some((l) => l.includes('settings/pages')), comment);
  });
}

test('Pages already on / with another source: nothing is written (an existing choice is never switched)', async () => {
  const on = await bootstrap('en', { pages: { build_type: 'workflow', html_url: 'https://acme.github.io/demo/' } });
  assert.ok(!on.f.calls.some((c) => c.cmd === 'gh' && c.args.includes('POST') && /\/pages$/.test(c.args[3] ?? '')));
  const other = await bootstrap('en', { pages: { build_type: 'legacy', html_url: 'https://acme.github.io/demo/' } });
  assert.ok(!other.f.calls.some((c) => c.cmd === 'gh' && c.args.includes('POST') && /\/pages$/.test(c.args[3] ?? '')));
  assert.equal(other.f.st.pages.build_type, 'legacy');
});

/** T50g: the template tick has NO schedule; a project on the `routines-api` path gets the cron from its first `teamwain sync` (a clean update, not a conflict). Until then `sync --check` shows exactly that and nothing else. */
const tickCronComesWithSync = (dir) => {
  const check = runSync({ dir, check: true });
  const text = check.lines.join('\n');
  assert.equal(check.code, 1, text);
  assert.doesNotMatch(text, /^(conflict|konflikt):/im, text);
  assert.deepEqual([...new Set([...text.matchAll(/\.github\/workflows\/[\w.-]+/g)].map((m) => m[0]))], ['.github/workflows/dispatch-tick.yml'], text);
  const applied = runSync({ dir });
  assert.equal(applied.code, 0, applied.lines.join('\n'));
  assert.match(readFileSync(join(dir, '.github', 'workflows', 'dispatch-tick.yml'), 'utf8'), /schedule:\n\s+- cron: '\*\/15 \* \* \* \*'/);
  const after = runSync({ dir, check: true });
  assert.equal(after.code, 0, after.lines.join('\n'));
};

for (const lang of LANGUAGES) {
  test(`(${lang}) the beginner template carries deploy-pages.yml; after the bootstrap \`sync --check\` shows no drift and the config says deploy: pages`, async () => {
    assert.equal(BEGINNER.deploy, 'pages');
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-t10j-t-')));
    assert.equal(buildTemplate({ out: dir, lang }).code, 0);
    assert.ok(walk(join(dir, '.github', 'workflows')).includes('deploy-pages.yml'), 'the template has the Pages workflow');
    const { dir: boot, r } = await installed(lang);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(JSON.parse(readFileSync(join(boot, 'teamwain.config.json'), 'utf8')).adapters.deploy, 'pages');
    tickCronComesWithSync(copyOf(boot));
  });
}
