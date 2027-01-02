// T144 (#1312): the answer sent from the setup wizard, and the database the project writes down by itself. OFFLINE: a made-up GitHub and Cloudflare, invented names only.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { readToml } from '#core/security/internal-guard.mjs';
import { answerOf, isSpent, NOTE_MARK, printOf, SETUP_KEY, stateLine, stateOf } from '../actions.mjs';
import { run } from '../bin/office-actions.mjs';
import { branchOf, databaseBlock, handOver, hasFile, recordDatabase, takeOver } from '../record.mjs';
import { ADMIN, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';
import { APP, BOT, OWNER, project, ready, REPO, SETUP, STRANGER } from './fake-project.mjs';

const TOML = readFileSync(new URL('../../../templates/starter-app/web-internal/wrangler.toml', import.meta.url), 'utf8');
const VIA = { performed_via_github_app: { id: TEAMWAIN_APP_ID, slug: 'teamwain' } };
/** What the wizard reads from the newest question, and the answer it sends. */
const asked = (s) => s.issues.get(s.n).comments.map((c) => printIn(c.body)).findLast(Boolean);
const printIn = (body) => /^<!-- teamwain-office-answer v1 ([0-9a-f]{8}) -->$/m.exec(body)?.[1];
const wizard = (s, word = 'ano', { print = asked(s), ...more } = {}) => s.say(`${word}\n[${print}]`, { ...VIA, ...more });

describe('from the task to an app that works', () => {
  test('nobody copies anything but the two keys: every "yes" comes from the wizard, the number of the database is written down by the project', async () => {
    const s = project({ keys: {} }); s.files.main['wrangler.toml'] = TOML;
    const desk = s.issue(`what: setup\nadmin: ${ADMIN}`); await s.label(desk); assert.match(s.last(), /key to Cloudflare is missing/);
    s.keys = { [SETUP_KEY]: TOKEN }; await wizard(s); assert.match(s.last(), /The plan, nothing has changed yet/); assert.deepEqual(s.cf.changed(), []);
    assert.equal((await wizard(s)).code, 0, s.last()); assert.equal(s.cf.deployed.length, 4); assert.equal(s.issues.get(desk).state, 'closed'); assert.equal(s.record, undefined, 'the desk has no database of an app'); s.cf.log.length = 0;
    const app = s.issue(`what: app\nadmin: ${ADMIN}\nname: stock\ntitle: Stock\nabout: What is where`); await s.label(app);
    assert.match(s.last(), /second key[^]*dash\.cloudflare\.com\/profile\/api-tokens\?permissionGroupKeys=[^]*`TEAMWAIN_DEPLOY_KEY`[^]*settings\/secrets\/actions/, 'said before the plan, with the link'); assert.deepEqual(s.cf.changed(), []);
    s.keys.TEAMWAIN_DEPLOY_KEY = DEPLOY; await wizard(s); assert.match(s.last(), /The plan[^]*writes the number of the database into its file `wrangler\.toml` by itself/); assert.deepEqual(s.cf.changed(), []);
    assert.equal((await wizard(s)).code, 0, s.last()); assert.deepEqual(s.cf.started, ['stock']); assert.equal(s.issues.get(app).state, 'closed'); assert.doesNotMatch(s.last(), /database_id/);
    const { uuid } = s.cf.d1.find((d) => d.name === 'stock'); assert.deepEqual([s.pulls, Object.keys(s.files)], [[], ['main']], 'CH34: nobody is sent to GitHub'); assert.match(s.noted(), /written in the project[^]*do not have to do anything/); assert.equal(s.record.code, 0);
    const now = s.files.main['wrangler.toml']; assert.equal(now, `${TOML.trimEnd()}\n\n${databaseBlock({ name: 'stock', id: uuid })}\n`);
    const { d1_databases: list, ...rest } = readToml(now), { ...before } = readToml(TOML); assert.deepEqual({ ...list[0] }, { binding: 'DB', database_name: 'stock', database_id: uuid }); assert.deepEqual(rest, before); assert.equal(list.length, 1);
  });
  test('CH34: the rules of the project guard the default branch, or somebody was faster: a change to approve comes, as before', async () => {
    for (const guarded of [403, 409, 422]) {
      const s = await ready(); s.files.main['wrangler.toml'] = TOML; s.guarded = guarded; await s.hand(APP); await s.say('yes');
      const { uuid } = s.cf.d1.find((d) => d.name === 'stock'), [pr] = s.pulls; assert.equal(s.pulls.length, 1, String(guarded)); assert.deepEqual([pr.base, pr.head], ['main', branchOf(uuid)]); assert.match(pr.body, /Refs #\d+$/); assert.ok(s.noted().includes(pr.html_url));
      assert.equal(s.files.main['wrangler.toml'], TOML, 'the default branch waits for the person'); assert.equal(s.files[pr.head]['wrangler.toml'], `${TOML.trimEnd()}\n\n${databaseBlock({ name: 'stock', id: uuid })}\n`);
    }
    const s = await ready(); s.files.main['wrangler.toml'] = TOML; s.guarded = 500; await s.hand(APP); await s.say('yes'); assert.equal(s.record.code, 1, 'GitHub is out of order: nothing is guessed'); assert.deepEqual(s.pulls, []);
  });
  test('the e-mail of the first administrator comes from the task; without it a sentence and nothing is made', async () => {
    const s = project(); await s.label(s.issue('what: setup')); assert.match(s.last(), /^The e-mail of the administrator is missing/); assert.deepEqual(s.cf.log, []); assert.equal(printIn(s.last()), undefined);
  });
});

describe('"yes" from the wizard', () => {
  /** A plan is there; `answer` comes; is anything written? */
  const tried = async (answer) => { const s = project(); await s.hand(SETUP); await answer(s); return s.cf.deployed.length; };
  test('the print of the newest plan carries it out', async () => { for (const word of ['ano', 'Yes.', 'ja']) assert.equal(await tried((s) => wizard(s, word)), 4, word); });
  test('each condition alone stops it', async () => {
    const bad = {
      'no print': (s) => s.say('ano', VIA), 'the print of another plan': (s) => wizard(s, 'ano', { print: '0a1b2c3d' }), 'more words': (s) => wizard(s, 'ano, ale'),
      'another app': (s) => wizard(s, 'ano', { performed_via_github_app: { id: TEAMWAIN_APP_ID + 1, slug: 'teamwain' } }), 'an app without a number': (s) => wizard(s, 'ano', { performed_via_github_app: { slug: 'teamwain' } }),
      edited: (s) => wizard(s, 'ano', { updated_at: '2027-01-01T00:00:00Z' }), 'a person who may not approve': (s) => wizard(s, 'ano', { user: { login: 'worker', type: 'User' } }), stranger: (s) => wizard(s, 'ano', { user: STRANGER }), 'the robot of the app': (s) => wizard(s, 'ano', { user: { ...OWNER, type: 'Bot' } }),
    };
    for (const [why, answer] of Object.entries(bad)) assert.equal(await tried(answer), 0, why);
  });
  test('the print of an older plan: said before the new one or after it, it counts for nothing', async () => {
    const s = project(); await s.hand(SETUP); const old = asked(s); s.cf.d1.push({ name: 'people', uuid: '11111111-1111-4111-8111-111111111111' }); const early = s.comment(1, `ano\n[${old}]`, OWNER, VIA);
    await wizard(s); assert.match(s.last(), /not the one you agreed to/); assert.notEqual(asked(s), old); assert.equal((await wizard(s, 'ano', { print: old })).last, 'check');
    assert.equal((await s.go('issue_comment', { action: 'created', issue: s.issues.get(1), comment: early })).last, 'check'); assert.deepEqual(s.cf.changed(), []); assert.equal((await wizard(s)).code, 0); assert.equal(s.cf.deployed.length, 4);
  });
  test('"yes" twice does it once', async () => {
    const s = project(); await s.hand(SETUP); const body = `ano\n[${asked(s)}]`, first = s.comment(1, body, OWNER, VIA), second = s.comment(1, body, OWNER, VIA), go = (comment) => s.go('issue_comment', { action: 'created', issue: s.issues.get(1), comment });
    await go(first); assert.equal(s.cf.deployed.length, 4); s.issues.get(1).state = 'open'; assert.equal((await go(second)).last, 'check'); assert.equal(s.cf.deployed.length, 4);
  });
  test('"no" after a "yes" wins, in both ways of answering', async () => {
    for (const say of [(s) => s.comment(1, `ne\n[${asked(s)}]`, OWNER, VIA), (s) => s.comment(1, 'ne')]) {
      const s = project(); await s.hand(SETUP); const yes = s.comment(1, `ano\n[${asked(s)}]`, OWNER, VIA); say(s); await s.go('issue_comment', { action: 'created', issue: s.issues.get(1), comment: yes }); assert.match(s.last(), /nothing more will be done/); assert.deepEqual(s.cf.changed(), []);
    }
  });
  test('"no" from the wizard needs no print: without one, or with an old one, it still stops a "yes"; from anybody else it does not', async () => {
    const after = async (body, more = {}) => { const s = project(); await s.hand(SETUP); const yes = s.comment(1, `ano\n[${asked(s)}]`, OWNER, VIA); s.comment(1, body, more.user ?? OWNER, { ...VIA, ...more }); await s.go('issue_comment', { action: 'created', issue: s.issues.get(1), comment: yes }); return s; };
    for (const body of ['ne', 'ne\n[0a1b2c3d]', 'No.', 'nein\n[0a1b2c3d]']) { const s = await after(body); assert.match(s.last(), /nothing more will be done/, body); assert.deepEqual(s.cf.changed(), []); }
    for (const more of [{ user: STRANGER }, { user: { login: 'worker', type: 'User' } }, { performed_via_github_app: { id: TEAMWAIN_APP_ID + 1, slug: 'teamwain' } }, { updated_at: '2027-01-01T00:00:00Z' }]) assert.equal((await after('ne', more)).cf.deployed.length, 4, JSON.stringify(more));
    const alone = project(); await alone.hand(SETUP); await alone.say('ne', VIA); assert.match(alone.last(), /nothing more will be done/); assert.equal(alone.issues.get(1).state, 'closed');
  });
  test('the print follows the state, not the text around it; a used "yes" is known also when it came from the wizard', () => {
    const request = { what: 'setup', admin: ADMIN, account: '' }, one = { request, plan: 'a' }, two = { request, plan: null }; assert.notEqual(printOf(one), printOf(two)); assert.match(printOf(one), /^[0-9a-f]{8}$/);
    const c = (id, body, more = {}) => ({ id, body, user: OWNER, created_at: 'a', updated_at: 'a', performed_via_github_app: null, ...more }), bot = (id, state) => c(id, `${stateLine(state)}[${'0'.repeat(8)}]`, { user: BOT });
    const yes = c(2, `ano\n[${printOf(one)}]`, VIA), all = [bot(1, one), yes]; assert.equal(printOf(stateOf(all)), printOf(one)); assert.equal(answerOf(all, yes, ['owner']).word, 'yes'); assert.equal(answerOf([bot(1, one), c(2, `ano\n[${'0'.repeat(8)}]`, VIA)], c(2, `ano\n[${'0'.repeat(8)}]`), ['owner']), null);
    assert.equal(isSpent([...all, bot(3, two)], yes, ['owner']), true); const wrong = c(2, `ano\n[${printOf(two)}]`, VIA); assert.equal(isSpent([bot(1, one), wrong, bot(3, two)], wrong, ['owner']), false);
  });
});

describe('review of T133', () => {
  const NOTHING = /does not have its first version yet[^]*Nothing was made/;
  test('no first version of the app: nothing is made in Cloudflare, not in the plan and not behind a "yes"; once it is there, the same task goes on', async () => {
    const s = await ready(); delete s.files.main['wrangler.toml']; const keys = s.keys; s.keys = {}; await s.hand(APP); assert.match(s.last(), NOTHING, 'before any key is asked for'); s.keys = keys;
    await s.say('yes'); assert.match(s.last(), NOTHING); assert.deepEqual([s.cf.changed(), s.cf.log], [[], []], 'Cloudflare is not even asked');
    s.files.main['wrangler.toml'] = TOML; await wizard(s); assert.match(s.last(), /The plan/); delete s.files.main['wrangler.toml']; await wizard(s); assert.match(s.last(), NOTHING, 'gone after the plan'); assert.deepEqual(s.cf.changed(), []);
    s.files.main['wrangler.toml'] = TOML; await wizard(s); assert.equal((await wizard(s)).code, 0); assert.match(s.files.main['wrangler.toml'], /d1_databases/);
  });
  test('GitHub does not say whether the file is there: nothing is made', async () => {
    const s = await ready(), gh = { call: async () => { throw Object.assign(new Error('x'), { status: 500 }); } }; await assert.rejects(hasFile(gh, 'main')); assert.equal(await hasFile({ call: async () => ({}) }, 'main'), true); assert.deepEqual(s.cf.changed(), []);
  });
  test('CH31, CH32: a wrong second key is said in the plan of the desk with the page to make it again; what Cloudflare answered is in the record of the run, not in the task, and does not change the plan', async () => {
    const start = async (s, next = 'next: app\n') => { s.files.main['wrangler.toml'] = TOML; const n = s.issue(`what: setup\n${next}admin: ${ADMIN}`); return { n, r: await s.label(n) }; }, KEY = TOKEN;
    const s = project({ keys: { [SETUP_KEY]: KEY, TEAMWAIN_DEPLOY_KEY: KEY } }), bad = await start(s); assert.match(s.last(), /The second key may do much more[^]*name=Teamwain%3A%20deploys%20the%20apps/); assert.match(bad.r.out, /office: the second key: the same as the key of the setup/); assert.deepEqual(s.cf.changed(), []);
    s.keys.TEAMWAIN_DEPLOY_KEY = 'made-up-deploy-key-0123456789'; const good = await s.say('yes'); assert.match(s.last(), /The plan, nothing has changed yet/); assert.match(good.out, /the second key: \/access\/organizations HTTP 403 \(10000\)/); for (const c of s.issues.get(bad.n).comments) assert.doesNotMatch(c.body, /HTTP \d|\/access\/\w+|verify/);
    s.cf.people.get(s.keys.TEAMWAIN_DEPLOY_KEY).odd = { '/tokens': 401, '/access/organizations': 401 }; assert.equal((await s.say('yes')).code, 0, s.last()); assert.equal(s.cf.deployed.length, 4, 'another number in the record is not another plan');
    const alone = project({ keys: { [SETUP_KEY]: KEY, TEAMWAIN_DEPLOY_KEY: KEY } }); await start(alone, ''); assert.match(alone.last(), /The plan, nothing has changed yet/, 'the desk alone does not need it');
  });
  test('the advice to delete the first key: at once for the desk alone, at the end of the app when it follows', async () => {
    const alone = project(); await alone.label(alone.issue(`what: setup\nadmin: ${ADMIN}`)); await wizard(alone); assert.match(alone.last(), /Now delete the key/);
    const s = project(); s.files.main['wrangler.toml'] = TOML; const n = s.issue(`what: setup\nnext: app\nadmin: ${ADMIN}`); await s.label(n); await wizard(s); assert.equal(s.issues.get(n).state, 'closed'); assert.doesNotMatch(s.last(), /delete the key\*\*/); assert.match(s.last(), /Keep the first key for now/);
    const read = (text) => JSON.parse(Buffer.from(/^<!-- teamwain-office v1 (\S+) -->/.exec(text)[1], 'base64url')); assert.equal(read(s.last()).done, true);
    await s.label(s.issue(`what: app\nadmin: ${ADMIN}\nname: stock\ntitle: Stock`)); assert.equal(read(s.last()).done, undefined); await wizard(s); assert.match(s.last(), /Now delete the key[^]*dash\.cloudflare\.com\/profile\/api-tokens\)/); assert.equal(read(s.last()).done, true); assert.ok(s.noted().startsWith(NOTE_MARK));
  });
  test('a key of no account asks for a new key, not for a number, and goes on by the label', async () => {
    const s = project({ cf: fakeCloudflare({ accounts: [] }) }); await s.hand(SETUP); assert.match(s.last(), /does not belong to any Cloudflare account[^]*name=Teamwain%20setup[^]*`teamwain:office`/); assert.doesNotMatch(s.last(), /field "account"|corrected value/);
  });
});

describe('the change with the database', () => {
  const made = async (before = () => {}) => { const s = await ready(); s.files.main['wrangler.toml'] = TOML; s.guarded = 409; before(s); await s.hand(APP); await s.say('yes'); return s; };
  test('a block that is there is never written over; the same number needs nothing; a file that is gone says what to do', async () => {
    const other = await made((s) => { s.files.main['wrangler.toml'] = `${TOML}\n[[ d1_databases ]] # ours\nbinding = "DB"\n`; }); assert.match(other.noted(), /Another database is written[^]*```\n\[\[d1_databases\]\]/); assert.deepEqual([Object.keys(other.files), other.pulls], [['main'], []]);
    const none = { repo: REPO, call: async (m, path) => { if (path.startsWith('/git/ref/')) return { object: { sha: 'x' } }; assert.equal(m, 'GET'); throw Object.assign(new Error('no'), { status: 404 }); } }; assert.deepEqual(await recordDatabase(none, { base: 'main', name: 'stock', id: '11111111-1111-4111-8111-111111111111' }, {}), { word: 'noFile' });
    const s = await made(), [{ head }] = s.pulls; s.files.main = s.files[head]; await s.hand(APP); await s.say('yes'); assert.match(s.noted(), /in the project already/); assert.equal(s.pulls.length, 1);
    const noted = await made((x) => { x.files.main['wrangler.toml'] = `# d1_databases belong here\r\n${TOML.replaceAll('\n', '\r\n')}`; }); assert.equal(noted.pulls.length, 1, 'a note is no block'); assert.doesNotMatch(noted.files[noted.pulls[0].head]['wrangler.toml'], /[^\r]\n/);
  });
  test('run again: the same change, no second one; a branch with something else is left alone', async () => {
    const s = await made(), [{ head }] = s.pulls; await s.hand(APP); await s.say('yes'); assert.equal(s.pulls.length, 1); assert.ok(s.noted().includes(s.pulls[0].html_url));
    s.pulls[0].state = 'closed'; s.files[head]['wrangler.toml'] = 'mine'; await s.hand(APP); await s.say('yes'); assert.ok(s.noted().includes(`\`${head}\``)); assert.deepEqual([s.files[head]['wrangler.toml'], s.pulls.length], ['mine', 1]);
  });
  test('a project that does not let its runs open a change gets one link; when it may not write, it says why and gives the block', async () => {
    const s = await made((x) => { x.prs = false; }); assert.match(s.noted(), /compare\/main\.\.\.teamwain\/office-d1-[0-9a-f]{8}\?expand=1/); assert.equal(s.record.code, 0);
    const closed = await made((x) => { x.writes = false; }); assert.equal(closed.record.code, 1); assert.match(closed.noted(), /rules of the project[^]*actions\/runs\/7[^]*database_id/);
  });
  test('a branch the rules refuse is not a branch that is taken: the block to put in by hand comes', async () => {
    const s = await made((x) => { x.rules = true; }); assert.equal(s.record.code, 1); assert.match(s.noted(), /rules of the project[^]*actions\/runs\/7[^]*database_id/); assert.doesNotMatch(s.noted(), /something else in the branch/); assert.deepEqual([Object.keys(s.files), s.pulls], [['main'], []]);
    await s.hand(APP); assert.match((await s.say('yes')).out, /not opened \(HTTP 422\)/, 'the record of the run names the refusal');
  });
  test('a branch with one more changed file opens nothing, whether the block is in it or not', async () => {
    for (const block of [true, false]) {
      const s = await made(), [{ head }] = s.pulls; s.pulls[0].state = 'closed'; s.files[head]['src/more.js'] = 'mine'; if (!block) s.files[head]['wrangler.toml'] = TOML; const before = { ...s.files[head] };
      await s.hand(APP); await s.say('yes'); assert.match(s.noted(), /something else in the branch/); assert.ok(s.noted().includes(`\`${head}\``)); assert.deepEqual([s.files[head], s.pulls.length], [before, 1]);
      delete s.files[head]['src/more.js']; await s.hand(APP); await s.say('yes'); assert.equal(s.pulls.length, 2, 'without the other file it goes on');
    }
  });
  test('also after a first deploy that failed: the database is there', async () => { const s = await made((x) => { x.cf.people.get(DEPLOY).id = 'other'; }); assert.equal(s.pulls.length, 1);
    const free = await made((x) => { x.guarded = false; x.cf.apart = true; }); assert.match(free.files.main['wrangler.toml'], /d1_databases/); assert.match(free.noted(), /The rest did not work out/); assert.doesNotMatch(free.noted(), /do not have to do anything/);
    await free.hand(APP); await free.say('yes'); assert.match(free.noted(), /The rest did not work out/, 'and after the second failure too'); assert.doesNotMatch(free.noted(), /nothing more is needed/);
  });
  test('only the known shapes get from one job to the other, and never into the default branch', async () => {
    const id = '11111111-1111-4111-8111-111111111111', good = { issue: 3, name: 'stock', id, running: true }; assert.deepEqual(takeOver(handOver(good)), good);
    for (const bad of ['', '{', 'null', handOver({ ...good, issue: 0 }), handOver({ ...good, issue: '3' }), handOver({ ...good, name: 'a"\nb' }), handOver({ ...good, id: `${id}"` })]) assert.equal(takeOver(bad), null, bad);
    const calls = [], gh = { repo: REPO, call: async (...a) => { calls.push(a); } }; await assert.rejects(recordDatabase(gh, { base: branchOf(id), name: 'stock', id }, {})); await assert.rejects(recordDatabase(gh, { base: 'main?x', name: 'stock', id }, {})); assert.deepEqual(calls, []);
    const s = project(); assert.equal(await run({ argv: ['--record'], env: {}, out: () => {} }), 2); assert.equal(s.pulls.length, 0);
  });
});
