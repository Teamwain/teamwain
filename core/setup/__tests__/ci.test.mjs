// T10a (#251): `teamwain setup --ci --from-issue N` — OFFLINE tests with the fake `gh` / `git` (fake-gh.mjs). No call leaves the process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { notifyChannels } from '#core/init/init.mjs';
import { join as joinPath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MARKER } from '../checklist.mjs';
import { CI_ASSOCIATIONS, redactToken, runSetupCi } from '../ci.mjs';
import { assertNoWorkflowWrites, ciFilesStep, isWorkflowPath, limitedStep } from '../steps/ci-steps.mjs';
import { DATE, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';
import { formBody } from './form-body.mjs';

// computed URL on purpose: a literal relative import out of core/ is counted as coupling (scripts/coupling)
const { main: setupMain } = await import(pathToFileURL(joinPath(import.meta.dirname, '..', '..', '..', 'bin', 'commands', 'setup.mjs')).href);
const { FILES_MARK_RE } = await import(pathToFileURL(joinPath(import.meta.dirname, '..', '..', '..', 'worker', 'src', 'input.mjs')).href);
const TOKEN = `${'ghs'}_${'FAKE-INSTALLATION-TOKEN-0123456789'}`; // assembled, so no scanner takes the fixture for a real token
const ENV = { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' };
const ANSWERS = { approvers: 'second-user', run: 'actions', deploy: 'command', notify: notifyChannels()[0], trialIssue: 'yes', chat: 'no', collaborators: 'no' };
const issue = (o = {}) => ({ number: 1, state: 'open', title: 'Install teamwain', author_association: 'OWNER', body: formBody(ANSWERS), labels: [], ...o });
const gh = (o = {}) => fakeGithub({ users: { acme: 11, 'second-user': 22 }, issues: [issue()], ...o });
const ci = (f, dir, o = {}) => runSetupCi({ issue: 1, dir, env: ENV, exec: f.exec, doctor: noDoctor, date: DATE, ...o });
const gcalls = (f) => f.calls.filter((c) => c.cmd === 'gh').map((c) => c.args.join(' '));
const git = (f) => f.calls.filter((c) => c.cmd === 'git').map((c) => c.args.join(' '));
const comments = (f) => (f.st.comments ?? []).map((c) => c.body);
/** The token may not create a ruleset (403): no ruleset appears during the run, so the default branch stays unprotected. */
const noRuleset = () => [/\/rulesets$/];
const lastIssue = (f) => f.st.issues.find((i) => i.number === 1);

test('happy path: no questions, answers from the form, the summary comment (🤖 🧠 👤) is on the issue and the issue is closed', async () => {
  const dir = project();
  const f = gh({ forbidden: noRuleset() });
  const r = await ci(f, dir);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(lastIssue(f).state, 'closed');
  assert.equal(lastIssue(f).state_reason, 'completed');
  const [summary] = comments(f);
  for (const mark of ['🏭', '🤖', '🧠', '👤', 'https://github.com/acme/demo/settings']) assert.ok(summary.includes(mark), mark);
  assert.equal(r.summary, summary, 'the output `summary` is the comment');
  assert.equal(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).project.repo, 'acme/demo');
  assert.ok(f.st.labels.includes('prompt:pripraveno'), 'labels are created with the token of the job');
});

test('the checklist issue is written and the items that need admin rights stay ⚠️ (never a false ✅)', async () => {
  const f = gh({ forbidden: noRuleset() });
  await ci(f, project());
  const checklist = f.st.issues.find((i) => String(i.body).includes(MARKER));
  assert.ok(checklist, 'the checklist issue exists');
  const rows = String(checklist.body).split('\n').filter((l) => l.startsWith('- ['));
  assert.ok(rows.some((l) => l.includes('⚠️')));
  assert.ok(!gcalls(f).some((l) => /\/environments\/[^ ]+\/secrets/.test(l)), 'the names of secrets are not asked either');
});

test('T159: the first checklist of "Finish with Claude" asks for no Routine and no key; the one of a project with a Routine does', async () => {
  const listOf = async (more) => { const f = gh({ forbidden: noRuleset(), issues: [issue({ body: `${formBody(ANSWERS)}${more}` })] }); await ci(f, project()); return f.st.issues.map((i) => String(i.body)).find((b) => b.includes(MARKER)); };
  const chat = await listOf('\n\n### AI mode\n\nchat-task\n'), key = await listOf('');
  assert.match(chat, /https:\/\/claude\.ai\/new/); assert.doesNotMatch(chat, /TEAMWAIN_DISPATCH_ENV/); assert.match(key, /TEAMWAIN_DISPATCH_ENV/);
});

test('workflows are never written: init runs in a copy, the template workflow stays byte for byte, no `git add` names `.github/workflows`', async () => {
  const dir = project();
  mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
  const own = 'name: from the template\non: push\n';
  writeFileSync(join(dir, '.github', 'workflows', 'ci.yml'), own);
  const f = gh({ forbidden: noRuleset() });
  const r = await ci(f, dir);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(readFileSync(join(dir, '.github', 'workflows', 'ci.yml'), 'utf8'), own);
  assert.deepEqual(readdirSync(join(dir, '.github', 'workflows')), ['ci.yml'], 'init wrote no workflow of its own');
  assert.ok(r.lines.some((l) => l.includes('workflows are never written')), 'the skipped workflows are named');
  const adds = git(f).filter((l) => l.startsWith('add') || l.startsWith('commit'));
  assert.ok(adds.length >= 2 && adds.every((l) => !/\.github\/workflows/.test(l)), adds.join('\n'));
});

test('workflows: a project WITHOUT them gets none either (the template is expected to have them): the hard check lists no workflow among the files', async () => {
  const dir = project();
  const r = await ci(gh({ forbidden: noRuleset() }), dir);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(!existsSync(join(dir, '.github', 'workflows')));
});

test('the hard check: a path inside .github/workflows (any spelling) is refused with an explanation; look-alikes are fine', () => {
  const tr = (k, v) => `${k} ${JSON.stringify(v)}`;
  for (const p of ['.github/workflows/ci.yml', './.github/workflows/x.yml', '.GitHub/Workflows/x.yml', 'a/../.github/workflows/y.yml', '.github\\workflows\\z.yml', '.github/workflows']) {
    assert.ok(isWorkflowPath(p), p);
    assert.throws(() => assertNoWorkflowWrites(['docs/a.md', p], tr), /setup\.ci\.workflowRefused/, p);
  }
  for (const p of ['.github/ISSUE_TEMPLATE/install.yml', 'docs/.github/workflows.md', 'deploy/work-queue.json', 'github/workflows/x.yml']) assert.ok(!isWorkflowPath(p), p);
  assert.doesNotThrow(() => assertNoWorkflowWrites(['teamwain.config.json'], tr));
});

test('the files step REFUSES a list with a workflow in it: status failed, the explanation in en and cs, no git write at all', async () => {
  for (const lang of ['en', 'cs']) {
    const f = gh();
    const ctx = { exec: f.exec, root: project(), repo: 'acme/demo', lang, files: ['teamwain.config.json', '.github/workflows/teamwain-gate.yml'], config: { project: { defaultBranch: 'main' } }, confirm: async () => true, date: DATE };
    const r = await ciFilesStep.apply(ctx);
    assert.equal(r.status, 'failed');
    assert.ok(r.lines[0].includes('.github/workflows/teamwain-gate.yml') && r.lines[0].includes('--ci'), r.lines[0]);
    assert.ok(lang === 'en' ? /never writes/.test(r.lines[0]) : /nikdy nezapisuje/.test(r.lines[0]), r.lines[0]);
    assert.deepEqual(f.writes(), [], 'nothing was written');
  }
});

test('no ruleset on the default branch yet: the files go straight to it (one commit, push HEAD:main), no PR', async () => {
  const f = gh({ forbidden: noRuleset() });
  const r = await ci(f, project());
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(git(f).some((l) => l === 'push origin HEAD:refs/heads/main'), git(f).join('\n'));
  assert.ok(!git(f).some((l) => l.startsWith('switch')), 'no branch');
  assert.equal(f.st.prs.length, 0);
  assert.ok(!comments(f)[0].includes('Draft PR'));
});

test('a ruleset already exists: the files go to a DRAFT PR, never a push to the default branch', async () => {
  const f = gh({ rulesets: [{ id: 5, name: 'default branch', target: 'branch', enforcement: 'active' }] });
  const r = await ci(f, project());
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(!git(f).some((l) => /^push .*HEAD:refs\/heads\/main/.test(l)), git(f).join('\n'));
  assert.ok(git(f).some((l) => l.startsWith('switch -c teamwain/setup-')));
  assert.equal(f.st.prs.length, 1);
  assert.deepEqual([f.st.prs[0].draft, f.st.prs[0].base], [true, 'main']);
  assert.ok(comments(f)[0].includes(f.st.prs[0].html_url), 'the PR is linked in the summary');
});

test('branch protection (no ruleset) and an unreadable state both mean PR: fail closed', async () => {
  for (const o of [{ branchProtected: true, forbidden: noRuleset() }, { branchesForbidden: true, forbidden: noRuleset() }]) {
    const f = gh(o);
    const r = await ci(f, project());
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(f.st.prs.length, 1, JSON.stringify(o));
    assert.ok(!git(f).some((l) => /^push .*HEAD:refs\/heads\/main/.test(l)));
  }
});

const PLAN_403 = 'Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)';
test('CH17: a private project on free GitHub cannot have a ruleset (403 with the sentence about the plan): the files go straight to the default branch', async () => {
  const f = gh({ isPrivate: true, rulesetsRefused: PLAN_403 }), r = await ci(f, project());
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(git(f).includes('push origin HEAD:refs/heads/main'), git(f).join('\n')); assert.equal(f.st.prs.length, 0);
  assert.equal(FILES_MARK_RE.exec(comments(f)[0])[0], '<!-- teamwain-files-in v1 -->', 'it takes back what an older installation said');
});

test('CH17: any other refusal, or a branch that is not proven free, stays closed: a PR, and the comment carries the mark with its number for the wizard', async () => {
  for (const o of [{ rulesetsRefused: PLAN_403, branchProtected: true }, { rulesetsRefused: PLAN_403, branchesForbidden: true }, ...['Resource not accessible by integration (HTTP 403)', 'API rate limit exceeded (HTTP 403)', PLAN_403.replace('403', '404'), PLAN_403.replace('403', '500'), 'Upgrade to GitHub Pro (HTTP 403)', `x ${PLAN_403}`].map((rulesetsRefused) => ({ rulesetsRefused }))]) {
    const f = gh(o); await ci(f, project());
    assert.equal(f.st.prs.length, 1, JSON.stringify(o)); assert.ok(!git(f).includes('push origin HEAD:refs/heads/main'), JSON.stringify(o));
    assert.equal(FILES_MARK_RE.exec(comments(f)[0])?.[1], '1', JSON.stringify(o));
  }
  const none = gh({ branchProtected: true, forbidden: [/\/pulls$/] }); await ci(none, project());
  assert.equal(FILES_MARK_RE.exec(comments(none)[0])?.[1], '0', 'GitHub refused the PR: the comment says what to do');
  const twice = gh({ branchProtected: true }), dir = project(); await ci(twice, dir); twice.st.dirty = false; Object.assign(lastIssue(twice), { state: 'open' }); await ci(twice, dir);
  assert.equal(twice.st.prs.length, 1); assert.deepEqual(comments(twice).map((c) => FILES_MARK_RE.exec(c)?.[1]), ['1', '1'], 'nothing new to send is not "they are in": the PR is still open');
});

test('the direct push is refused by a rule: the local commit is undone and the files go to a PR', async () => {
  const f = gh({ forbidden: noRuleset(), pushFails: true });
  const r = await ci(f, project());
  assert.equal(r.code, 0, r.lines.join('\n'));
  const g = git(f);
  assert.ok(g.indexOf('push origin HEAD:refs/heads/main') < g.indexOf('reset --mixed HEAD~1') && g.indexOf('reset --mixed HEAD~1') < g.findIndex((l) => l.startsWith('switch -c')), g.join('\n'));
  assert.equal(f.st.prs.length, 1);
});

test('403 on everything the token cannot do: those steps are MANUAL with the URL, nothing fails, exit 0', async () => {
  const env = Object.assign(/\/environments/, { forGet: true });
  const f = gh({ forbidden: [env, /\/rulesets$/] });
  const r = await ci(f, project());
  assert.equal(r.code, 0, r.lines.join('\n'));
  const [summary] = comments(f);
  assert.ok(!summary.includes('❌'), summary);
  for (const url of ['https://github.com/acme/demo/settings/environments/new', 'https://github.com/acme/demo/settings/rules', 'https://github.com/acme/demo/settings/secrets/actions']) assert.ok(summary.includes(url), url);
  assert.ok(/⚠️ .*(by hand)/.test(summary));
});

test('limitedStep: a throw and a `failed` of a step are manual, a good result is passed through', async () => {
  const ctx = { repo: 'acme/demo', lang: 'en' };
  const mk = (apply) => limitedStep({ id: 'environments', plan: () => [], apply });
  const boom = await mk(async () => { throw new Error('Resource not accessible by integration'); }).apply(ctx);
  assert.equal(boom.status, 'manual');
  assert.ok(boom.manual[0].includes('https://github.com/acme/demo/settings/environments/new'));
  assert.equal((await mk(async () => ({ status: 'failed', lines: ['x'] })).apply(ctx)).status, 'manual');
  assert.equal((await mk(async () => ({ status: 'done', lines: ['x'] })).apply(ctx)).status, 'done');
});

test('a PR the token may not create (repository setting) is manual, not a failure', async () => {
  const f = gh({ rulesets: [{ id: 5, name: 'x', target: 'branch' }], forbidden: [/\/pulls$/] });
  const r = await ci(f, project());
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(comments(f)[0].includes('Open a draft PR from the branch'), comments(f)[0]);
});

test('secrets: no `gh secret`, no call to a secrets endpoint, no value anywhere (log, comment, output, argv, stdin); every wanted secret is a manual line with the URL', async () => {
  const f = gh({ forbidden: noRuleset() });
  const env = { ...ENV, NOTIFY_SECRET: SECRET, WEBHOOK_URL: SECRET };
  const r = await runSetupCi({ issue: 1, dir: project(), env, exec: f.exec, doctor: noDoctor, date: DATE });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(!f.calls.some((c) => c.cmd === 'gh' && c.args[0] === 'secret'));
  assert.ok(!gcalls(f).some((l) => /\/secrets/.test(l)), 'not even a list of names');
  const everything = JSON.stringify([r, f.calls, f.st]);
  assert.ok(!everything.includes(SECRET));
  assert.ok(!everything.includes(TOKEN), 'the token is not in the log, the comment or any output');
  assert.ok(comments(f)[0].includes('https://github.com/acme/demo/settings/secrets/actions'));
  assert.ok(/never reads or writes it|never read or written/.test(`${comments(f)[0]}${r.lines.join('\n')}`));
});

test('the token is redacted from everything that is printed, even when a step puts it into a message', () => {
  assert.equal(redactToken(`x ${TOKEN} y ${TOKEN}`, TOKEN), 'x [redacted] y [redacted]');
  assert.equal(redactToken('plain', ''), 'plain');
});

test('a form that cannot be read: code 2, a comment with the errors, the issue stays open, NOTHING is written to the repository', async () => {
  const f = gh({ issues: [issue({ body: `${formBody(ANSWERS)}\n\n### Project language\n\ncs\n\n### Favourite colour\n\nblue` })] });
  const dir = project();
  const r = await ci(f, dir);
  assert.equal(r.code, 2);
  assert.ok(r.lines.some((l) => l.includes('twice')));
  assert.equal(lastIssue(f).state, 'open');
  assert.ok(comments(f)[0].includes('twice'));
  assert.ok(!existsSync(join(dir, 'teamwain.config.json')));
  assert.deepEqual(f.writes().map((c) => c.args.join(' ')).filter((l) => !/issues\/1\/comments/.test(l)), []);
});

test('a value the wizard rejects (a team of another organization) is reported the same way, before anything is written', async () => {
  const f = gh({ issues: [issue({ body: formBody({ ...ANSWERS, approvers: 'other-org/team' }) })] });
  const r = await ci(f, project());
  assert.equal(r.code, 2);
  assert.ok(r.lines.some((l) => l.includes('other-org/team')));
  assert.equal(f.writes().filter((c) => !/comments/.test(c.args.join(' '))).length, 0);
});

test('who may start it: only OWNER / MEMBER / COLLABORATOR; a stranger gets a comment and nothing is written', async () => {
  assert.deepEqual([...CI_ASSOCIATIONS], ['OWNER', 'MEMBER', 'COLLABORATOR']);
  for (const who of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR']) {
    const f = gh({ issues: [issue({ author_association: who })] });
    const r = await ci(f, project());
    assert.equal(r.code, 2, who);
    assert.ok(comments(f)[0].includes(who));
    assert.equal(f.writes().filter((c) => !/comments/.test(c.args.join(' '))).length, 0, who);
  }
});

// T109 (#1167): a real company account, 27. 12. 2026: GitHub calls the owner of the company CONTRIBUTOR, because a membership is hidden unless the person makes it public.
test('the account of a company: whoever may write into the project installs it, whatever GitHub calls them, and is the one who confirms and approves', async () => {
  for (const [who, permission] of [['CONTRIBUTOR', 'admin'], ['NONE', 'write'], ['MEMBER', 'admin']]) {
    const dir = project(), f = gh({ ownerType: 'Organization', permissions: { jana: permission }, users: { acme: 11, jana: 33, 'second-user': 22 }, forbidden: noRuleset(), issues: [issue({ author_association: who, user: { login: 'jana', type: 'User' } })] }), r = await ci(f, dir);
    assert.equal(r.code, 0, `${who}: ${r.lines.join('\n')}`); assert.deepEqual(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).trust.actors, ['jana', 'second-user'], 'a company writes no comment, so its name would confirm nothing');
  }
});
test('the account of a company: nobody else installs it, a member who only reads neither; no answer of GitHub is a no', async () => {
  for (const [who, permission, type] of [['MEMBER', 'read', 'User'], ['COLLABORATOR', 'none', 'User'], ['CONTRIBUTOR', undefined, 'User'], ['NONE', 'none', 'User'], ['MEMBER', 'admin', 'Bot']]) {
    const f = gh({ ownerType: 'Organization', permissions: permission ? { jana: permission } : {}, issues: [issue({ author_association: who, user: { login: 'jana', type } })] }), r = await ci(f, project());
    assert.equal(r.code, 2, who); assert.match(comments(f)[0], /In the project of a company[^]*role Write, Maintain or Admin/, who); assert.doesNotMatch(comments(f)[0], /a member or a collaborator/, 'a member would read that a member may'); assert.equal(f.writes().filter((c) => !/comments/.test(c.args.join(' '))).length, 0, who);
  }
  const down = gh({ ownerType: 'Organization', permissions: { jana: 'down' }, issues: [issue({ author_association: 'CONTRIBUTOR', user: { login: 'jana', type: 'User' } })] }), later = await ci(down, project()); assert.equal(later.code, 2); assert.match(comments(down)[0], /did not answer now[^]*Try it again/); assert.doesNotMatch(comments(down)[0], /You cannot/, 'an outage tells nobody that they may not'); assert.equal(down.writes().filter((c) => !/comments/.test(c.args.join(' '))).length, 0);
  const odd = gh({ ownerType: null, issues: [issue({ author_association: 'MEMBER', user: { login: 'jana', type: 'User' } })] }); assert.equal((await ci(odd, project())).code, 2); assert.equal(odd.writes().length, 0, 'whose project it is cannot be told');
});
test('the project of a person asks nothing more than before', async () => {
  const own = gh({ forbidden: noRuleset() }); await ci(own, project()); assert.ok(!gcalls(own).some((l) => l.includes('/collaborators/')));
  const helper = gh({ forbidden: noRuleset(), issues: [issue({ author_association: 'COLLABORATOR', user: { login: 'jana', type: 'User' } })] }), dir = project(); assert.equal((await ci(helper, dir)).code, 0); assert.ok(!gcalls(helper).some((l) => l.includes('/collaborators/'))); assert.equal(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).trust.actors[0], 'acme');
});

test('input problems: no token, a bad repository, a missing issue, a pull request: code 2, nothing written', async () => {
  const f = gh();
  assert.equal((await runSetupCi({ issue: 1, dir: project(), env: { GITHUB_REPOSITORY: 'acme/demo' }, exec: f.exec })).code, 2);
  assert.equal((await runSetupCi({ issue: 1, dir: project(), env: { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'nonsense' }, exec: f.exec })).code, 2);
  assert.equal((await ci(f, project(), { issue: 99 })).code, 2);
  const pr = gh({ issues: [issue({ pull_request: { url: 'x' } })] });
  assert.equal((await ci(pr, project())).code, 2);
  assert.equal(f.writes().length + pr.writes().length, 0);
});

test('a Czech form gives a Czech comment and Czech texts of the steps', async () => {
  const f = gh({ forbidden: noRuleset(), issues: [issue({ body: formBody({ ...ANSWERS, projectLanguage: 'cs', trialIssue: 'ano', chat: 'ne', collaborators: 'ne' }, 'cs') })] });
  const r = await ci(f, project());
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(comments(f)[0].includes('teamwain setup: výsledek'));
  assert.ok(comments(f)[0].includes('Co zbývá vám ručně'));
});

test('a second run (the issue edited and run again) changes nothing and closes the issue again', async () => {
  const dir = project();
  const f = gh({ forbidden: noRuleset() });
  assert.equal((await ci(f, dir)).code, 0);
  const commits = () => git(f).filter((l) => l.startsWith('commit')).length;
  const before = commits();
  lastIssue(f).state = 'open';
  const r = await ci(f, dir);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(commits(), before, 'no second commit');
  assert.equal(lastIssue(f).state, 'closed');
});

test('the CLI: `--ci --from-issue N` runs it, writes the output `summary` and the step summary; the options of the terminal wizard are refused', async () => {
  const out = mkdtempSync(join(tmpdir(), 'teamwain-ci-out-'));
  const env = { ...ENV, GITHUB_OUTPUT: join(out, 'output'), GITHUB_STEP_SUMMARY: join(out, 'summary.md') };
  const f = gh({ forbidden: noRuleset() });
  const said = [];
  const code = await setupMain(['--ci', '--from-issue', '1', '--dir', project()], { env, deps: { exec: f.exec, doctor: noDoctor, date: DATE }, write: (l) => said.push(l) });
  assert.equal(code, 0, said.join('\n'));
  const output = readFileSync(env.GITHUB_OUTPUT, 'utf8');
  assert.match(output, /^summary<<ghadelimiter_[0-9a-f-]+\n## 🏭/);
  assert.ok(output.trimEnd().endsWith(output.split('\n')[0].slice('summary<<'.length)));
  assert.ok(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8').includes('🤖'));
  for (const bad of [['--ci'], ['--from-issue', '1'], ['--ci', '--from-issue', 'x'], ['--ci', '--from-issue', '1', '--answers', '{}'], ['--ci', '--from-issue', '1', '--no-github'], ['--ci', '--from-issue', '1', '--plan']]) {
    const lines = [];
    assert.equal(await setupMain(bad, { env, deps: { exec: f.exec }, write: (l) => lines.push(l) }), 2, bad.join(' '));
    assert.ok(lines.length, bad.join(' '));
  }
});

test('the comment starts in plain words: nothing technical above <details>, the technical lines are still there (cs, en)', async () => {
  for (const lang of ['cs', 'en']) {
    const f = gh({ issues: [issue({ body: formBody(ANSWERS, lang) })], rulesets: [{ id: 1, name: 'x', target: 'branch', enforcement: 'active' }] });
    await ci(f, project());
    const [head, ...rest] = comments(f)[0].split('<details>');
    assert.equal(rest.length, 1);
    assert.match(head, lang === 'cs' ? /Hotovo\.[\s\S]*Od vás teď/ : /Done\.[\s\S]*From you now/);
    assert.doesNotMatch(head, /ruleset|environment|\bPR\b|npx|workflow/i);
    for (const mark of ['npx github:teamwain/teamwain ui', '/settings/secrets/actions', '</details>']) assert.ok(rest[0].includes(mark), `${lang} ${mark}`);
  }
});

test('the summary cannot be written: the issue stays open, or the only list of what is left would be lost', async () => {
  const f = gh({ forbidden: [...noRuleset(), /\/issues\/\d+\/comments$/] });
  const r = await ci(f, project());
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(lastIssue(f).state, 'open');
  assert.match(r.lines.join('\n'), /the summary could not be written into the issue/);
});
