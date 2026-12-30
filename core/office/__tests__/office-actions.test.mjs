// T132 (#1288): the office of a company from the page of a project. OFFLINE: a made-up GitHub and a made-up Cloudflare, invented names only. The real command runs in between.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_WORDS, LANGS } from '../words.mjs';
import { answerOf, commandsOf, fieldsOf, OFFICE_LABEL, OWN_WORDS, planId, requestOf, SETUP_KEY, STATE_MARK, stateLine, stateOf, texts, UNSAID } from '../actions.mjs';
import { run } from '../bin/office-actions.mjs';
import { ACCOUNT, ADMIN, COMMIT, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';
import { APP, BOT, OWNER, project, ready, REPO, SETUP, STRANGER } from './fake-project.mjs';


describe('the desk from the page of the project', () => {
  test('by hand: a plan first, nothing written; "yes" carries it out, says the addresses, what to do now and to delete the key', async () => {
    const s = project(), r = await s.hand(SETUP); assert.deepEqual([r.code, r.last], [0, 'run']); assert.deepEqual(s.cf.changed(), []);
    const task = s.issues.get(1); assert.deepEqual(task.labels, [{ name: OFFICE_LABEL }]); assert.match(readFileSync(s.summary, 'utf8'), /acme\/stock\/issues\/1/);
    assert.match(s.last(), /The plan, nothing has changed yet[^]*`owner@\u200bacme\.example`[^]*Cloudflare account: Acme s\.r\.o\.[^]*D1 people: would be made[^]*\*\*yes\*\*/); assert.doesNotMatch(s.last(), /--yes|undefined|null|\{\w+\}/);
    const done = await s.say('Yes.'); assert.deepEqual([done.code, done.last], [0, 'run'], s.last()); assert.deepEqual(s.cf.deployed, ['people-gate', 'company-core', 'people-admin', 'company-desk']);
    assert.match(s.last(), /https:\/\/people-admin\.acme\.workers\.dev[^]*https:\/\/company-desk\.acme\.workers\.dev[^]*second administrator[^]*delete the key[^]*dash\.cloudflare\.com\/profile\/api-tokens[^]*acme\/stock\/settings\/secrets\/actions/); assert.equal(task.state, 'closed');
    const before = s.cf.changed().length; assert.equal((await s.say('yes')).last, 'check', 'a finished task starts nothing'); assert.equal(s.cf.changed().length, before);
  });
  test('an app with shared data: its own database, the project of the run; the name of a switch or a quotation mark in a title stays text', async () => {
    const s = await ready(), title = `Stock" --yes '; touch x; $(id) \`id\``; await s.hand({ ...APP, title, about: '--yes @acme/all <!-- hidden [here](https://evil.example)' }); assert.deepEqual(s.cf.changed(), []);
    assert.match(s.last(), /The project acme\/stock gets an app/); assert.doesNotMatch(s.last().split('\n').slice(2).join('\n'), /<!--|@acme|[^\\]\[here\]/); assert.equal((await s.say('ano')).code, 0, s.last());
    const row = s.cf.sql(s.cf.d1[0].uuid).prepare('SELECT a.name, c.about, c.repo, d.id FROM apps a JOIN cards c ON c.aud = a.aud JOIN databases d ON d.aud = a.aud').get(); assert.deepEqual([row.name, row.repo, row.id], [title, REPO, s.cf.d1.find((d) => d.name === 'stock').uuid]); assert.ok(!s.argv.some((a) => /touch|\$\(/.test(a)));
    assert.match(s.last(), /https:\/\/stock\.acme\.workers\.dev[^]*Leave the second key/); assert.deepEqual(s.cf.started, ['stock']);
  });
  test('renewing puts out the office and then every connected app; the plan names the apps', async () => {
    const s = await ready(); await s.hand(APP); await s.say('yes'); s.cf.started.length = 0; s.cf.deployed.length = 0; s.cf.log.length = 0;
    await s.hand({ what: 'renew after a new version', admin: ADMIN }); assert.match(s.last(), /Stock: would be put out again/); assert.deepEqual(s.cf.changed(), []);
    assert.equal((await s.say('yes')).code, 0, s.last()); assert.deepEqual([s.cf.deployed.length, s.cf.started], [4, ['stock']]);
  });
  test('a task with the label does the same; one that cannot be read says how, and a label of another task starts nothing', async () => {
    const s = project(), n = s.issue(`Hello\nwhat: setup\n- admin: ${ADMIN}\r\nadmin: other@acme.example`); assert.equal((await s.label(n)).last, 'run'); assert.match(s.last(n), /`owner@\u200bacme\.example`/); assert.equal((await s.say('ja')).code, 0); assert.equal(s.cf.deployed.length, 4);
    for (const [body, said] of [['please make it', /not clear what/], ['what: setup', /e-mail of the administrator/], [`what: setup\nadmin: ${ADMIN}\naccount: 12`, /32 characters/], [`what: app\nadmin: ${ADMIN}\ntitle: ${'x'.repeat(301)}`, /too long/]]) { const other = s.issue(body); await s.label(other); assert.match(s.last(other), said); assert.ok(!s.last(other).includes(STATE_MARK)); assert.equal((await s.say('yes', { number: other })).last, 'check'); }
    const theirs = s.issue(`what: setup\nadmin: ${ADMIN}`); assert.equal((await s.go('issues', { action: 'labeled', label: { name: 'bug' }, issue: s.issues.get(theirs) })).last, 'check');
  });
  test('switched off (`office.actions: false`) = not a word, whatever comes; CH22: without the setting the file itself is enough and the plan comes at once, but nothing is done without a "yes"', async () => {
    const off = project({ config: { office: { actions: false } } }); assert.equal((await off.hand(SETUP)).last, 'check'); assert.deepEqual([off.log, off.cf.log], [[], []]);
    for (const office of [undefined, {}]) { const s = project({ config: { office } }), n = s.issue(`what: setup\nadmin: ${ADMIN}`); assert.equal((await s.label(n)).last, 'run'); assert.match(s.last(n), /The plan, nothing has changed yet/); assert.deepEqual(s.cf.changed(), []); }
  });
});

describe('what stops it', () => {
  test('no key: the task says where to make it and where to put it; "yes" then makes the plan, it does not write', async () => {
    const s = project({ keys: {} }); await s.hand(SETUP); assert.deepEqual(s.cf.log, []); assert.match(s.last(), /dash\.cloudflare\.com\/profile\/api-tokens\?permissionGroupKeys=[^]*acme\/stock\/settings\/secrets\/actions[^]*`TEAMWAIN_CLOUDFLARE_SETUP`/);
    s.keys = { [SETUP_KEY]: TOKEN }; await s.say('yes'); assert.match(s.last(), /The plan, nothing has changed yet/); assert.deepEqual(s.cf.changed(), []);
    s.keys = {}; await s.say('yes'); assert.match(s.last(), /key to Cloudflare is missing/); s.keys = { [SETUP_KEY]: TOKEN }; await s.say('yes'); await s.say('yes'); assert.equal(s.cf.deployed.length, 4);
  });
  test('no second key: the same, before anything of the app is made', async () => {
    const s = await ready(); s.keys = { [SETUP_KEY]: TOKEN }; await s.hand(APP); assert.equal((await s.say('yes')).code, 1); assert.match(s.last(), /second key[^]*dash\.cloudflare\.com[^]*`TEAMWAIN_DEPLOY_KEY`[^]*settings\/secrets\/actions/); assert.deepEqual(s.cf.changed(), []);
    s.keys.TEAMWAIN_DEPLOY_KEY = DEPLOY; await s.say('yes'); assert.equal((await s.say('yes')).code, 0, s.last()); assert.deepEqual(s.cf.started, ['stock']);
  });
  test('a public project, an internal one, or no answer of GitHub: an explanation, no key used, no task made', async () => {
    for (const visibility of ['public', 'internal', '']) {
      const s = project({ visibility }); assert.equal((await s.hand(SETUP)).last, 'gate', visibility); assert.match(readFileSync(s.summary, 'utf8'), /only in a private project/); assert.deepEqual([s.issues.size, s.cf.log], [0, []]);
      const n = s.issue(`what: setup\nadmin: ${ADMIN}`); assert.equal((await s.label(n)).last, 'gate'); assert.match(s.last(n), /only in a private project/); assert.doesNotMatch(s.last(n), /acme\.example/); assert.deepEqual(s.cf.log, []);
    }
    const s = project(); await s.hand(SETUP); s.visibility = 'public'; assert.equal((await s.say('yes')).last, 'gate', 'made public after the plan'); assert.deepEqual(s.cf.changed(), []);
  });
  test('the step with the key asks for the privacy too', async () => {
    const s = project({ visibility: 'public' }), file = join(s.root, 'e.json'), used = []; writeFileSync(file, JSON.stringify({ inputs: SETUP }));
    const code = await run({ argv: ['--run'], env: { ...s.keys, TEAMWAIN_PROJECT_ROOT: s.root, GITHUB_REPOSITORY: REPO, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_EVENT_PATH: file, GH_TOKEN: 'made-up-run-token' }, out: () => {}, fetchImpl: async () => Response.json({ private: false, visibility: 'public' }), office: async () => { used.push(1); return 0; } });
    assert.deepEqual([code, used], [1, []]);
  });
  test('without "yes" nothing is written; it counts only from who may approve, by hand, unedited, as the whole comment and after the plan', async () => {
    const s = project(); await s.hand(SETUP);
    for (const [body, more] of [['yes', { user: STRANGER }], ['yes', { user: { login: 'worker', type: 'User' } }], ['yes', { performed_via_github_app: { id: 1, slug: 'x' } }], ['yes', { updated_at: '2027-01-01T00:00:00Z' }], ['yes, but later', {}], ['yes', { user: BOT }]]) assert.equal((await s.say(body, more)).last, 'check', JSON.stringify([body, more]));
    assert.deepEqual(s.cf.changed(), []); const old = s.comment(1, 'yes'); s.comment(1, `${stateLine({ request: requestOf(SETUP).request, plan: 'x' })}newer`, BOT); assert.equal((await s.go('issue_comment', { action: 'created', issue: s.issues.get(1), comment: old })).last, 'check', 'a yes to an older plan'); assert.deepEqual(s.cf.changed(), []);
  });
  test('"no" ends it; a "no" of anybody who may approve beats a "yes"', async () => {
    const s = project(); await s.hand(SETUP); s.comment(1, 'ne'); await s.say('yes'); assert.match(s.last(), /nothing more will be done/); assert.equal(s.issues.get(1).state, 'closed'); assert.deepEqual(s.cf.changed(), []);
  });
  test('a plan that is not the approved one any more is not carried out: the new one is asked about', async () => {
    const s = project(); await s.hand(SETUP); s.cf.d1.push({ name: 'people', uuid: '11111111-1111-4111-8111-111111111111' }); await s.say('yes');
    assert.match(s.last(), /not the one you agreed to[^]*D1 people: already there/); assert.deepEqual(s.cf.changed(), []); assert.equal((await s.say('yes')).code, 0); assert.equal(s.cf.deployed.length, 4);
  });
  test('a changed text of the task, a forged or an edited plan change nothing', async () => {
    const s = project(), n = s.issue(`what: setup\nadmin: ${ADMIN}`); await s.label(n); s.issues.get(n).body = 'what: setup\nadmin: thief@evil.example'; const plan = s.issues.get(n).comments.at(-1);
    s.comment(n, plan.body, OWNER); assert.equal(stateOf(s.issues.get(n).comments).id, plan.id, 'only the bot of the workflow'); plan.updated_at = '2027-01-01T00:00:00Z'; assert.equal((await s.say('yes')).last, 'check'); plan.updated_at = plan.created_at;
    await s.say('yes'); assert.match(s.last(), /Done\./); const files = JSON.stringify([...s.cf.sql(s.cf.d1[0].uuid).prepare('SELECT * FROM settings').all()]); assert.ok(files.includes(ADMIN)); assert.ok(!files.includes('thief'));
  });
  test('Cloudflare fails halfway: a sentence and no record of a program in the task; "yes" makes a new plan, the next one finishes and makes nothing twice', async () => {
    const s = project(); await s.hand(SETUP); s.cf.breaks = (step) => step.includes('wrangler.core'); const r = await s.say('yes'); assert.equal(r.code, 1); assert.match(s.last(), /stopped at the step "deploy -c wrangler\.core\.toml"[^]*actions\/runs\/7/); assert.doesNotMatch(s.last(), /bad things/); assert.match(r.out, /^ {2}\| bad things$/m); assert.equal(s.issues.get(1).state, 'open');
    s.cf.breaks = null; const made = () => JSON.stringify([s.cf.apps, s.cf.policies, s.cf.workers, s.cf.d1]), before = made(); await s.say('yes'); assert.match(s.last(), /already there/); await s.say('yes'); assert.match(s.last(), /Done\./); assert.equal(made(), before);
    const refused = project({ cf: fakeCloudflare({ refuse: (m) => m === 'POST' }) }); await refused.hand(SETUP); assert.equal((await refused.say('yes')).code, 1); assert.match(refused.last(), /Cloudflare refused the key[^]*settings\/secrets\/actions/);
  });
  test('an app that was not connected keeps the task open, with the lines to copy; a value that is wrong says how to start again', async () => {
    const s = await ready(); s.cf.refuse = (m, p) => m === 'POST' && p === '/builds/workers'; await s.hand(APP); assert.equal((await s.say('yes')).code, 1); assert.match(s.last(), /was not connected[^]*```\nV=f{40}/); assert.equal(s.issues.get(s.n).state, 'open');
    await s.hand({ ...APP, name: 'A b' }); assert.match(s.last(), /cannot be a part of an address[^]*Start it again/); const two = project({ cf: fakeCloudflare({ accounts: [{ id: ACCOUNT, name: 'A' }, { id: 'd'.repeat(32), name: 'B' }] }) }); await two.hand(SETUP); assert.match(two.last(), /dddd[^]*B[^]*Start it again/); await two.hand({ ...SETUP, account: ACCOUNT }); assert.match(two.last(), /The plan/);
  });
  test('a key pasted into a field goes nowhere', async () => { const s = project(); await s.hand({ ...APP, about: `the key is ${TOKEN}` }); assert.deepEqual([s.issues.size, s.cf.log], [0, []]); });
  test('the program that puts it out gets the key only in its environment, and no other program gets the name of the secret', async () => {
    let seen; const s = project(), file = join(s.root, 'e.json'); writeFileSync(file, JSON.stringify({ inputs: SETUP }));
    await run({ argv: ['--run'], env: { ...s.keys, TEAMWAIN_PROJECT_ROOT: s.root, GITHUB_REPOSITORY: REPO, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_EVENT_PATH: file, GH_TOKEN: 'made-up-run-token' }, out: () => {}, fetchImpl: async (u, i) => Response.json(i.method === 'POST' ? { number: 1 } : { private: true, visibility: 'private' }), office: async (argv, o) => { seen = { argv, ...o }; return 0; } });
    assert.ok(!seen.argv.join(' ').includes(TOKEN)); assert.equal(seen.env.CLOUDFLARE_API_TOKEN, TOKEN); assert.ok(!(SETUP_KEY in seen.env)); assert.ok(!seen.argv.includes('--yes'));
  });
});

describe('review 1', () => {
  const RENEW = { what: 'renew after a new version', admin: ADMIN }, NO_KEY = /second key[^]*dash\.cloudflare\.com[^]*`TEAMWAIN_DEPLOY_KEY`/;
  /** The desk and connected apps of these names, nothing put out since. */
  const withApps = async (...names) => { const s = await ready(); for (const name of names) { await s.hand({ ...APP, name, title: name }); assert.equal((await s.say('yes')).code, 0, s.last()); } s.cf.log.length = 0; s.cf.deployed.length = 0; s.cf.started.length = 0; return s; };
  const settings = (s, name) => s.cf.builds.get(s.cf.workers.find((w) => w.name === name).id).production_settings;

  test('the plan holds the number of the account: a key to another account of the same name asks again', async () => {
    const s = project(), go = s.cf.fetchImpl, other = 'd'.repeat(32); await s.hand(SETUP); assert.ok(s.last().includes(`Acme s.r.o. (${ACCOUNT})`));
    s.cf.fetchImpl = (href, init) => (new URL(href).pathname.endsWith('/v4/accounts') ? Response.json({ success: true, result: [{ id: other, name: 'Acme s.r.o.' }] }) : go(String(href).replace(other, ACCOUNT), init));
    await s.say('yes'); assert.match(s.last(), /not the one you agreed to/); assert.ok(s.last().includes(other)); assert.deepEqual([s.cf.changed(), s.cf.deployed], [[], []]);
  });
  test('a plan that was carried out is used up: "yes" under the task opened again makes a new plan', async () => {
    const s = await ready(); await s.hand(SETUP); await s.say('yes'); assert.equal(s.cf.deployed.length, 4); s.cf.log.length = 0; s.cf.deployed.length = 0; // the second time the plan stays the same, word for word
    s.issues.get(2).state = 'open'; await s.say('yes'); assert.match(s.last(), /The plan, nothing has changed yet/); assert.deepEqual([s.cf.changed(), s.cf.deployed], [[], []]);
  });
  test('renewing without the second key, or with a bad one, is said before the office is put out', async () => {
    const s = await withApps('stock'); s.cf.buildTokens.length = 0; s.keys = { [SETUP_KEY]: TOKEN };
    assert.equal((await s.hand(RENEW)).code, 1); assert.match(s.last(), NO_KEY); await s.say('yes'); assert.match(s.last(), NO_KEY); assert.deepEqual([s.cf.changed(), s.cf.deployed], [[], []]);
    s.keys.TEAMWAIN_DEPLOY_KEY = DEPLOY; s.cf.people.get(DEPLOY).gone = true; await s.say('yes'); assert.match(s.last(), /does not take the second key/); s.cf.people.get(DEPLOY).gone = false;
    await s.say('yes'); assert.match(s.last(), /The plan, nothing has changed yet/); delete s.keys.TEAMWAIN_DEPLOY_KEY; assert.equal((await s.say('yes')).code, 1); assert.match(s.last(), NO_KEY); assert.deepEqual([s.cf.changed(), s.cf.deployed], [[], []], 'gone after the plan');
    s.keys.TEAMWAIN_DEPLOY_KEY = DEPLOY; await s.say('yes'); assert.equal((await s.say('yes')).code, 0, s.last()); assert.deepEqual([s.cf.deployed.length, s.cf.started], [4, ['stock']]);
  });
  test('renewing with the key that is stored already needs no secret', async () => {
    const s = await withApps('stock'); s.keys = { [SETUP_KEY]: TOKEN }; await s.hand(RENEW); assert.equal((await s.say('yes')).code, 0, s.last()); assert.deepEqual(s.cf.started, ['stock']);
  });
  test('one broken app stands in the plan and does not hold up the others; a refused key does', async () => {
    const s = await withApps('bills', 'stock'); settings(s, 'bills').environment_variables.TEAMWAIN_CARD.value = '--nonsense';
    assert.equal((await s.hand(RENEW)).code, 0, s.last()); assert.match(s.last(), /The plan, nothing has changed yet[^]*bills: cannot be put out again[^]*stock: would be put out again/);
    assert.equal((await s.say('yes')).code, 1, 'one of them did not work'); assert.match(s.last(), /bills: was not put out again/); assert.deepEqual([s.cf.deployed.length, s.cf.started], [4, ['stock']]);
    s.cf.refuse = (m, p) => /^\/builds\/workers\//.test(p); assert.equal((await s.hand(RENEW)).code, 1); assert.match(s.last(), /refused the key/);
  });
  test('the plan names the two keys of the account that are made, and only while they are missing', async () => {
    const s = project(), both = /API token "Teamwain: previous version of an app back" \(Workers Scripts Write\): would be made[^]*API token "Teamwain: copies of data" \(D1 Write\): would be made/; await s.hand(SETUP); assert.match(s.last(), both);
    await s.say('yes'); assert.equal(s.cf.tokens.length, 2); await s.hand(SETUP); assert.doesNotMatch(s.last(), /API token/);
  });
  test('capital letters in the e-mail are no mistake; a sign nobody sees is refused, and shown when it comes from Cloudflare', async () => {
    assert.equal(requestOf({ ...SETUP, admin: 'Jana@Acme.example' }).request.admin, 'jana@acme.example');
    for (const [said, is] of [['true', true], ['Ano', true], ['ja', true], ['false', false], ['ne', false], ['', false]]) assert.equal(requestOf({ ...APP, sensitive: said }).request.sensitive, is, said);
    for (const typo of ['anno', 'yess', 'jo', '1']) assert.equal(requestOf({ ...APP, sensitive: typo }).problem, 'badSensitive', typo); // never quietly "not sensitive"
    for (const sign of ['\u202e', '\u2066', '\u200b', '\u00ad', '\ufeff']) assert.equal(requestOf({ ...APP, title: `Stock${sign}x` }).problem, 'badValue', sign.codePointAt(0).toString(16));
    const s = project({ cf: fakeCloudflare({ accounts: [{ id: ACCOUNT, name: 'Acme\u202eevil' }] }) }); await s.hand(SETUP); assert.ok(!s.last().includes('\u202e')); assert.match(s.last(), /Acme\ufffdevil/);
  });
  test('a run started again after a "yes" that did not work says so and does not end well; nobody else makes it speak', async () => {
    const s = project(); await s.hand(SETUP); s.cf.breaks = (step) => step.includes('wrangler.core'); await s.say('yes'); s.cf.breaks = null; s.cf.log.length = 0;
    const issue = s.issues.get(1), yes = issue.comments.findLast((c) => c.body === 'yes'), again = (comment, attempt) => s.go('issue_comment', { action: 'created', issue, comment }, attempt), count = issue.comments.length;
    assert.equal((await again(yes, 1)).last, 'check'); for (const more of [{ user: STRANGER }, { updated_at: '2027-01-01T00:00:00Z' }]) { const was = { ...yes }; Object.assign(yes, more); assert.equal((await again(yes, 2)).last, 'check'); Object.assign(yes, was); } assert.equal(issue.comments.length, count);
    const r = await again(yes, 2); assert.deepEqual([r.last, r.code], ['run', 1]); assert.match(s.last(), /used once already[^]*new \*\*yes\*\*/); assert.deepEqual(s.cf.log, []); await s.say('yes'); assert.match(s.last(), /The plan/);
  });
  test('an answer under a task whose label was taken off starts nothing', async () => {
    const s = project(); await s.hand(SETUP); s.issues.get(1).labels = []; assert.equal((await s.say('yes')).last, 'check'); assert.deepEqual(s.cf.changed(), []);
  });
  test('the number of a plan changes with the version, with what was asked for and with what would happen, and is the one written into the task', async () => {
    const { request } = requestOf(SETUP), said = [['would', { what: 'x' }]], id = planId(request, said, '1.0.0');
    for (const other of [planId(request, said, '1.0.1'), planId({ ...request, admin: 'other@acme.example' }, said, '1.0.0'), planId(request, [], '1.0.0')]) assert.notEqual(other, id);
    const s = project(), file = join(s.root, 'e.json'), sent = [], { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')); writeFileSync(file, JSON.stringify({ inputs: SETUP }));
    await run({ argv: ['--run'], env: { ...s.keys, TEAMWAIN_PROJECT_ROOT: s.root, GITHUB_REPOSITORY: REPO, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_EVENT_PATH: file, GH_TOKEN: 'made-up-run-token' }, out: () => {}, fetchImpl: async (u, i) => { if (i.method === 'POST') sent.push(JSON.parse(i.body).body); return Response.json(i.method === 'POST' ? { number: 1 } : { private: true, visibility: 'private' }); }, office: async () => 0 });
    assert.equal(stateOf([{ id: 1, user: BOT, created_at: 'a', updated_at: 'a', body: sent.at(-1) }]).plan, planId(request, [], version));
  });
});

describe('words and values', () => {
  test('every value is one word of the command with its name in front', () => {
    const { request } = requestOf({ ...APP, title: '--yes', name: '-x' }); for (const line of commandsOf(request, { repo: REPO, lang: 'cs' })) for (const word of line.slice(1)) assert.match(word, /^--[a-z]+(?:=|$)/);
    assert.deepEqual(requestOf({ ...SETUP, title: 'x', yes: 'true' }).request, { what: 'setup', admin: ADMIN, account: '' }); assert.equal(requestOf({ ...APP, about: 'a\nb' }).problem, 'badValue'); assert.equal(requestOf({ what: 'constructor', admin: ADMIN }).problem, 'badWhat'); assert.deepEqual(fieldsOf('constructor: x\nwhat: app'), { what: 'app' });
  });
  test('no sentence said here speaks of a switch or of a command to type, in any language', () => {
    for (const [i, lang] of LANGS.entries()) for (const [word, all] of Object.entries(ALL_WORDS)) if (!UNSAID.includes(word) && !OWN_WORDS.includes(word)) assert.doesNotMatch(all[i], /--[a-z]|teamwain office|gh auth/, `${lang} ${word}`);
    const words = texts({ repo: REPO, lang: 'cs' }); for (const word of OWN_WORDS) if (word !== 'account') { const text = words.failed([[word, { why: 'w', link: 'https://x.example/', name: 'n', step: 's', repo: 'r', commit: 'c', what: 'x', line: 'l', card: 'k', text: 't', rights: 'D1' }]], 'https://x.example/run'); assert.doesNotMatch(text, /office\.|\{\w+\}|undefined/, word); }
  });
  test('an answer without a readable state counts for nothing', () => { const yes = { id: 9, body: 'yes', user: OWNER, created_at: 'a', updated_at: 'a' }, bot = (body) => ({ id: 1, body, user: BOT, created_at: 'a', updated_at: 'a' }); for (const body of [`${STATE_MARK}e30 -->\nx`, `${STATE_MARK}!! -->\nx`, 'x']) assert.equal(answerOf([bot(body), yes], yes, ['owner']), null); assert.equal(COMMIT.length, 40); });
});
