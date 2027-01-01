// T201 (#1412): the trial of an app: made, finished, put out and removed. OFFLINE: a made-up Cloudflare, invented names only.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readCard, cardWords } from '#core/security/internal-guard.mjs';
import { main } from '#bin/commands/office.mjs';
import { commandsOf, fieldsOf, requestOf, texts } from '../actions.mjs';
import { saidBy } from '../command.mjs';
import { removalOf, TRIALS_ON } from '../trial.mjs';
import { ADMIN, COMMIT, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';
import { withDelete } from './fake-delete.mjs';

const BRANCH = 'teamwain/zkouska', NAME = 'stock-zkouska';
const office = async (cf, line, { lang = 'en', env = { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY }, trials = true } = {}) => {
  const said = [], code = await main([...line.match(/"[^"]*"|\S+/g).map((w) => w.replaceAll('"', '')), '--lang', lang], { env, write: (l) => said.push(l), deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {}, ...(trials === null ? {} : { trials }) } }), text = said.join('\n');
  for (const key of [TOKEN, DEPLOY]) assert.ok(!text.includes(key)); assert.doesNotMatch(text, /undefined|null|\{\w+\}|\[object/);
  return { code, text };
};
const github = { 'acme/stock': { id: 7, owner: { id: 9, login: 'acme' }, name: 'stock' }, [`acme/stock/branches/${encodeURIComponent(BRANCH)}`]: { name: BRANCH } };
const APP = `app --name stock --title Stock --admin ${ADMIN} --data --project acme/stock --yes`, TRIAL = 'trial --app stock';
/** A company with one live app; its database holds something. */
async function company(options) {
  const cf = withDelete(fakeCloudflare({ github, ...options }));
  assert.equal((await office(cf, `setup --admin ${ADMIN} --yes`)).code, 0); assert.equal((await office(cf, APP)).code, 0);
  cf.live = cf.d1.find((d) => d.name === 'stock').uuid; cf.sql(cf.live).exec('CREATE TABLE goods (a)'); cf.full.add('stock');
  cf.log.length = 0; cf.started.length = 0; cf.branches.length = 0; return cf;
}
const list = (cf, sql) => cf.sql(cf.d1.find((d) => d.name === 'people').uuid).prepare(sql).all().map((r) => ({ ...r }));
const named = (cf, name) => cf.workers.find((w) => w.name === name), linkOf = (cf, name) => cf.builds.get(named(cf, name).id);
const state = (cf) => JSON.stringify([cf.workers, cf.apps, cf.d1, cf.policies, list(cf, 'SELECT * FROM apps ORDER BY aud'), list(cf, 'SELECT * FROM trials')]);

describe('office trial', () => {
  test('a second app with its own lock and its own empty database, from the branch of the trials, with nothing of the company', async () => {
    const cf = await company(), { code, text } = await office(cf, `${TRIAL} --yes`); assert.equal(code, 0, text);
    const base = cf.d1.find((d) => d.name === NAME).uuid, link = linkOf(cf, NAME), { value } = link.production_settings.environment_variables.TEAMWAIN_CARD, lock = cf.apps.find((a) => a.destinations[0].worker_id === named(cf, NAME).id);
    const card = readCard(['--app', '.', '--out', 'x', ...cardWords(value)]);
    assert.deepEqual([card.name, card.trial, card.branch, card.d1, card['live-d1'], card.r2, card.watch, card.aud], [NAME, 'stock', BRANCH, [base], [cf.live], [], undefined, lock.aud]);
    assert.deepEqual([link.git_repository.repo_id, link.git_repository.repo_name, link.git_repository.branch, link.previews_enabled], ['7', 'stock', BRANCH, false]);
    assert.deepEqual([cf.started, cf.branches], [[NAME], [BRANCH]]);
    assert.deepEqual(lock.policies.map((p) => cf.policies.find((x) => x.id === p.id).name), ['Teamwain: people of the company'], 'the machine of the watcher does not get in');
    assert.deepEqual(list(cf, 'SELECT name, worker, d1 FROM trials'), [{ name: NAME, worker: named(cf, NAME).id, d1: base }]);
    assert.deepEqual(list(cf, `SELECT aud FROM databases WHERE id = '${base}' UNION SELECT aud FROM cards WHERE aud = '${lock.aud}' UNION SELECT aud FROM grants WHERE aud = '${lock.aud}'`), [], 'no copies, no card, no access');
    assert.match(text, /Stock \(trial\): https:\/\/stock-zkouska\.acme\.workers\.dev[^]*Administrators, the owner[^]*trial --remove stock-zkouska --yes/);
    assert.equal(linkOf(cf, 'stock').git_repository.branch, 'main');
  });
  test('only a plan without --yes', async () => {
    const cf = await company(), before = state(cf), { code, text } = await office(cf, TRIAL);
    assert.equal(code, 0, text); assert.deepEqual(cf.changed(), []); assert.equal(state(cf), before); assert.match(text, /Worker stock-zkouska: would be made[^]*D1 stock-zkouska: would be made[^]*branch teamwain\/zkouska would be connected[^]*only a plan/);
  });
  test('again: nothing is made twice; stopped anywhere it is finished by the same command', async () => {
    const cf = await company(); await office(cf, `${TRIAL} --yes`); cf.full.add(NAME); const before = state(cf);
    assert.equal((await office(cf, `${TRIAL} --yes`)).code, 0); assert.equal(state(cf), before);
    for (const stop of [/^POST \/d1\/database$/, /^POST \/access\/apps$/, /^POST \/builds\/workers$/, /^POST \/builds\/workers\/\w+\/builds$/]) {
      const one = await company(); one.refuse = (m, p) => stop.test(`${m} ${p}`); await office(one, `${TRIAL} --yes`); one.refuse = null;
      const { code, text } = await office(one, `${TRIAL} --yes`); assert.equal(code, 0, `${stop} ${text}`);
      assert.deepEqual([one.workers, one.d1].map((l) => l.filter((x) => x.name === NAME).length), [1, 1], String(stop)); assert.equal(one.apps.filter((a) => a.name.includes(NAME)).length, 1); assert.equal(list(one, 'SELECT aud FROM trials').length, 1); assert.deepEqual(one.started.slice(-1), [NAME]);
    }
  });
  test('without the branch it is ready and says what to do', async () => {
    const cf = await company({ github: { 'acme/stock': github['acme/stock'] } }), { code, text } = await office(cf, `${TRIAL} --yes`);
    assert.equal(code, 0, text); assert.deepEqual(cf.started, []); assert.equal(linkOf(cf, NAME).git_repository.branch, BRANCH); assert.match(text, /branch teamwain\/zkouska was not found in the project acme\/stock/);
  });
  test('something of the same name is never taken: a database with data or of the live app, a program of somebody else', async () => {
    const full = await company(); full.d1.push({ name: NAME, uuid: '33333333-3333-4333-8333-333333333333' }); full.sql('33333333-3333-4333-8333-333333333333').exec('CREATE TABLE x (a)');
    const live = await company(); live.d1.find((d) => d.uuid === live.live).name = NAME; live.sql(live.live).exec('DROP TABLE goods');
    const other = await company(); other.d1.push({ name: NAME, uuid: '33333333-3333-4333-8333-333333333333' }); other.workers.push({ name: 'web', id: '9'.repeat(32) }); other.bound.set('web', ['33333333-3333-4333-8333-333333333333']);
    const program = await company(); program.workers.push({ name: NAME, id: '9'.repeat(32) }); program.full.add(NAME);
    for (const [cf, what] of [[full, /D1 stock-zkouska: there is something/], [live, /D1 stock-zkouska: there is something/], [other, /D1 stock-zkouska: there is something/], [program, /Worker stock-zkouska: there is something/]]) { const before = state(cf), { code, text } = await office(cf, `${TRIAL} --yes`); assert.equal(code, 1); assert.match(text, what); assert.equal(state(cf), before); }
  });
  test('what has no trial: an unknown app, a trial, the desk, an app without a project, a project of somebody else', async () => {
    const cf = await company(); await office(cf, `app --name hand --title Hand --admin ${ADMIN} --yes`); await office(cf, `${TRIAL} --yes`); cf.log.length = 0;
    for (const [line, why] of [['trial --app nothing', /does not know the app/], [`trial --app ${NAME}`, /is a trial, not a live app/], ['trial --app company-desk', /does not know the app/], ['trial --app hand', /not connected to a project/], [`${TRIAL} --project acme/other`, /acme\/stock/], [`trial --app ${'x'.repeat(45)}`, /cannot be a part/], [`app --name ${NAME} --title Other --admin ${ADMIN}`, /is a trial/]]) { const { code, text } = await office(cf, `${line} --yes`); assert.equal(code, 1, line); assert.match(text, why, line); }
    for (const line of ['trial', `${TRIAL} --remove ${NAME}`, 'app --app stock', `refresh --remove ${NAME}`]) assert.equal((await office(cf, line)).code, 2, line);
    assert.deepEqual(cf.changed(), []);
  });
  test('what could never be put out or would build unapproved branches of the live app stops before the first change', async () => {
    for (const [spoil, why] of [[(l) => { l.production_settings.environment_variables.TEAMWAIN_CARD.value += ' --d1 44444444-4444-4444-8444-444444444444'; }, /works with more databases/], [(l) => { l.previews_enabled = true; }, /builds of branches nobody approved/]]) { const cf = await company(); spoil(linkOf(cf, 'stock')); const before = state(cf), { code, text } = await office(cf, `${TRIAL} --yes`); assert.equal(code, 1); assert.match(text, why); assert.equal(state(cf), before); }
  });
  test('a project that could not be connected is not said to work; the branch to choose by hand is', async () => {
    const cf = await company(); cf.refuse = (m, p) => `${m} ${p}` === 'POST /builds/workers'; const { text } = await office(cf, `${TRIAL} --yes`); assert.match(text, /not connected to it[^]*set teamwain\/zkouska as the production branch[^]*Build command empty[^]*build cache off/); assert.doesNotMatch(text, /✅/); cf.refuse = null;
    await office(cf, `${TRIAL} --yes`); linkOf(cf, NAME).git_repository.branch = 'main'; assert.match((await office(cf, `${TRIAL} --yes`)).text, /connected to the branch main in Cloudflare, but teamwain\/zkouska belongs there/);
  });
  test('--dry is a plan, also beside --yes', async () => { const cf = await company(); assert.equal((await office(cf, `${TRIAL} --dry --yes`)).code, 0); assert.deepEqual(cf.changed(), []); });
  test('switched off, as it is given out: a sentence and nothing made, not even a question to Cloudflare; the plan and the removal work', async () => {
    assert.equal(TRIALS_ON, false, 'switch it on only after it was tried on a practice account what Cloudflare runs before our check');
    const cf = await company(), before = state(cf), off = await office(cf, `${TRIAL} --yes`, { trials: null }); assert.equal(off.code, 1); assert.match(off.text, /switched off for now[^]*Nothing was made/); assert.deepEqual(cf.log, []); assert.equal(state(cf), before);
    for (const line of [`${TRIAL} --dry`, `${TRIAL} --dry --yes`, TRIAL]) { const { code, text } = await office(cf, line, { trials: null }); assert.equal(code, 0, text); assert.match(text, /would be made[^]*switched off for now/); assert.doesNotMatch(text, /Run the same command/); } assert.equal(state(cf), before); assert.deepEqual(cf.changed(), []);
    await office(cf, `${TRIAL} --yes`); assert.equal((await office(cf, `trial --remove ${NAME} --yes`, { trials: null })).code, 0); assert.equal(state(cf), before);
  });
  test('a trial connected by hand never keeps its build command, when made again and when renewed; a live app keeps its own', async () => {
    const at = (cf, name) => { const { build_command, build_caching_enabled } = linkOf(cf, name).production_settings; return [build_command, build_caching_enabled]; }, byHand = (cf, name) => Object.assign(linkOf(cf, name).production_settings, { build_command: 'npm run build', build_caching_enabled: true });
    for (const line of [`${TRIAL} --yes`, 'refresh --yes', `refresh --commit ${'e'.repeat(40)} --yes`]) {
      const cf = await company(); await office(cf, `${TRIAL} --yes`); byHand(cf, NAME); byHand(cf, 'stock'); cf.log.length = 0; cf.started.length = 0;
      const { code, text } = await office(cf, line), tag = named(cf, NAME).id; assert.equal(code, 0, text); assert.deepEqual(at(cf, NAME), ['', false], line); assert.equal(at(cf, 'stock')[0], 'npm run build', line); assert.ok(cf.started.includes(NAME));
      assert.ok(cf.log.indexOf(`PATCH /builds/workers/${tag}`) >= 0 && cf.log.indexOf(`PATCH /builds/workers/${tag}`) < cf.log.indexOf(`POST /builds/workers/${tag}/builds`), 'emptied before the build starts');
      byHand(cf, NAME); cf.started.length = 0; cf.refuse = (m, p) => `${m} ${p}` === `PATCH /builds/workers/${tag}`; await office(cf, line); assert.ok(!cf.started.includes(NAME), 'not emptied = not started');
    }
  });
  test('a trial that cannot be put out does not spoil the renewal of the live apps', async () => { const cf = await company(); await office(cf, `${TRIAL} --yes`); const tag = named(cf, NAME).id; cf.refuse = (m, p) => p === `/builds/workers/${tag}/builds`; const { code, text } = await office(cf, 'refresh --yes'); assert.equal(code, 0, text); assert.match(text, /Stock \(trial\)/); assert.doesNotMatch(text, /refused the key/); });
  test('an office from before has to be renewed first', async () => { const cf = await company(); list(cf, 'SELECT 1'); cf.sql(cf.d1.find((d) => d.name === 'people').uuid).exec('DROP TABLE trials'); assert.match((await office(cf, `${TRIAL} --yes`)).text, /older and does not know trials/); assert.equal((await office(cf, `refresh --yes`)).code, 0); assert.deepEqual(cf.workers.some((w) => w.name === NAME), false); });
  test('after a new version the trial is put out again too, still without the watcher', async () => {
    const cf = await company(); await office(cf, `${TRIAL} --yes`); cf.started.length = 0; cf.branches.length = 0;
    const next = 'e'.repeat(40), { code, text } = await office(cf, `refresh --commit ${next} --yes`); assert.equal(code, 0, text); assert.deepEqual([cf.started, cf.branches], [['stock', NAME], ['main', BRANCH]]);
    const { deploy_command: line, environment_variables: vars } = linkOf(cf, NAME).production_settings; assert.ok(line.startsWith(`V=${next}`) && !line.includes(COMMIT)); assert.equal(saidBy(line, vars.TEAMWAIN_CARD.value).watch, '');
  });
  test('a renewal puts back what keeps an unapproved change from running before our check, also when a hand has taken it away', async () => {
    const cf = await company(); await office(cf, `${TRIAL} --yes`); const link = linkOf(cf, NAME), live = linkOf(cf, 'stock'); for (const l of [link, live]) { delete l.production_settings.environment_variables.SKIP_DEPENDENCY_INSTALL; l.previews_enabled = true; l.production_settings.build_command = 'npm ci'; }
    assert.equal((await office(cf, `refresh --commit ${'e'.repeat(40)} --yes`)).code, 0); const now = linkOf(cf, NAME); assert.deepEqual([now.production_settings.environment_variables.SKIP_DEPENDENCY_INSTALL?.value, now.previews_enabled, now.production_settings.build_command], ['1', false, '']);
    assert.deepEqual([linkOf(cf, 'stock').previews_enabled, linkOf(cf, 'stock').production_settings.build_command], [true, 'npm ci'], 'what the company has set at its live app stays');
  });
});

describe('office trial --remove', () => {
  const REMOVE = `trial --remove ${NAME}`;
  test('its database, its program and its lock go, in this order; the live app stays whole', async () => {
    const cf = await company(), before = state(cf); await office(cf, `${TRIAL} --yes`); cf.sql(cf.d1.find((d) => d.name === NAME).uuid).exec('CREATE TABLE made_up (a)');
    const made = state(cf); cf.log.length = 0; const plan = await office(cf, REMOVE); assert.equal(plan.code, 0); assert.match(plan.text, /D1 stock-zkouska: would be deleted/); assert.equal(state(cf), made); assert.deepEqual(cf.changed(), []);
    const { code, text } = await office(cf, `${REMOVE} --yes`); assert.equal(code, 0, text); assert.equal(state(cf), before); assert.deepEqual(cf.changed().filter((l) => l.startsWith('DELETE')).map((l) => l.split('/').slice(1, 3).join('/')), ['d1/database', 'workers/workers', 'access/apps']);
    assert.match(cf.changed()[0], /^PATCH \/builds\/workers\//, 'a change sent at this moment does not make it again');
    assert.deepEqual(list(cf, "SELECT action, app FROM history WHERE action LIKE '%-trial' ORDER BY id"), [{ action: 'add-trial', app: 'Stock (trial)' }, { action: 'remove-trial', app: 'Stock (trial)' }]);
    assert.match((await office(cf, `${REMOVE} --yes`)).text, /is not a trial we made/); assert.equal((await office(cf, `${TRIAL} --yes`)).code, 0, 'and it can be made again');
  });
  test('the name of the live app, of another app or of anything outside the list deletes nothing', async () => {
    const cf = await company(); await office(cf, `${TRIAL} --yes`); cf.workers.push({ name: 'web-zkouska', id: '9'.repeat(32) }); cf.d1.push({ name: 'web-zkouska', uuid: '33333333-3333-4333-8333-333333333333' }); const before = state(cf);
    for (const name of ['stock', 'web', 'web-zkouska', 'people', 'company-desk', 'STOCK-ZKOUSKA', '%', '""']) { const { code, text } = await office(cf, `trial --remove ${name} --yes`); assert.equal(code, 1, name); assert.match(text, /is not a trial we made/); }
    assert.equal(state(cf), before); assert.deepEqual(cf.gone, []);
  });
  test('a renamed program, a database the live app or anybody else works with, a lock of more programs: nothing is deleted', async () => {
    const set = (cf, sql) => cf.sql(cf.d1.find((d) => d.name === 'people').uuid).exec(sql), base = (cf) => cf.d1.find((d) => d.name === NAME).uuid;
    const cases = {
      'the live database in the row': (cf) => set(cf, `UPDATE trials SET d1 = '${cf.live}'`), 'the database of the office in the row': (cf) => set(cf, `UPDATE trials SET d1 = '${cf.d1.find((d) => d.name === 'people').uuid}'`),
      'the live program in the row': (cf) => set(cf, `UPDATE trials SET worker = '${named(cf, 'stock').id}'`), 'the program was renamed': (cf) => { named(cf, NAME).name = 'stock-new'; },
      'somebody gave its database to the live app': (cf) => { linkOf(cf, 'stock').production_settings.environment_variables.TEAMWAIN_CARD.value += ` --d1 ${base(cf)}`; }, 'the card of the live app cannot be read': (cf) => { linkOf(cf, 'stock').production_settings.environment_variables.TEAMWAIN_CARD.is_secret = true; },
      'somebody gave its database to a program without a project': (cf) => { cf.workers.push({ name: 'web', id: '9'.repeat(32) }); cf.bound.set('web', [base(cf)]); },
      'its lock stands in front of the live app too': (cf) => { cf.apps.find((a) => a.name.includes(NAME)).destinations.push({ type: 'worker', worker_id: named(cf, 'stock').id }); },
    };
    for (const [what, spoil] of Object.entries(cases)) { const cf = await company(); await office(cf, `${TRIAL} --yes`); spoil(cf); cf.log.length = 0; const before = state(cf), { code, text } = await office(cf, `${REMOVE} --yes`); assert.equal(code, 1, what); assert.match(text, /Nothing was (?:deleted|changed)/, what); assert.equal(state(cf), before, what); assert.deepEqual(cf.changed(), [], what); }
  });
  test('a deploy that ran at the same moment brought the program back: it is said and the trial stays in the list', async () => {
    const cf = await company(); await office(cf, `${TRIAL} --yes`); const known = cf.fetchImpl; cf.fetchImpl = async (href, init) => { const res = await known(href, init); if (init?.method === 'DELETE' && href.includes('/access/apps/')) cf.workers.push({ name: NAME, id: '8'.repeat(32) }); return res; };
    const { code, text } = await office(cf, `${REMOVE} --yes`); assert.equal(code, 1); assert.match(text, /has no lock now[^]*do not delete one of somebody else/); assert.equal(list(cf, 'SELECT aud FROM trials').length, 1); cf.workers.pop(); assert.equal((await office(cf, `${REMOVE} --yes`)).code, 0);
  });
  test('its program was deleted by hand and somebody else took the name: the rest of the trial goes, the other program stays and nobody is told to delete it', async () => {
    const cf = await company(), before = JSON.parse(state(cf)); await office(cf, `${TRIAL} --yes`); cf.workers.splice(cf.workers.indexOf(named(cf, NAME)), 1); cf.workers.push({ name: NAME, id: '8'.repeat(32) }); before[0].push({ name: NAME, id: '8'.repeat(32) }); const made = state(cf);
    const plan = await office(cf, REMOVE); assert.equal(plan.code, 0); assert.match(plan.text, /has another number/); assert.doesNotMatch(plan.text, /Worker stock-zkouska/); assert.equal(state(cf), made);
    const { code, text } = await office(cf, `${REMOVE} --yes`); assert.equal(code, 0, text); assert.match(text, /has another number[^]*is not ours/); assert.doesNotMatch(text, /[Dd]elete it/); assert.deepEqual(JSON.parse(state(cf)), before);
  });
  test('stopped halfway it is finished by the same command; half gone, it has to be removed before it is made again', async () => {
    for (const stop of [/^DELETE \/workers/, /^DELETE \/access/, /^DELETE \/d1/]) {
      const cf = await company(), before = state(cf); await office(cf, `${TRIAL} --yes`); cf.refuse = (m, p) => stop.test(`${m} ${p}`); assert.equal((await office(cf, `${REMOVE} --yes`)).code, 1); cf.refuse = null;
      if (!stop.test('DELETE /d1')) { const { code, text } = await office(cf, `${TRIAL} --yes`); assert.equal(code, 1); assert.match(text, /First remove it/); }
      const { code, text } = await office(cf, `${REMOVE} --yes`); assert.equal(code, 0, text); assert.equal(state(cf), before, String(stop));
    }
  });
});

test('from a task on GitHub: `what: trial`, only for the app of this very project', () => {
  const { request } = requestOf(fieldsOf(`what: trial\nadmin: ${ADMIN}\nname: stock`), { trials: true }); assert.deepEqual(request, { what: 'trial', name: 'stock', admin: ADMIN, account: '' });
  assert.deepEqual(commandsOf(request, { repo: 'acme/stock', lang: 'cs' }), [['trial', '--app=stock', `--admin=${ADMIN}`, '--project=acme/stock', '--lang=cs']]);
  const { problem, ...none } = requestOf(fieldsOf(`what: trial\nadmin: ${ADMIN}\nname: stock`)); assert.deepEqual([problem, none], ['trialOff', {}]); assert.match(texts({ repo: 'acme/stock', lang: 'en' }).problem(problem), /^Making trials is switched off for now[^]*Nothing was made\.$/);
  for (const lang of ['cs', 'en', 'de']) { const words = texts({ repo: 'acme/stock', lang }), all = [words.title(request), words.opened(request), words.plan(request, [['wouldTrial', { repo: 'acme/stock', branch: BRANCH }]]), words.done([['trial', { title: 'Stock', url: 'https://x.example/' }], ['trialRemove', removalOf(NAME)]])].join('\n'); assert.ok(all.includes('remove a trial') && all.includes(NAME), 'who made it by a task learns how to remove it'); assert.doesNotMatch(all, /office\.\w+\.trial|undefined|\{\w+\}/, lang); }
});
