// T7d (#192): the texts of `teamwain setup` per language. Under `cs` (and without a language) the output is the one of before (the existing tests pin it); here: `en` per area,
// the data of the accounts per language, the language chain of the wizard run, and "no Czech in an English run".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing, t } from '#core/i18n/index.mjs';
import { ACCOUNTS, KIND, KIND_IDS, accountsFor, accountsLines, kindLabel } from '../accounts.mjs';
import { NOTIFY, QUESTIONS, normalizeAnswers, questionText } from '../answers.mjs';
import { TEAM_DOC, manualLines, planLines, projectGuide } from '../guide.mjs';
import { overviewLines } from '../overview.mjs';
import { collectAnswers } from '../prompt.mjs';
import { NO_AI, answersFor } from '../start-mode.mjs';
import { loadProject } from '#core/init/project.mjs';
import { runSetup } from '../run.mjs';
import { privateActionsWarning } from '../steps/preflight.mjs';
import { TRIAL_TITLE, trialBody, trialTitle } from '../steps/issue.mjs';
import { wantedSecrets } from '../steps/secret-names.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';

const CHANNEL = NOTIFY.find((n) => !['none', 'webhook'].includes(n)); // a channel adapter by name from the data (no provider name in core/)
const CZECH = /[ěščřžýáíéúůťďňĚŠČŘŽÝÁÍÉÚŮŤĎŇ]/;
const answers = (extra = {}) => normalizeAnswers({ repo: 'acme/demo', run: 'actions', ...extra }).answers;
const placeholders = (s) => [...String(s).matchAll(/\{([A-Za-z_]\w*)\}/g)].map((m) => m[1]).sort().join(',');
const gh = (fake, extra = {}) => ({ exec: fake.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE, ...extra });
const run = (dir, fake, raw, github) => runSetup({ raw: { ...ANSWERS, ...raw }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: gh(fake, github) });

test('the catalog is complete: every key of the area exists in both languages (the global gate checks the placeholders)', () => {
  resetMissing();
  const [en, cs] = LANGUAGES.map((l) => JSON.parse(readFileSync(new URL(`../../../locales/${l}/setup.json`, import.meta.url), 'utf8')));
  assert.deepEqual(Object.keys(en).sort(), Object.keys(cs).sort());
  assert.ok(Object.keys(en).length > 100);
  for (const k of Object.keys(en)) assert.equal(placeholders(en[k]), placeholders(cs[k]), k);
  for (const k of ['question.repo', 'run.summary', 'issue.body.start']) assert.notEqual(t(`setup.${k}`, {}, 'en'), t(`setup.${k}`, {}, 'cs'), k);
  assert.deepEqual(missingKeys(), []);
});

test('questions: every one has a text in both languages, none asks for a secret; the first one is bilingual', () => {
  for (const q of QUESTIONS) for (const l of LANGUAGES) {
    const text = questionText(q, l);
    assert.ok(text && !text.startsWith('setup.'), `${q.key} ${l}: ${text}`);
    assert.ok(!/token|secret|password|heslo|api[-_ ]?key|klíč/i.test(text), `${q.key} ${l}`);
  }
  for (const l of LANGUAGES) assert.match(questionText(QUESTIONS[0], l), /Project language.*Jazyk projektu/s);
  assert.equal(questionText(QUESTIONS[1], 'en'), 'Repository (owner/name)');
  assert.equal(questionText(QUESTIONS[1], 'cs'), 'Repozitář (owner/name)');
  assert.equal(QUESTIONS[1].text, questionText(QUESTIONS[1], 'en'), '`text` is the default language');
});

test('interactive: the first question in both languages, the rest in the chosen language (en and cs)', async () => {
  for (const [pick, want] of [['en', /Repository \(owner\/name\)/], ['cs', /Repozitář \(owner\/name\)/]]) {
    const asked = []; const said = [];
    const replies = [pick, 'bad', 'acme/demo'];
    const io = { ask: async (q) => { asked.push(q); return replies.shift() ?? ''; } };
    await collectAnswers(io, { say: (s) => said.push(s) });
    assert.match(asked[0], /Project language.*Jazyk projektu/s);
    assert.match(asked[1], want);
    assert.match(said[0], pick === 'en' ? /owner\/name/ : /Repozitář zadejte jako owner\/name/);
    assert.match(asked[3] ?? asked[2], pick === 'en' ? /\(default: acme\)/ : /\(výchozí: acme\)/);
  }
});

test('accounts data: every entry has the same texts in en and cs (same fields, same store keys, same `{placeholders}`)', () => {
  for (const e of ACCOUNTS) {
    assert.deepEqual(Object.keys(e.text).sort(), [...LANGUAGES].sort(), e.id);
    assert.deepEqual(Object.keys(e.text.en).sort(), Object.keys(e.text.cs).sort(), e.id);
    for (const f of Object.keys(e.text.cs)) {
      assert.equal(typeof e.text.en[f], typeof e.text.cs[f], `${e.id}.${f}`);
      if (typeof e.text.cs[f] === 'object') assert.deepEqual(Object.keys(e.text.en[f]).sort(), Object.keys(e.text.cs[f]).sort(), `${e.id}.${f}`);
    }
    assert.notEqual(e.text.en.what, e.text.cs.what, `${e.id}: the description is translated`);
  }
});

test('accounts overview: en text, no Czech; cs (and no language) = the legacy text', () => {
  const a = answers({ sessions: 'claude-routines', deploy: 'firebase', notify: CHANNEL, build: 'codemagic' });
  const en = accountsLines(a, 'en');
  assert.ok(en.some((l) => l.startsWith('What you will need')) && en.some((l) => l.includes('[required]')) && en.some((l) => l.includes('[optional]')) && en.at(-1).startsWith('Total estimate:'));
  assert.ok(en.some((l) => l.includes('kind: login (preferred)')) && en.some((l) => l.includes('stored in:')));
  assert.equal(en.filter((l) => CZECH.test(l)).length, 0, en.filter((l) => CZECH.test(l)).join('\n'));
  const cs = accountsLines(a, 'cs');
  assert.deepEqual(accountsLines(a), cs);
  assert.ok(cs[0] === 'Co budete potřebovat (účty a přihlášení):' && cs.at(-1).startsWith('Odhad celkem:') && cs.some((l) => l.includes('[nutné]')));
  assert.equal(accountsFor(a, 'en').length, accountsFor(a, 'cs').length);
  assert.ok(accountsFor(answers({ run: 'manual' }), 'en').find((e) => e.id === 'server').what.startsWith('Optional: without a server'));
  for (const k of KIND_IDS) { assert.equal(KIND[k], kindLabel(k, 'cs')); assert.notEqual(kindLabel(k, 'en'), '', k); }
});

test('plan: en and cs for the file-only and the GitHub variant', () => {
  const a = answers({ sessions: 'codex' });
  for (const github of [false, true]) {
    const en = planLines(a, { github, lang: 'en' }).join('\n');
    const cs = planLines(a, { github, lang: 'cs' }).join('\n');
    assert.ok(en.includes('Plan (acme/demo):') && en.includes('writing files: teamwain init --repo acme/demo') && en.includes('teamwain doctor (offline)'), en);
    assert.ok(cs.includes('Plán (acme/demo):') && cs.includes('zápis souborů: teamwain init --repo acme/demo'), cs);
    assert.equal(planLines(a, { github }).join('\n'), cs, 'no language = cs');
    assert.equal(CZECH.test(en), false, en);
    assert.equal(github ? /summary "done/.test(en) && /confirmation before every write/.test(en) : /Nothing is written to GitHub/.test(en), true, en);
  }
  assert.ok(planLines(a, { github: true, lang: 'en' }).some((l) => l.includes('Note: in a PRIVATE repository')));
});

test('"still to do by hand" and the guide written into the project: en and cs', () => {
  for (const run of ['server', 'actions', 'manual']) for (const extra of [{ sessions: 'codex' }, { sessions: 'github-copilot', notify: 'webhook' }, { deploy: 'firebase' }, { notify: CHANNEL }]) {
    const a = answers({ run, ...extra });
    const en = manualLines(a, 'en');
    assert.equal(en.length, manualLines(a, 'cs').length);
    assert.ok(en[0].startsWith('Log in to GitHub'));
    assert.equal(en.filter((l) => CZECH.test(l)).length, 0, en.filter((l) => CZECH.test(l)).join('\n'));
  }
  const a = answers({ sessions: 'codex', notify: 'webhook', format: 'slack', deploy: 'firebase' });
  const en = projectGuide(a, 'en');
  assert.ok(en.startsWith('# Factory installation') && en.includes('## Accounts and logins') && en.includes('| Account / login |') && en.includes('**(required)**') && en.includes('## Still to do by hand') && en.includes('### Commands:'), en);
  assert.equal(CZECH.test(en), false, en.split('\n').filter((l) => CZECH.test(l)).join('\n'));
  const cs = projectGuide(a, 'cs');
  assert.ok(cs.startsWith('# Instalace Teamwain') && cs.includes('## Co zbývá ručně') && cs.includes('**(nutné)**'));
  assert.equal(projectGuide(a), cs);
});

test('T8j: the team link in the guide - the project own docs/tym.md = relative link, otherwise the teamwain documentation; en and cs say the same', () => {
  const a = answers();
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-teamdoc-')));
  const withDoc = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-teamdoc-')));
  mkdirSync(join(withDoc, 'docs'));
  writeFileSync(join(withDoc, TEAM_DOC), '# Team\n');
  for (const lang of ['cs', 'en']) {
    const heading = t('setup.guide.team.heading', {}, lang);
    for (const opts of [undefined, { root }]) { // no root, or a root without the file: the link goes to the teamwain documentation
      const g = projectGuide(a, lang, opts);
      assert.ok(g.includes(`${heading}\n\n`) && g.includes(`\`${TEAM_DOC}\` `) && !g.includes(`](${TEAM_DOC})`), `${lang}: ${g.slice(-600)}`);
    }
    const local = projectGuide(a, lang, { root: withDoc });
    assert.ok(local.includes(`](${TEAM_DOC})`) && !local.includes(`\`${TEAM_DOC}\` `), lang);
    assert.ok(local.indexOf(heading) > local.indexOf(t('setup.guide.manual', {}, lang)), 'the team section follows the by-hand list');
  }
  assert.equal(CZECH.test(projectGuide(a, 'en', { root: withDoc })), false);
  assert.equal(CZECH.test(projectGuide(a, 'en')), false);
  assert.equal(placeholders(t('setup.guide.team.local', {}, 'en')), placeholders(t('setup.guide.team.local', {}, 'cs')));
  assert.equal(placeholders(t('setup.guide.team.remote', {}, 'en')), placeholders(t('setup.guide.team.remote', {}, 'cs')));
});

test('private repository warning (minutes): en and cs, same numbers', () => {
  const en = privateActionsWarning(undefined, 'en').join('\n');
  const cs = privateActionsWarning().join('\n');
  assert.ok(en.startsWith('NOTE: a private repository') && en.includes('2880') && en.includes('5760') && en.includes('your own server'), en);
  assert.ok(cs.startsWith('POZOR: soukromý repozitář') && cs.includes('vlastní server'));
  assert.equal(CZECH.test(en), false);
  assert.ok(privateActionsWarning('0 * * * *', 'en')[0].includes('docs/servery.md'));
});

test('the trial issue: title and body per language; an issue of an earlier run in the other language is found', () => {
  const q = { meta: { version: 'v1', required: ['label', 'model', 'priority', 'risk', 'touches', 'budget'], values: { model: ['sonnet'], priority: ['1'], risk: ['A'] }, budget: { max: 20 } }, labels: { state: { navrh: 'prompt:navrh', pripraveno: 'prompt:pripraveno' } } };
  const en = trialBody(q, 'en');
  assert.ok(en.includes('# Trial task: a line in the README') && en.includes('**How to start it:**') && en.includes('`prompt:navrh`') && en.includes('<!-- prompt-meta v1'), en);
  assert.equal(CZECH.test(en), false);
  assert.equal(trialBody(q), trialBody(q, 'cs'));
  assert.ok(trialBody(q).includes('**Jak to spustit:**'));
  assert.equal(TRIAL_TITLE, trialTitle('cs'));
  assert.notEqual(trialTitle('en'), trialTitle('cs'));
});

test('secret names: the reason in en / cs; the names themselves do not change', async () => {
  const dir = project();
  assert.equal((await runSetup({ raw: ANSWERS, dir, skipRepoCheck: true, doctor: noDoctor, env: {} })).code, 0);
  const { config: cfg, releaseTrain: rt } = loadProject(dir);
  const en = wantedSecrets(cfg, rt, 'en'); const cs = wantedSecrets(cfg, rt);
  assert.deepEqual(en.map((s) => `${s.env}/${s.name}`), cs.map((s) => `${s.env}/${s.name}`));
  assert.ok(en.length > 0 && en.every((s, i) => s.why !== cs[i].why && !CZECH.test(s.why)), JSON.stringify(en));
});

test('auth endpoint: AGENT_API_KEY is offered as an OPTIONAL secret (a local server needs no key); api-key stays required', async () => {
  const c = (auth) => ({ adapters: { sessions: 'agent-cli' }, adapterOptions: { 'sessions-agent-cli': { auth, agentEnvironment: 'agent-session' } } });
  const dir = project();
  assert.equal((await runSetup({ raw: ANSWERS, dir, skipRepoCheck: true, doctor: noDoctor, env: {} })).code, 0);
  const rt = loadProject(dir).releaseTrain;
  const ep = wantedSecrets(c('endpoint'), rt, 'en').find((s) => s.name === 'AGENT_API_KEY');
  assert.ok(ep && ep.optional === true && /optional/.test(ep.why), JSON.stringify(ep));
  assert.equal(wantedSecrets(c('api-key'), rt, 'en').find((s) => s.name === 'AGENT_API_KEY').optional, false);
  assert.equal(wantedSecrets(c('home'), rt, 'en').find((s) => s.name === 'AGENT_API_KEY'), undefined);
});

test('a whole GitHub run in en: confirmations, manual items, the summary and the files are English; names and codes are unchanged', async () => {
  const dir = project();
  const fake = fakeGithub();
  const asked = [];
  const r = await run(dir, fake, { projectLanguage: 'en', trialIssue: 'ano' }, { yes: false, canConfirm: true, readSecret: async () => null, confirm: async (q) => { asked.push(q); return !/trial issue/.test(q); } });
  const text = r.lines.join('\n');
  assert.ok(r.code === 0 || r.code === 3, text);
  assert.ok(text.includes('Still to do by hand:') && text.includes('Links:') && /Done: .*labels/.test(text), text);
  assert.ok(asked.some((q) => /^Create \d+ labels in acme\/demo: /.test(q)) && asked.some((q) => /^Create the environment /.test(q)) && asked.some((q) => /^Create the ruleset /.test(q)), asked.join('\n'));
  assert.ok(asked.some((q) => /^Create the branch teamwain\/setup-/.test(q)) && asked.some((q) => /^Create the trial issue \(prompt \+ prompt:navrh\)/.test(q)), asked.join('\n'));
  assert.equal(asked.filter((q) => CZECH.test(q)).length, 0, asked.join('\n'));
  const pr = JSON.parse(fake.calls.find((c) => c.args[0] === 'api' && c.args[3]?.endsWith('/pulls') && c.args[2] === 'POST').input);
  assert.ok(pr.title === 'teamwain setup: factory files' && /The PR is a draft; a human merges/.test(pr.body) && pr.draft === true, JSON.stringify(pr));
  assert.ok(fake.calls.some((c) => c.cmd === 'git' && c.args[0] === 'commit' && c.args.includes('teamwain setup: factory files')), 'the commit message is English');
  assert.ok(fake.st.labels.includes('prompt:pripraveno'), 'protocol labels are data and do not change with the language');
  assert.equal(readFileSync(join(dir, 'docs/instalace.md'), 'utf8').startsWith('# Factory installation'), true);
  const cfg = JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
  assert.equal(cfg.project.language, 'en');
});

test('a whole run without projectLanguage: the texts AND the config are English (T7q, one language); an explicit en prints the same', async () => {
  const dirA = project();
  const dirB = project();
  const a = await run(dirA, fakeGithub(), { trialIssue: 'ne' });
  const b = await run(dirB, fakeGithub(), { trialIssue: 'ne', projectLanguage: 'en' });
  const pick = (r) => r.lines.filter((l) => /^(Done:|Still to do by hand:|Links:|doctor \(offline\):)/.test(l) || /^  \d+\. /.test(l) || /^  (environments|labels|ruleset|secrets|files): /.test(l)).join('\n');
  assert.equal(b.code, a.code);
  assert.ok(pick(a).includes('Done:') && pick(a).includes('Still to do by hand:'), pick(a));
  assert.equal(pick(b), pick(a));
  assert.ok(!CZECH.test(a.lines.join('\n').replace(/\u2014/g, '')), a.lines.filter((l) => CZECH.test(l)).join('\n'));
  for (const d of [dirA, dirB]) assert.equal(JSON.parse(readFileSync(join(d, 'teamwain.config.json'), 'utf8')).project.language, 'en', 'the config has the language of the texts');
  assert.equal(readFileSync(join(dirA, 'docs/instalace.md'), 'utf8').startsWith('# Factory installation'), true);
});

test('a whole run in cs: an explicit cs prints the Czech summary, manual list and links', async () => {
  const dir = project();
  const r = await run(dir, fakeGithub(), { trialIssue: 'ne', projectLanguage: 'cs' });
  const text = r.lines.join('\n');
  assert.ok(text.includes('Hotovo:') && text.includes('Co zbývá ručně:') && text.includes('Odkazy:'), text);
  assert.equal(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).project.language, 'cs');
});

test('the trial issue of an earlier run in another language is not created again', async () => {
  const dir = project();
  const f1 = fakeGithub();
  await run(dir, f1, { projectLanguage: 'cs', trialIssue: 'ano' });
  assert.ok(f1.st.issues.some((i) => i.title === trialTitle('cs')));
  const f2 = fakeGithub();
  f2.st.issues.push(...f1.st.issues);
  const r = await run(dir, f2, { projectLanguage: 'en', trialIssue: 'ano' });
  assert.equal(f2.st.issues.length, f1.st.issues.length, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.includes('the trial issue already exists')));
});

test('no leftover: the temp dirs of this file are real paths (sanity of the helpers)', () => {
  assert.ok(realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-i18n-'))));
});

test('T232: a project without an AI: the guide and the overview say it in words, the advice to log in only when a value is stored', () => {
  const a = answersFor(answers({ deploy: 'none', notify: 'none', build: 'none' }), NO_AI); // the way the installation says it: `none` is no answer of the form
  for (const lang of LANGUAGES) {
    const manual = manualLines(a, lang);
    for (const key of ['login', 'secrets', 'manual']) assert.ok(!manual.includes(t(`setup.manual.${key}`, {}, lang)), `${lang} ${key}`);
    assert.ok(manual[0].startsWith(t('setup.ci.human.noAi', {}, lang)), manual[0]);
    const summary = projectGuide(a, lang).split('\n').find((l) => l.includes('`acme/demo`'));
    assert.ok(summary.includes(`\`${t('setup.ci.noAiProvider', {}, lang)}\``) && !/\bnone\b/.test(summary), summary);
    const overview = overviewLines({ repo: a.repo, sessions: 'none', deploy: 'none', notify: 'none', run: 'manual', trialIssue: 'ano' }, lang).join('\n');
    assert.ok(overview.includes(t('setup.ci.noAiProvider', {}, lang)), overview);
    assert.doesNotMatch(overview, /sessions: none|\(none\)/);
    const stored = manualLines({ ...a, notify: 'webhook', format: 'slack' }, lang);
    assert.deepEqual(stored.slice(0, 3), [manual[0], t('setup.manual.login', {}, lang), t('setup.manual.secrets', {}, lang)], 'a value that something else needs keeps its advice, and `gh secret set` needs the login');
    assert.ok(!stored.includes(t('setup.manual.manual', {}, lang)), 'still no session to start');
    assert.ok(manualLines({ ...a, sessions: 'codex' }, lang).includes(t('setup.manual.login', {}, lang)), 'with an AI as before');
  }
});
