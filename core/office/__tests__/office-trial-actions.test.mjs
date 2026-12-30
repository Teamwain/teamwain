// T245 (#1541): a trial of an app made and removed from the page of a project: the form, the plan, the "yes". OFFLINE: a made-up GitHub and a made-up Cloudflare, invented names only.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { CHOICES, commandsOf, fieldsOf, requestOf, texts } from '../actions.mjs';
import { endTrial } from '../trial.mjs';
import { cloudflare } from '../cloudflare.mjs';
import { ALL_WORDS, LANGS } from '../words.mjs';
import { ACCOUNT, ADMIN, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';
import { APP, ready, REPO, STRANGER } from './fake-project.mjs';
import { withDelete } from './fake-delete.mjs';

const NAME = 'stock-zkouska', START = { what: 'trial of an app', admin: ADMIN, name: 'stock' }, END = { what: 'remove a trial', admin: ADMIN, name: NAME };
/** A company with one live app that holds something. */
async function company() {
  const s = await ready({ cf: withDelete(fakeCloudflare()) }); s.trials = true; // making trials is switched off for everybody else (T201)
  await s.hand(APP); assert.equal((await s.say('yes')).code, 0, s.last());
  s.live = s.cf.d1.find((d) => d.name === 'stock').uuid; s.cf.sql(s.live).exec('CREATE TABLE goods (a)'); s.cf.full.add('stock'); s.cf.log.length = 0; return s;
}
const list = (s, sql) => s.cf.sql(s.cf.d1.find((d) => d.name === 'people').uuid).prepare(sql).all().map((r) => ({ ...r }));
const state = (s) => JSON.stringify([s.cf.workers, s.cf.apps, s.cf.d1, s.cf.policies, list(s, 'SELECT * FROM apps ORDER BY aud'), list(s, 'SELECT * FROM trials')]);
/** What a plan or a result names, e.g. `D1 stock-zkouska`. */
const named = (text, how) => [...text.matchAll(new RegExp(`^(?:- )?[-+] (.+): ${how}$`, 'gm'))].map((m) => m[1]).sort();
const whatIs = (s) => [...s.cf.workers.map((w) => `Worker ${w.name}`), ...s.cf.d1.map((d) => `D1 ${d.name}`), ...s.cf.apps.map((a) => `Access "${a.name}"`)];
const differ = (a, b) => a.filter((x) => !b.includes(x)).sort();

describe('a trial from the page of the project', () => {
  test('made: a plan first, a stranger cannot agree to it, "yes" makes exactly what the plan named and says how to remove it', async () => {
    const s = await company(), before = whatIs(s); assert.equal((await s.hand(START)).code, 0, s.last());
    assert.deepEqual(s.cf.changed(), []); const plan = s.last(); assert.match(plan, /The plan, nothing has changed yet[^]*does not reach the data of the company[^]*Part of the address: `stock`[^]*\*\*yes\*\*/);
    assert.equal((await s.say('yes', { user: STRANGER })).last, 'check'); assert.deepEqual(s.cf.changed(), []);
    assert.equal((await s.say('yes')).code, 0, s.last()); assert.deepEqual(differ(whatIs(s), before), named(plan, 'would be made'));
    assert.match(s.last(), /https:\/\/stock-zkouska\.acme\.workers\.dev[^]*"remove a trial" \(Actions → Company desk → Run workflow\), with stock-zkouska in the field "name"/); assert.equal(s.issues.get(s.n).state, 'closed');
  });
  test('removed: the plan names exactly what then goes, nothing goes before "yes", the live app stays whole', async () => {
    const s = await company(), before = state(s); await s.hand(START); assert.equal((await s.say('yes')).code, 0, s.last()); const made = state(s), all = whatIs(s); s.cf.log.length = 0;
    assert.equal((await s.hand(END)).code, 0, s.last()); const plan = s.last(); assert.equal(s.issues.get(s.n).title, 'Removing a trial'); assert.match(plan, /cannot be brought back/); assert.equal(named(plan, 'would be deleted').length, 3);
    assert.equal((await s.say('yes', { user: STRANGER })).last, 'check'); assert.deepEqual([s.cf.changed(), state(s)], [[], made]);
    assert.equal((await s.say('yes')).code, 0, s.last()); assert.deepEqual(differ(all, whatIs(s)), named(plan, 'would be deleted')); assert.deepEqual(named(s.last(), 'deleted'), named(plan, 'would be deleted'));
    assert.equal(state(s), before); assert.ok(s.cf.d1.some((d) => d.uuid === s.live)); assert.match(s.last(), /The live app and its data were not touched/);
  });
  test('the name of a live app: refused before Cloudflare is asked about anything', async () => {
    const s = await company(); await s.hand(START); await s.say('yes'); const before = state(s); s.cf.log.length = 0;
    for (const name of ['stock', 'people', '', 'STOCK-ZKOUSKA', '%-zkouska', '-zkouska']) { const n = s.issue(`what: remove-trial\nadmin: ${ADMIN}\nname: ${name}`); await s.label(n); assert.match(s.last(n), /Only a trial can be removed[^]*name: vacations-zkouska/, name); assert.equal((await s.say('yes', { number: n })).last, 'check'); }
    assert.equal((await s.hand({ ...END, name: 'stock' })).code, 1); assert.deepEqual([s.cf.log, s.cf.gone, state(s)], [[], [], before]);
  });
  test('mutation: without that one condition the name of a live app would get as far as the command', async () => {
    const guard = "  if (what === 'remove-trial' && !(NAME.test(request.name) && request.name.endsWith(TRIAL_END))) return { problem: 'badTrial' };", url = new URL('../actions.mjs?without-the-guard', import.meta.url).href, source = readFileSync(new URL('../actions.mjs', import.meta.url), 'utf8'); assert.equal(source.split(guard).length, 2);
    const hooks = registerHooks({ load: (at, ctx, next) => (at === url ? { format: 'module', source: source.replace(guard, ''), shortCircuit: true } : next(at, ctx)) });
    try { const without = await import(url), live = { ...END, name: 'stock' }; assert.equal(requestOf(live).problem, 'badTrial'); assert.deepEqual(without.commandsOf(without.requestOf(live).request, { repo: REPO, lang: 'en' })[0].slice(0, 2), ['trial', '--remove=stock']); } finally { hooks.deregister(); }
  });
  test('a live app called like a trial, or a foreign program: the list of the trials decides, nothing is deleted and a "yes" does not help', async () => {
    const s = await company(); s.cf.workers.push({ name: 'web-zkouska', id: '9'.repeat(32) }); await s.hand({ ...APP, name: 'shop-zkouska', title: 'Shop' }); assert.equal((await s.say('yes')).code, 0, s.last()); const before = state(s); s.cf.log.length = 0;
    for (const name of ['web-zkouska', 'shop-zkouska']) { assert.equal((await s.hand({ ...END, name })).code, 1); assert.match(s.last(), /is not a trial we made[^]*Start it again/); await s.say('yes'); assert.match(s.last(), /is not a trial we made/); }
    assert.deepEqual([s.cf.changed(), s.cf.gone, state(s)], [[], [], before]);
  });
  test('something changed since the plan: the new plan is asked about; stopped halfway it never says that nothing was deleted', async () => {
    const s = await company(); await s.hand(START); await s.say('yes'); await s.hand(END); const lock = s.cf.apps.findIndex((a) => a.name.includes(NAME)), [kept] = s.cf.apps.splice(lock, 1); s.cf.log.length = 0;
    await s.say('yes'); assert.match(s.last(), /not the one you agreed to/); assert.deepEqual([s.cf.changed(), s.cf.gone], [[], []]); s.cf.apps.push(kept); await s.say('yes'); assert.match(s.last(), /not the one you agreed to/);
    const go = s.cf.fetchImpl; s.cf.fetchImpl = async (href, init) => { if (init?.method === 'DELETE' && href.includes('/workers/workers/')) throw new Error('no answer'); return go(href, init); };
    assert.equal((await s.say('yes')).code, 1); assert.match(s.last(), /D1 stock-zkouska: deleted[^]*stopped halfway/); assert.doesNotMatch(s.last(), /Nothing was deleted/);
    s.cf.fetchImpl = go; await s.say('yes'); assert.equal((await s.say('yes')).code, 0, s.last()); assert.equal(list(s, 'SELECT aud FROM trials').length, 0);
  });
  test('making is switched off: said before a plan, a plan from the time it was on makes nothing either; removing still works', async () => {
    const s = await company(); await s.hand(START); const before = state(s); s.trials = undefined; s.cf.log.length = 0; assert.equal((await s.say('yes')).code, 1); assert.match(s.last(), /switched off for now/); assert.deepEqual([s.cf.changed(), state(s)], [[], before]); s.cf.log.length = 0;
    const n = s.issue(`what: trial\nadmin: ${ADMIN}\nname: stock`); await s.label(n); assert.match(s.last(n), /switched off for now/); assert.deepEqual([s.cf.log, state(s)], [[], before]);
    s.trials = true; await s.hand(START); assert.equal((await s.say('yes')).code, 0, s.last()); s.trials = undefined; await s.hand(END); assert.equal((await s.say('yes')).code, 0, s.last()); assert.equal(state(s), before);
  });
  /** With a trial of the live app; `sql` writes into the list of the office. */
  const withTrial = async () => { const s = await company(); await s.hand(START); assert.equal((await s.say('yes')).code, 0, s.last()); s.stock = s.cf.workers.find((w) => w.name === 'stock'); s.link = s.cf.builds.get(s.stock.id); s.lock = s.cf.apps.find((a) => a.destinations.some((d) => d.worker_id === s.stock.id)); s.office = s.cf.sql(s.cf.d1.find((d) => d.name === 'people').uuid); s.cf.log.length = 0; return s; };
  const NOT_OURS = {
    'an app of another project': (s) => { s.link.git_repository.repo_name = 'other'; s.office.exec("UPDATE cards SET repo = 'acme/other'"); },
    'the same name at another owner': (s) => { s.link.git_repository.provider_account_name = 'evil'; },
    'the project was renamed, the card still has the old name': (s) => { s.link.git_repository.repo_name = 'stock-new'; },
    'not connected and the card says another project': (s) => { s.cf.builds.delete(s.stock.id); s.office.exec("UPDATE cards SET repo = 'acme/other'"); },
    'nobody knows the project': (s) => { s.cf.builds.delete(s.stock.id); s.office.exec("UPDATE cards SET repo = ''"); },
    'the live app is gone, with its card': (s) => { s.cf.builds.delete(s.stock.id); s.cf.apps.splice(s.cf.apps.indexOf(s.lock), 1); s.office.exec('DELETE FROM cards'); },
    'its lock protects a program of another project too': (s) => { const id = '9'.repeat(32); s.cf.workers.push({ name: 'web', id }); s.cf.builds.set(id, { ...structuredClone(s.link), git_repository: { ...s.link.git_repository, repo_name: 'web' } }); s.lock.destinations.push({ type: 'worker', worker_id: id }); },
  };
  for (const [what, spoil] of Object.entries(NOT_OURS)) test(`T251: ${what}: a task removes nothing, neither at the plan nor after a "yes"`, async () => {
    const s = await withTrial(); await s.hand(END); const plan = s.last(); assert.match(plan, /would be deleted/); spoil(s); const before = state(s);
    assert.equal((await s.say('yes')).code, 1); assert.match(s.last(), /does not belong to an app of this project, or we do not know[^]*Nothing was deleted[^]*Start it again/);
    assert.equal((await s.hand(END)).code, 1); assert.match(s.last(), /does not belong to an app of this project/); assert.deepEqual([s.cf.changed(), s.cf.gone, state(s)], [[], [], before]);
  });
  test('T251: its own app is known also by the card alone, by another size of letters and after its program was renamed', async () => {
    for (const change of [(s) => s.cf.builds.delete(s.stock.id), (s) => { s.link.git_repository.repo_name = 'Stock'; }, (s) => { s.stock.name = 'stock-two'; }]) { const s = await withTrial(); change(s); assert.equal((await s.hand(END)).code, 0, s.last()); assert.equal((await s.say('yes')).code, 0, s.last()); assert.equal(s.cf.gone.length, 3); }
  });
  test('T251 mutation: without the check the trial of another project would be deleted', async () => {
    const guard = "  if (repo !== undefined && !await ofProject(cf, { row, locks, repo, db: office.db })) throw new Stop('trialOtherRepo', { name });\n", url = new URL('../trial.mjs?without-the-project', import.meta.url).href, source = readFileSync(new URL('../trial.mjs', import.meta.url), 'utf8'); assert.equal(source.split(guard).length, 2);
    const hooks = registerHooks({ load: (at, ctx, next) => (at === url ? { format: 'module', source: source.replace(guard, ''), shortCircuit: true } : next(at, ctx)) });
    try {
      const s = await withTrial(), cf = cloudflare({ key: TOKEN, account: ACCOUNT, fetchImpl: s.cf.fetchImpl }), ask = [cf, { name: NAME, repo: 'acme/other' }, { log: () => {} }];
      for (const repo of ['acme/other', '']) await assert.rejects(endTrial(cf, { name: NAME, repo }, { log: () => {} }), { word: 'trialOtherRepo' }); assert.deepEqual(s.cf.gone, []);
      await (await import(url)).endTrial(...ask); assert.equal(s.cf.gone.length, 3);
    } finally { hooks.deregister(); }
  });
  test('T251: every choice of the form is named when nobody knows what was asked for, and nothing else is', () => {
    for (const lang of LANGS) { const { 'problem.badWhat': said } = JSON.parse(readFileSync(new URL(`../../../locales/${lang}/office.json`, import.meta.url), 'utf8')); assert.deepEqual([...said.matchAll(/([a-z-]+) \(/g)].map((m) => m[1]), Object.values(CHOICES), lang); }
  });
  test('the choice of the form and the line of a task are the same request and the same command', () => {
    const { request } = requestOf(END); assert.deepEqual(requestOf(fieldsOf(`what: remove-trial\nadmin: ${ADMIN}\nname: ${NAME}`)).request, request);
    assert.deepEqual(commandsOf(request, { repo: REPO, lang: 'cs' }), [['trial', `--remove=${NAME}`, `--admin=${ADMIN}`, `--project=${REPO}`, '--lang=cs']]);
  });
  test('every language says all of it', () => {
    for (const lang of LANGS) {
      const words = texts({ repo: REPO, lang }), { request } = requestOf(END), all = [words.title(request), words.opened(request), words.plan(request, [['wouldRemove', { what: `D1 ${NAME}` }]]), words.problem('badTrial'), words.failed([['trialOtherRepo', { name: NAME }], ['removed', { what: 'x' }], ['failed', { why: 'w' }]], 'https://x.example/'), words.done([['trialRemove', { name: NAME }]])].join('\n');
      assert.doesNotMatch(all, /office\.\w+\.|trial[A-Z]|badTrial|undefined|\{\w+\}|--[a-z]/, lang);
    }
    for (const [i, waits] of [/citlivými údaji navíc čeká, spustíte ji na její stránce/, /sensitive data also waits, you start it on its page/, /sensiblen Daten wartet außerdem, Sie starten sie auf ihrer Seite/].entries()) assert.match(ALL_WORDS.app[i], waits);
  });
});
