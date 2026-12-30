// T28c (#467): the logic of the wizard — every field of the install form has a screen (or a beginner default) and the other way round, validation sits at the field, the answers are accepted by the factory.
import { describe, test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { QUESTIONS, normalizeAnswers } from '#core/setup/answers.mjs';
import { FORM_KEYS, ADVISOR_KEY, AI_MODE_KEY, parseIssueForm, issueFormYaml } from '#core/setup/issue-form.mjs';
import { AI_MODE_CHAT_TASK } from '#core/dispatch/ai-mode.mjs';
import { parseAdvisorResult } from '#core/profiles/advisor-result.mjs';
import { LIMITS as ADVISOR_LIMITS } from '#core/profiles/catalog.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { wiz, mutant } from './helpers.mjs';

const M = wiz('model'), L = wiz('langs');
const state = (o = {}) => ({ ...M.initialState('cs'), ...o });

describe('map screen <-> field of the issue form', () => {
  test('every field of the form has a screen or a default, and the wizard knows no field the form does not have', () => {
    assert.deepEqual(Object.keys(M.FIELD_MAP).sort(), [...FORM_KEYS].sort());
    for (const [k, v] of Object.entries(M.FIELD_MAP)) assert.ok(('screen' in v) !== ('default' in v), `${k}: either a screen or a default`);
    assert.equal(M.ADVISOR_FIELD, ADVISOR_KEY);
    for (const screen of Object.values(M.FIELD_MAP).map((v) => v.screen).filter(Boolean)) assert.ok(M.SCREENS.includes(screen), screen);
    for (const screen of Object.values(M.EXTRA_FIELDS)) assert.ok(M.SCREENS.includes(screen), screen);
  });
  test('the beginner defaults are the defaults of the question itself (no second source of truth)', () => {
    for (const [k, v] of Object.entries(M.FIELD_MAP)) {
      if (!('default' in v)) continue;
      const q = QUESTIONS.find((x) => x.key === k);
      assert.ok(q, k);
      assert.equal(v.default, q.when ? undefined : q.def({}), `${k}: wizard default = QUESTIONS default`);
    }
  });
  test('the answers of every AI pass normalizeAnswers; repo and owner are added by the backend', () => {
    for (const choice of M.AIS) {
      const a = M.buildAnswers(state({ hours: true, ai: { choice, window: '8-18' } }));
      const { aiMode, aiWindow, timezone, ...question } = a; // `aiMode`, `aiWindow`, `timezone` are read by the form parser, not questions of the wizard
      assert.equal(aiMode, choice === 'claude' ? 'chat-task' : undefined, choice);
      assert.equal(aiWindow, choice === 'claude' ? '8-18' : undefined, choice);
      assert.equal(timezone, 'UTC', `${choice}: T74g (#881): every AI sends the time zone`);
      const { errors, answers } = normalizeAnswers({ ...question, repo: 'me/shop', owner: 'me' }, { lenient: false });
      assert.deepEqual(errors, [], JSON.stringify(a));
      assert.equal(answers.projectLanguage, 'cs');
    }
  });
  test('T85b (#776): `buildAnswers` sends design `none` without a detail, and the form parser of the factory reads it back', () => {
    const a = M.buildAnswers(state());
    assert.equal(a.design, 'none');
    assert.equal('designDetail' in a, false);
    const body = FORM_KEYS.filter((k) => a[k] !== undefined && a[k] !== '').map((k) => `### ${formLabelOf(k)}\n\n${a[k]}`).join('\n\n');
    const { errors, answers } = parseIssueForm(body);
    assert.deepEqual(errors, []);
    assert.equal(answers.design, 'none');
    assert.equal(answers.designDetail, undefined);
  });
  test('T100b: three steps; a draft of any age opens on the right one', () => {
    assert.deepEqual(M.SCREENS, ['build', 'project', 'building']);
    const base = M.initialState('cs'), idea = { ...base, build: { ...base.build, description: 'Sklad' } }, running = { ...idea, project: { ...idea.project, name: 'sklad', started: 'sklad' } };
    for (const s of ['intro', 'project', 'build', 'look', 'ai', 'building', 'x', undefined]) assert.equal(M.draftScreen(s, base), 'build', `${s}: the idea is missing`);
    assert.deepEqual(['intro', 'build', 'project', 'look', 'ai', 'building', 'x', undefined].map((s) => M.draftScreen(s, idea)), ['build', 'build', 'project', 'project', 'project', 'project', 'build', 'build']);
    assert.deepEqual(['ai', 'building'].map((s) => M.draftScreen(s, running)), ['ai', 'building']);
    const resumed = M.initialState('cs'); wiz('draft').apply(resumed, { screen: 'building', projectName: 'sklad', build: { v: 2, ...idea.build } });
    assert.deepEqual([resumed.screen, resumed.project.waiting], ['project', true], 'a page of the progress without a known start is checked and goes on by itself, nobody has to press "Continue"');
  });
  test('sessions: Claude -> claude-routines; the ChatGPT branch is a valid choice too (it only cannot be submitted yet)', () => {
    assert.equal(M.buildAnswers(state()).sessions, 'claude-routines');
    assert.equal(M.buildAnswers(state({ ai: { ...state().ai, choice: 'chatgpt' } })).sessions, 'codex');
    assert.equal(M.buildAnswers(state({ ai: { ...state().ai, choice: 'copilot' } })).sessions, 'github-copilot'); // T59a (#589)
  });
  test('T59a (#589): providerLink = the one GitHub page of the provider in the new repository; nothing for Claude or for a malformed name', () => {
    assert.equal(M.providerLink('chatgpt', 'jana', 'muj-obchod'), 'https://github.com/jana/muj-obchod/actions/workflows/codex-login.yml');
    assert.equal(M.providerLink('copilot', 'jana', 'muj-obchod'), 'https://github.com/jana/muj-obchod/settings/copilot/coding_agent');
    assert.equal(M.providerLink('claude', 'jana', 'muj-obchod'), '');
    for (const [o, r] of [['', 'a'], ['jana', ''], ['ja na', 'a'], ['jana', 'a/b'], ['jana', '..'], ['-x', 'a'], ['jana', 'a?x=1']]) assert.equal(M.providerLink('chatgpt', o, r), '', `${o}/${r}`);
  });
});
import { formLabel as formLabelOf } from '#core/setup/issue-form.mjs';

describe('validation sits at the field', () => {
  test('name of the app, name of the repository and the optional answers (who, on what, shared data)', () => {
    assert.deepEqual(M.buildProblem({ name: '', kind: 'web', description: 'Sells candles', firstWin: '' }), {}, 'the app is not named by the person');
    assert.deepEqual(M.buildProblem({ name: 'Shop', kind: 'x', description: 'a', firstWin: '' }), { kind: 'empty' });
    assert.deepEqual(M.buildProblem({ name: 'Shop', kind: 'web', description: 'x'.repeat(M.LIMITS.text + 1), firstWin: '' }), { description: 'long' });
    assert.equal(M.repoProblem(''), 'empty'); assert.equal(M.repoProblem('my shop'), 'shape'); assert.equal(M.repoProblem('..'), 'shape'); assert.equal(M.repoProblem('muj-obchod'), '');
    assert.equal(M.slug('Můj Obchod 2!'), 'muj-obchod-2');
    const ok = { name: 'Shop', kind: 'web', description: 'Sells candles', firstWin: '' };
    assert.deepEqual(M.buildProblem({ ...ok, audience: '', devices: '', data: '' }), {}, '"not sure yet" is an answer');
    assert.deepEqual(M.buildProblem({ ...ok, audience: 'family', devices: 'both', data: 'shared' }), {});
    assert.deepEqual(M.buildProblem({ ...ok, audience: 'x', devices: 'x', data: 'x' }), { audience: 'shape', devices: 'shape', data: 'shape' });
    assert.deepEqual(M.buildProblem({ ...ok, devices: '__proto__' }), { devices: 'shape' }, 'a name from the prototype is not an answer');
  });
  test('T43: the project is ready only when the app is installed ; `all` is enough for a person (T125) and blocks a company, an unknown scope blocks', () => {
    const l = (o) => ({ exists: true, appInstalled: true, scope: 'selected', ...o });
    assert.equal(M.projectReady(l()), true);
    assert.equal(M.projectReady(l({ scope: 'all' })), true);
    for (const bad of [l({ scope: 'all', company: true }), l({ scope: null }), l({ scope: undefined }), l({ scope: 'weird' }), l({ appInstalled: false }), l({ exists: false }), null, undefined]) assert.equal(M.projectReady(bad), false, JSON.stringify(bad));
    assert.equal(M.scopeTooWide(l({ scope: 'all', company: true })), true); assert.equal(M.scopeTooWide(l({ scope: 'all' })), false); assert.equal(M.scopeTooWide(l()), false); assert.equal(M.scopeTooWide(null), false);
    const s = state();
    const wide = { ...s, solo: true, login: 'jana', project: { name: 'x', lookup: l({ scope: 'all', company: true }), waiting: false }, build: { ...s.build, name: 'Shop', description: 'Sells candles' } };
    assert.equal(M.canEnter(wide, 'building'), false, 'an app that sees everything does not let the person go on');
    assert.equal(M.canEnter({ ...wide, project: { ...wide.project, lookup: l() } }, 'building'), true);
  });
  test('T43: the settings link only from a real installation id; the reason of a failed check is a fixed code, a status or `network` (never a message)', () => {
    assert.equal(M.installSettingsUrl(77), 'https://github.com/settings/installations/77');
    assert.equal(M.installSettingsUrl(77, 'acme'), 'https://github.com/organizations/acme/settings/installations/77');
    for (const bad of [0, -1, 1.5, '77', null, undefined, NaN]) assert.equal(M.installSettingsUrl(bad), '', String(bad));
    assert.equal(M.checkReason({ status: 502, code: 'installation' }), 'installation');
    assert.equal(M.checkReason({ status: 502, code: '' }), 'HTTP 502');
    assert.equal(M.checkReason(new Error('Failed to fetch https://x?token=abc')), 'network');
    assert.equal(M.checkReason({ code: 'a b <script>' }), 'network', 'a code that is not a plain token is not shown');
    assert.equal(M.LOOKUP_FAIL_LIMIT, 3);
    assert.deepEqual(M.freshCheck(), { failures: 0, reason: '', expired: false, refused: '' });
  });
  test('the link to the first GitHub screen: template, owner, name, private; nothing else', () => {
    const url = new URL(M.createRepoUrl({ templateOwner: 'teamwain', templateName: 'teamwain-start' }, 'jana', 'muj-obchod'));
    assert.equal(url.origin + url.pathname, 'https://github.com/new');
    assert.deepEqual(Object.fromEntries(url.searchParams), { template_owner: 'teamwain', template_name: 'teamwain-start', owner: 'jana', name: 'muj-obchod', visibility: 'private' });
  });
  test('no screen can be entered over an unfinished one', () => {
    const s = state();
    assert.equal(M.canEnter(s, 'build'), true);
    assert.equal(M.canEnter({ ...s, build: { ...s.build, description: 'x' } }, 'project'), true, 'the sign-in is there');
    assert.equal(M.canEnter({ ...s, build: { ...s.build, description: '' } }, 'project'), false);
    assert.equal(M.canEnter(s, 'building'), false, 'not signed in');
    const ready = { ...s, solo: true, login: 'jana', project: { name: 'x', lookup: { exists: true, appInstalled: true, scope: 'selected' }, waiting: false }, build: { ...s.build, description: 'Sells candles' } };
    for (const at of ['ai', 'building']) assert.equal(M.canEnter(ready, at), true);
    assert.equal(M.canEnter({ ...ready, build: { ...ready.build, description: ' ' } }, 'building'), false);
    assert.equal(M.canEnter({ ...ready, project: { ...ready.project, lookup: { exists: true, appInstalled: false } } }, 'building'), false);
  });
});

describe('advisor: the EXISTING parser, no second one', () => {
  const PARAMS = { audience: 'family', devices: ['ipad'], distribution: 'link', data: 'none', offline: 'read', visibility: 'public', has: { mac: false, appleDev: false, googlePlay: false }, budget: '0', native: [] };
  const RESULT = { schema: 'teamwain-profile/1', profile: 'web-pwa', params: PARAMS, appName: 'Nákupy', firstWin: 'Seznam funguje i v obchodě', why: 'Jedno zařízení, bez obchodu.' };
  const block = (o) => `<!-- teamwain-profile v1 -->\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\`\n`;
  const advisor = () => wiz('advisor').createAdvisor(async () => ({ parseAdvisorResult }));

  test('a valid block pre-fills name, kind, description and the first success', async () => {
    const r = await advisor().parse(`Tady:\n${block(RESULT)}`);
    assert.equal(r.ok, true);
    assert.deepEqual(r.prefill, { name: 'Nákupy', kind: 'web', description: '', firstWin: 'Seznam funguje i v obchodě' }, 'the reason for the profile is not the description of the app');
    assert.equal(r.result.appName, 'Nákupy', 'the parsed result is handed on (profile and params are kept for the block)');
    const sent = M.buildAnswers(state({ build: r.prefill, advisorResult: r.result })).advisor;
    const again = parseAdvisorResult(sent);
    assert.equal(again.ok, true, 'the block that is sent is read by the same parser');
    assert.equal(again.result.profile, 'web-pwa');
    assert.deepEqual(again.result.params.devices, ['ipad'], 'the params of the pasted block are kept');
    assert.equal(again.result.appName, 'Nákupy'); assert.equal(again.result.firstWin, 'Seznam funguje i v obchodě');
    assert.equal(again.result.why, 'Jedno zařízení, bez obchodu.', 'the reason of the advisor stays under the reason');
  });
  test('a wrong block is an error with a code (shown at the field), never a guess', async () => {
    for (const [text, code] of [['no block here', 'no-block'], [block({ ...RESULT, schema: 'teamwain-profile/9' }), 'unsupported-version'], [`${block(RESULT)}${block(RESULT)}`, 'multiple-blocks'], ['<!-- teamwain-profile v1 -->\n```json\n{oops\n```', 'bad-json']]) {
      const r = await advisor().parse(text);
      assert.equal(r.ok, false);
      assert.equal(r.error.code, code);
    }
  });
  test('a mobile-app result gives the app card, a tool gives the tool card', () => {
    assert.equal(M.prefillFromAdvisor({ appName: 'A', profile: 'expo-native', params: { kind: 'app' } }).kind, 'app');
    assert.equal(M.prefillFromAdvisor({ appName: 'A', profile: 'web-pwa', params: { kind: 'tool' } }).kind, 'tool');
  });
  test('the browser has no Buffer: the loader works with the stand-in, and the parser reports sizes the same way', async () => {
    const real = globalThis.Buffer;
    try {
      delete globalThis.Buffer;
      const r = await wiz('advisor').createAdvisor(async () => ({ parseAdvisorResult: (t) => { assert.equal(typeof globalThis.Buffer.byteLength, 'function'); return parseAdvisorResult(t); } })).parse(block(RESULT));
      assert.equal(r.ok, true);
    } finally { globalThis.Buffer = real; }
  });
});

describe('mutations: switching a protection off must fail a test', () => {
  test('without the https check a link with a password or plain http is accepted -> the validation test would fail', () => {
    const bad = mutant('model', "u.protocol === 'https:' && !u.username && !u.password", 'true');
    assert.notEqual(bad.safeUrl('http://example.com/x'), '', 'the mutant lets http through');
    assert.equal(M.safeUrl('http://example.com/x'), '', 'the real one refuses it');
  });
  test('without the gate a screen could be entered unfinished', () => {
    const bad = mutant('model', '!!state.login && mayMake(state) && (isStarted(state)', 'true || (isStarted(state)');
    assert.equal(bad.canEnter(state(), 'building'), true);
    assert.equal(M.canEnter(state(), 'building'), false);
  });
  test('without the name sanitizer a name with a character the parser refuses would make the whole idea unreadable', () => {
    const bad = mutant('model', ".replace(/[^\\p{L}\\p{N} -]+/gu, ' ')", '');
    const s = state({ build: { name: 'Shop!', kind: 'web', description: '', firstWin: '' } });
    assert.equal(parseAdvisorResult(bad.buildAnswers(s).advisor).ok, false, 'the mutant writes a block the parser refuses');
    assert.equal(parseAdvisorResult(M.buildAnswers(s).advisor).ok, true);
  });
  test('without the length cap a long description would make the block unreadable', () => {
    const bad = mutant('model', '.slice(0, TEXT_MAX)', '.slice(0, 100000)');
    const s = state({ build: { name: 'Shop', kind: 'web', description: 'x'.repeat(M.LIMITS.text), firstWin: '' } });
    const long = { ...s, build: { ...s.build, description: 'word '.repeat(200) } }; // the field limit is LIMITS.text; the model also cuts text that is longer (a pasted block can hold more)
    assert.equal(parseAdvisorResult(bad.buildAnswers(long).advisor).ok, false, 'the mutant writes a block the parser refuses');
    assert.equal(parseAdvisorResult(M.buildAnswers(long).advisor).ok, true);
  });
  test('the languages a project can have are the languages of the factory, and the wizard speaks all of them', () => {
    assert.deepEqual([...L.PROJECT_LANGS].sort(), [...LANGUAGES].sort());
    assert.deepEqual(LANGUAGES.filter((l) => !M.LANGS.includes(l)), []);
  });
});

describe('the idea travels inside the form field `advisor` (no field of its own)', () => {
  const build = (o = {}) => ({ name: 'Moje obchůdek!', kind: 'web', description: 'Prodej\nhandmade svíček', firstWin: 'První objednávka', ...o });
  test('every card gives a block the existing parser reads and the rules of the factory confirm (profile = the one of the card)', () => {
    for (const kind of M.KINDS) {
      const a = M.buildAnswers(state({ build: build({ kind }) }));
      const r = parseAdvisorResult(a.advisor);
      assert.equal(r.ok, true, `${kind}: ${JSON.stringify(r.errors)}`);
      assert.equal(r.decision.agreed, true, `${kind}: the factory computes the same profile from the params (#553: the card app is web-pwa since T48a)`);
      assert.equal(r.result.profile, M.PROFILE_BY_KIND[kind]);
      assert.equal(r.result.firstWin, 'Prodej handmade svíček — První objednávka', 'a line break becomes a space; the description and the first success are one line');
      assert.equal(r.result.why, '', 'the description of the app is not the reason for the profile (T50b)');
      assert.equal(r.result.appName, 'Moje obchůdek', 'a character the parser refuses is dropped from the name');
    }
  });
  test('the answers have only keys of the form (the backend answers 400 to anything else) and the idea is inside `advisor`', () => {
    const a = M.buildAnswers(state({ build: build(), ai: { choice: 'claude', window: 'always' } }));
    assert.deepEqual(Object.keys(a).filter((k) => !FORM_KEYS.includes(k)), [AI_MODE_KEY, 'aiWindow', 'timezone', ADVISOR_KEY], 'the Claude path adds `aiMode` (T50e), `aiWindow` and `timezone` (T50g), nothing else');
    assert.deepEqual(Object.keys(M.buildAnswers(state({ build: build(), ai: { choice: 'chatgpt' } }))).filter((k) => !FORM_KEYS.includes(k)), ['timezone', ADVISOR_KEY], 'the ChatGPT path adds only `timezone` (T74g)');
    assert.equal(M.buildAnswers(state({ build: build({ name: '!!!' }) })).advisor, undefined, 'a name with nothing usable in it writes no block (the build screen asks for a name before)');
  });
  test('the issue body of the form carries it back: the parser of the factory reads the same appName and firstWin from the field `advisor`', () => {
    const a = M.buildAnswers(state({ build: build() }));
    const body = [`### ${formLabelOf('advisor')}`, '', a.advisor, '', `### ${formLabelOf('design')}`, '', a.design].join('\n');
    const { errors, advisor } = parseIssueForm(body);
    assert.deepEqual(errors, []);
    const r = parseAdvisorResult(advisor);
    assert.equal(r.ok, true);
    assert.equal(r.result.appName, 'Moje obchůdek');
  });
  test('a pasted block is kept only while the card is the one it gave; after another card the card wins', () => {
    const RESULT = { schema: 'teamwain-profile/1', profile: 'web-auth', params: { audience: 'team', devices: ['computer'], distribution: 'link', data: 'shared', offline: 'no', visibility: 'public', has: { mac: false, appleDev: false, googlePlay: false }, budget: '0', native: [] }, appName: 'Team', firstWin: 'x', why: 'y' };
    const res = parseAdvisorResult(`<!-- teamwain-profile v1 -->\n\`\`\`json\n${JSON.stringify(RESULT)}\n\`\`\`\n`).result;
    const keep = parseAdvisorResult(M.buildAnswers(state({ build: { name: 'Team', kind: 'web', description: 'y', firstWin: 'x' }, advisorResult: res })).advisor).result;
    assert.equal(keep.profile, 'web-auth');
    const changed = parseAdvisorResult(M.buildAnswers(state({ build: { name: 'Team', kind: 'tool', description: 'y', firstWin: 'x' }, advisorResult: res })).advisor).result;
    assert.equal(changed.profile, 'python-data');
  });
});

describe('T50b: honest answers, one line for the first task, the message of "Finish with Claude"', () => {
  const b = (o = {}) => ({ name: 'Rodinný plánovač', kind: 'web', description: 'Sdílený kalendář pro rodinu na telefonech', firstWin: '', audience: '', devices: '', data: '', ...o });
  const parsed = (build, extra = {}) => parseAdvisorResult(M.buildAnswers(state({ build, ...extra })).advisor);
  test('nothing answered: the neutral values are marked as "I do not know" (unknown 3), never as a claim; the card still decides the profile', () => {
    const r = parsed(b());
    assert.equal(r.ok, true);
    assert.equal(r.result.params.unknown, 3);
    assert.equal(r.decision.agreed, true); assert.equal(r.result.profile, 'web-pwa');
  });
  test('an app card needs no question about devices (phones are the card); the other two stay unknown', () => {
    const r = parsed(b({ kind: 'app' }));
    assert.deepEqual(r.result.params.devices, ['iphone', 'android']); assert.equal(r.result.params.unknown, 2);
  });
  test('answers are used as given: family + phones + shared data = a web app with accounts (rule R4), nothing left unknown', () => {
    const r = parsed(b({ audience: 'family', devices: 'phone', data: 'shared' }));
    assert.equal(r.ok, true);
    assert.equal(r.result.params.audience, 'family'); assert.deepEqual(r.result.params.devices, ['iphone', 'android']); assert.equal(r.result.params.data, 'shared'); assert.equal(r.result.params.unknown, 0);
    assert.equal(r.decision.computed, 'web-auth'); assert.equal(r.decision.rule, 'R4');
  });
  test('a pasted advisor result keeps its own params and its own reason; the questions do not overwrite them', () => {
    const RESULT = { schema: 'teamwain-profile/1', profile: 'web-pwa', params: { audience: 'team', devices: ['computer'], distribution: 'link', data: 'none', offline: 'no', visibility: 'public', has: { mac: false, appleDev: false, googlePlay: false }, budget: '0', native: [] }, appName: 'Tym', why: 'Because.' };
    const res = parseAdvisorResult(`<!-- teamwain-profile v1 -->\n\`\`\`json\n${JSON.stringify(RESULT)}\n\`\`\`\n`).result;
    const r = parsed(b({ audience: 'family' }), { advisorResult: res });
    assert.equal(r.result.params.audience, 'team'); assert.equal(r.result.why, 'Because.');
  });
  test('the description alone becomes the first task (it used to be lost under the reason for the profile); with both, the end of the sentence survives a long description', () => {
    assert.equal(parsed(b()).result.firstWin, 'Sdílený kalendář pro rodinu na telefonech');
    assert.equal(parsed(b({ description: '', firstWin: 'Vidím termíny' })).result.firstWin, 'Vidím termíny');
    const both = parsed(b({ description: 'slovo '.repeat(100).trim(), firstWin: 'Vidím termíny' })).result.firstWin;
    assert.ok(Array.from(both).length <= M.LIMITS.text); assert.match(both, /… — Vidím termíny$/);
    assert.equal(parsed(b({ description: '', firstWin: '' })).result.firstWin, '');
  });
  const TEMPLATE = 'Připoj {repo}. Úloha teamwain-{name}. Znovu {repo}.';
  test('the message fills {repo} (owner/repository) and {name}; no owner or a bad repository name gives no message', () => {
    assert.equal(M.claudeMessage(TEMPLATE, 'jana', 'muj-obchod'), 'Připoj jana/muj-obchod. Úloha teamwain-muj-obchod. Znovu jana/muj-obchod.');
    assert.equal(M.claudeMessage(TEMPLATE, '', 'muj-obchod'), ''); assert.equal(M.claudeMessage(TEMPLATE, 'jana', 'my shop'), '');
  });
  test('one limit of the idea: the page, the invitation and the installation count the same', () => {
    assert.equal(M.LIMITS.text, ADVISOR_LIMITS.textMax);
    assert.match(readFileSync(new URL('../../../wizard/js/invite.js', import.meta.url), 'utf8'), new RegExp(`IDEA_MAX = ${M.LIMITS.text};`));
  });

  test('the link is the base + ?q= + encodeURIComponent(message), longer than the old 300-character link limit; an over-long message or a bad base gives no link', () => {
    const msg = M.claudeMessage('Řekni {repo} &x=1 #a', 'jana', 'muj-obchod');
    const url = M.claudeLink('https://claude.ai/new', msg);
    assert.equal(url.startsWith('https://claude.ai/new?q='), true);
    assert.equal(decodeURIComponent(url.slice('https://claude.ai/new?q='.length)), msg);
    assert.equal(new URL(url).searchParams.get('q'), msg, 'the browser reads the same text back');
    const long = 'Přečti '.repeat(285); // 1995 characters of accented Czech with spaces: about 5 400 encoded
    assert.ok(M.claudeLink('https://claude.ai/new', long).length > M.LIMITS.url, 'a long link is allowed for this one link');
    assert.equal(M.claudeLink('https://claude.ai/new', long + 'x'.repeat(10)), '', 'over the limit of the message');
    for (const bad of ['', 'http://claude.ai/new', 'https://u:p@claude.ai/new', 'https://claude.ai/new?a=1', 'javascript:alert(1)']) assert.equal(M.claudeLink(bad, 'x'), '', bad);
  });
  test('the step "secret" is not shown and not waited for on the Claude path; the other steps keep their order', () => {
    const steps = ['repo', 'issue', 'install', 'secret'].map((id) => ({ id, state: 'pending' }));
    assert.deepEqual(M.visibleSteps(steps).map((s) => s.id), ['repo', 'issue', 'install']);
    assert.deepEqual(M.visibleSteps(null), []);
  });
});

describe('T50e (#533): the Claude path says chat-task', () => {
  test('the answer is the constant of the core, only on the Claude path, and the form parser reads it back', () => {
    const a = M.buildAnswers(state());
    assert.equal(a[AI_MODE_KEY], AI_MODE_CHAT_TASK);
    assert.equal(M.buildAnswers(state({ ai: { choice: 'chatgpt' } }))[AI_MODE_KEY], undefined);
    const body = [`### ${formLabelOf(AI_MODE_KEY)}`, '', a[AI_MODE_KEY], '', `### ${formLabelOf('design')}`, '', a.design].join('\n');
    const parsed = parseIssueForm(body);
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.aiMode, 'chat-task');
  });
});

describe('T55 (#553): examples of the build screen', () => {
  const dict = Object.fromEntries(M.LANGS.map((l) => [l, JSON.parse(readFileSync(new URL(`../../../locales/${l}/wizard.json`, import.meta.url), 'utf8'))]));
  const trOf = (l) => (k) => dict[l][k] ?? '';
  test('six examples, each with an icon; an unknown id or a missing catalog fills nothing', () => {
    assert.equal(M.EXAMPLES.length, 6);
    assert.equal(M.exampleFill('nope', trOf('en')), null);
    assert.equal(M.exampleFill('quiz'), null);
  });
  test('every example in every language: card web, no shared data, texts within the limits (the description and the first success together fit one line of the first task)', () => {
    for (const l of M.LANGS) for (const id of M.EXAMPLES) {
      const f = M.exampleFill(id, trOf(l));
      assert.deepEqual([f.kind, f.data], ['web', 'none'], `${l}/${id}`);
      assert.ok(f.description.length > 20 && f.description.length <= M.LIMITS.text, `${l}/${id}: description`);
      assert.ok(f.firstWin.length > 10 && f.firstWin.length <= M.LIMITS.text, `${l}/${id}: firstWin`);
      assert.ok(Array.from(`${f.description} — ${f.firstWin}`).length <= 300, `${l}/${id}: one line`);
      assert.doesNotMatch(`${f.description}${f.firstWin}`, /https?:|<|>/, `${l}/${id}: plain text only`);
    }
  });
  test('the advisor rules of the factory (after T48a) agree: every example is a web-pwa, whoever uses it and on what (no backend, no token)', () => {
    for (const id of M.EXAMPLES) for (const audience of ['', ...M.AUDIENCES]) for (const devices of ['', ...Object.keys(M.DEVICE_ANSWERS)]) {
      const build = { name: 'Moje appka', ...M.exampleFill(id, trOf('cs')), audience, devices };
      const r = parseAdvisorResult(M.buildAnswers(state({ build })).advisor);
      assert.equal(r.ok, true, `${id}: ${JSON.stringify(r.errors)}`);
      assert.deepEqual([r.decision.agreed, r.result.profile, r.decision.profile], [true, 'web-pwa', 'web-pwa'], `${id} / ${audience} / ${devices}`);
      assert.equal(r.result.firstWin, M.ideaText(build), `${id}: the idea travels to the first task`);
    }
  });
  test('mutation: an example that claimed another card would not be a web-pwa (the test above notices)', () => {
    const bad = mutant('model', "kind: 'web', data: 'none'", "kind: 'tool', data: 'none'");
    const r = parseAdvisorResult(bad.buildAnswers(state({ build: { name: 'X', ...bad.exampleFill('quiz', trOf('cs')) } })).advisor);
    assert.notEqual(r.result.profile, 'web-pwa');
  });
});
