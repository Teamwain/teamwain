// core/office/app.mjs - T103j (#1203): one more app of the company, in one go: its own name, its own lock, its own database, its line in the list, and the repository connected so that an approved change puts itself out.
// The deploy command is the approved card (core/security/internal-guard.mjs): it lives in Cloudflare, never in the repository of the app.
import { BRANCH, saidBy } from './command.mjs';
import { buildPage, deployKeys, outcomes } from './deploy-key.mjs';
import { BUCKET, database, DATABASE, domainsOf, emptyDatabase, emptyWorker, ensurer, lock, lockOf, NAMES, noAddressLock, others, aiMaySignIn, sameRule, setAiSignIn, Stop, strangeAt, worker, WORKERS } from './parts.mjs';
import { CARD, TRIAL_BRANCH } from '../security/internal-guard.mjs';
import { cardText, deployLine } from './setup.mjs';
import { CloudflareError } from './cloudflare.mjs';

export const NAME = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/, COMMIT = /^[0-9a-f]{40}$/, REPO = /^([A-Za-z0-9-]{1,39}(?:_[A-Za-z0-9]{1,38})?)\/([\w.-]{1,100})$/;
const DB = /^[0-9a-f-]{36}$/, STORE = /^(?:(?:eu|fedramp)\/)?[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
/** The deploy command of a connected app and the card beside it. */
const heldBy = (settings) => ({ line: settings?.deploy_command ?? '', card: settings?.environment_variables?.[CARD]?.value ?? '' });
/** What they hold; everything wrong with it is said here, before the first write. */
export function readKept(settings, name) {
  const { line, card } = heldBy(settings), kept = settings?.environment_variables?.[CARD]; let said;
  if (kept && typeof kept.value !== 'string') throw new Stop('badCommand', { name, why: `${CARD}: secret` }); // it is there and Cloudflare does not show it: what it holds would be lost without a word
  try { said = saidBy(line, card); } catch (e) { throw new Stop('badCommand', { name, why: e.message }); }
  if (!said) throw new Stop('otherCommand', { name });
  if (said.name && said.name !== name) throw new Stop('badCommand', { name, why: `--name ${said.name}` }); // the card of another app: its storage would come with it, nobody else looks at whose that is
  return said;
}
/** Do they tell the app this number of the watcher? An app from the older guide has none, nobody watches it by that and nothing has to change. */
function watches({ line, card }, id) { try { const said = saidBy(line, card); return said !== null && (!said.watch || said.watch === id); } catch { return false; } }
const OURS = /^V=[0-9a-f]{40} && APP=\$PWD && /, MAIN = 'main', TAKEN = new Set([...Object.values(WORKERS), DATABASE, BUCKET]); // an app called "people" would get the list of people as its database

/** Cloudflare takes no longer deploy command (`Invalid request body`, tried 27. 12. 2026); it is written nowhere. */
export const LINE_MAX = 512;
/** The deploy command of one app and its card, filled in. `trial` = the name of the live app this one is the trial of, `live` = the databases of that app, written down only to be refused (T201, #1412); a trial never gets the watcher. Nothing but the known shapes gets into them, the command is run by a shell. @returns {{ line: string, card: string }} */
export function putOutBy({ commit, name, team, aud, watch, d1 = [], r2 = [], branch = '', trial = '', live = [] }) {
  const shapes = [[commit, COMMIT], [name, NAME], [team, /^[a-z0-9-]+\.cloudflareaccess\.com$/], [aud, /^[0-9a-f]{64}$/], trial ? [trial, NAME] : [watch, /^[0-9a-f]{32}\.access$/], ...[...d1, ...live].map((v) => [v, DB]), ...r2.map((v) => [v, STORE]), ...(branch ? [[branch, BRANCH]] : [])];
  if (shapes.some(([v, form]) => !form.test(v ?? ''))) throw new Stop('notFilled', { word: 'deploy command' });
  const line = deployLine().replace('SET_TEAMWAIN_COMMIT', commit), card = cardText().replace('SET_APP_SLUG', name).replace('SET_TEAM_DOMAIN', team).replace('SET_ACCESS_AUD', `${aud}${trial ? ` --trial ${trial}${live.map((v) => ` --live-d1 ${v}`).join('')}` : ` --watch ${watch}`}${d1.map((v) => ` --d1 ${v}`).join('')}${r2.map((v) => ` --r2 ${v}`).join('')}${branch ? ` --branch ${branch}` : ''}`);
  if (/SET_/.test(line + card) || line.length > LINE_MAX) throw new Stop('notFilled', { word: 'deploy command' });
  return { line, card };
}

/** What the office already has; without it there is nowhere to add an app. */
export async function officeOf(cf) {
  const one = (list, name) => list.find((x) => x.name === name), [db, rules, tokens, org, idps] = [one(await cf.list(`/d1/database?name=${DATABASE}`), DATABASE), await cf.list('/access/policies'), await cf.list('/access/service_tokens'), await cf.call('GET', '/access/organizations').catch((e) => { if (e.status === 404) return null; throw e; }), await cf.list('/access/identity_providers')];
  const office = { db: db?.uuid, people: one(rules, NAMES.people) ?? rules.find((p) => p.include?.[0]?.external_evaluation?.evaluate_url?.startsWith(`https://${WORKERS.gate}.`)), guard: one(rules, NAMES.watch), watch: one(tokens, NAMES.watch)?.client_id, team: org?.auth_domain, idps: idps.filter((p) => p.type !== 'cloudflare').map((p) => p.id) };
  // CH32: a key without the right to the locks gets an empty list, not a refusal. The desk was finished once and not one policy is there = the key does not see them, and "there is no desk" would not be true
  if (db && !rules.length && (await cf.sql(db.uuid, "SELECT value FROM settings WHERE key = 'desk_aud'").catch(() => [])).length) throw new Stop('rights', { why: 'Access: Apps and Policies' });
  if (Object.values(office).some((v) => !v)) throw new Stop('noOffice');
  const { subdomain: sub } = await cf.call('GET', '/workers/subdomain'), gate = `https://${WORKERS.gate}.${sub}.workers.dev/evaluate`;
  const asks = [[office.people, 'allow', (i) => i?.external_evaluation?.evaluate_url === gate, 'changedPeople'], [office.guard, 'non_identity', (i) => i?.service_token?.token_id === one(tokens, NAMES.watch).id, 'changedWatch']];
  for (const [rule, decision, isOurs, word] of asks) if (rule.decision !== decision || rule.include?.length !== 1 || !isOurs(rule.include[0])) throw new Stop(word, { name: rule.name, address: gate }); // e.g. somebody opened it to everybody, or another address decides who gets in
  return { ...office, sub };
}

/** The build variables: ours, and what somebody added beside them. A secret one comes back empty and is not sent: a change keeps what it does not name and deletes only what is sent as `null` (the OpenAPI of Cloudflare, `PATCH /builds/workers/{script_tag}`). */
const variablesOf = (card, settings) => ({
  ...Object.fromEntries(Object.entries(settings?.environment_variables ?? {}).filter(([, v]) => typeof v?.value === 'string' && v.is_secret !== true).map(([name, { value }]) => [name, { value, is_secret: false }])),
  SKIP_DEPENDENCY_INSTALL: { value: '1', is_secret: false }, [CARD]: { value: card, is_secret: false },
});
/** A trial connected by hand may have a build command and a memory between builds. The build command runs before our check, beside a key to every app of the company, and the branch holds what nobody approved: so it is emptied before every start (T201, #1412). A live app keeps its own. */
const UNAPPROVED = Object.freeze({ build_command: '', build_caching_enabled: false });
const settingsOf = ({ line, card }, token) => ({ build_command: '', deploy_command: line, build_token_uuid: token, build_caching_enabled: false, environment_variables: variablesOf(card) });

/** The project a connected program is put out from, `owner/name`; '' = no project. */
export const placeOf = (connection) => (connection?.git_repository ? `${connection.git_repository.provider_account_name}/${connection.git_repository.repo_name}` : '');
/** Does an app belong to this project? What Cloudflare puts it out from decides, without a connection its card. Not known = no. `tags` = its programs, `card` = the project in its card. */
export async function inProject(cf, { tags, card, repo }) {
  const linked = (await Promise.all(tags.map((tag) => connectionOf(cf, tag)))).map(placeOf).filter(Boolean), same = (place) => Boolean(place) && place.toLowerCase() === repo.toLowerCase();
  return (linked.length ? linked : [card]).every(same);
}
export const connectionOf = (cf, tag) => cf.call('GET', `/builds/workers/${tag}`).catch((e) => { if (e.status === 404) return null; throw e; });
/** Connects the repository: only one branch of it (the main one, or the one of the trials), no previews (they would run unapproved code), no memory between builds. */
async function connect(cf, { tag, made, there, found, token, branch = MAIN }) {
  if (there?.git_repository) {
    await cf.call('PATCH', `/builds/workers/${tag}`, { previews_enabled: false, production_settings: { ...(token ? { build_token_uuid: token } : {}), deploy_command: made.line, build_caching_enabled: false, environment_variables: variablesOf(made.card, there.production_settings), ...(branch === TRIAL_BRANCH ? UNAPPROVED : {}) } });
  } else {
    await cf.call('POST', '/builds/workers', {
      script_tag: tag, previews_enabled: false, production_settings: settingsOf(made, token), previews_base_config: { ...settingsOf(made, token), deploy_command: 'exit 1' },
      git_repository: { provider_type: 'github', provider_account_id: String(found.owner), provider_account_name: found.login, repo_id: String(found.id), repo_name: found.name, branch },
    });
  }
}
const SAID = { success: 'deployed', fail: 'deployFailed', skipped: 'deploySkipped' };
/** Why it was not connected: 400 = what we sent is wrong and no permission of the company would help, no answer or a fault of Cloudflare = try later (also when the project is connected already), the rest is mostly the permission on GitHub. */
const whyNot = ({ status }, there) => (status === 400 ? 'ourFault' : there && [401, 403].includes(status) ? 'rights' : there || !status || status === 429 || status >= 500 ? 'tryLater' : 'notConnected');

/** Where the company lets Cloudflare into the project on GitHub; `:account` = Cloudflare fills in the account by itself or asks for it. The setup wizard has the same (wizard/js/office.js), a test compares them. */
export const ALLOW_PAGE = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages/create';

/** Connects the app and puts it out. `start: false` = there is nothing to put out yet. @returns {Promise<{ connected: boolean, failed: boolean }>} */
export async function putOut(cf, { name, url, repo, tag, made, there, found, token, branch = MAIN, start = true }, { log, keys, wait }) {
  let connected = false, failed = false;
  try { await connect(cf, { tag, made, there, found, token, branch }); connected = true; } catch (e) { if (e instanceof Stop) throw e; log(whyNot(e, there?.git_repository), { repo, why: e.message, owner: repo.split('/')[0], link: ALLOW_PAGE }); }
  // a project that is connected and only did not start needs no permission and no line to copy
  const run = connected && start && await cf.call('POST', `/builds/workers/${tag}/builds`, { branch: there?.git_repository?.branch ?? branch }).catch((e) => { log('notStarted', { repo, why: e.message }); return null; });
  if (token && connected) await keys.dropDead();
  if (run) {
    log('connected', { repo });
    const id = run.build_uuid, how = id ? (await outcomes(cf, [id], wait)).get(id) : null, link = id ? buildPage(cf, name, id) : url;
    failed = how === 'fail'; log(SAID[how] ?? 'deployRuns', { what: repo, link });
  }
  return { connected, failed };
}

/** The trials of the company (T201, #1412); an older office has none. */
export async function trialsOf(cf, db) {
  if (!(await cf.sql(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'trials'")).length) return null;
  return cf.sql(db, 'SELECT aud, live, name, url, worker, d1 FROM trials ORDER BY name');
}

/** Apps with sensitive data, also those that only borrow them. The same words as SECRET in src/office/shared.mjs of the office, which core does not import (coupling gate); a test compares them. */
export const SECRET_APPS = `WITH RECURSIVE secret (aud) AS (
  SELECT aud FROM cards WHERE sensitive = 1
  UNION SELECT l.aud FROM links l JOIN sets s ON s.id = l.set_id JOIN sources f ON f.id = s.source WHERE l.state = 'allowed' AND f.sensitive = 1
  UNION SELECT l.aud FROM secret x JOIN sets s ON s.aud = x.aud JOIN links l ON l.set_id = s.id AND l.state = 'allowed') SELECT aud FROM secret`;
/** Apps that have got sensitive data, by themselves or from another one: the AI of nobody may ask them any more and the administrators hear about it. The same as `endSecret` in src/office/parts/ask.mjs. */
const askEnds = (at) => { const those = `aud IN (SELECT aud FROM asking) AND aud IN (${SECRET_APPS})`; return [
  [`INSERT INTO notices (at, aud, kind) SELECT ?1, aud, 'ask-secret' FROM apps WHERE ${those}`, [at]],
  [`INSERT INTO history (at, actor, action, app) SELECT ?1, 'office', 'ask-secret', name FROM apps WHERE ${those}`, [at]],
  [`DELETE FROM asking WHERE ${those}`],
]; };
/** Where `office ask` may have switched the sign-in on: its list AND the history. Migration 0025 fills the list from `asking`, so an app whose questions had ended before it is only in the history. `ask-secret` is newer than `ask-on` and outlives it when the history is tidied. The history has only names, so an app renamed since is known from `asking`. */
const notedIn = (tables) => `${['ask_sign_in', 'asking'].filter((t) => tables.includes(t)).map((t) => `SELECT aud FROM ${t} UNION `).join('')}SELECT aud FROM apps WHERE name IN (SELECT app FROM history WHERE action IN ('ask-on', 'ask-secret'))`;
const forgetSignIn = (cf, db, aud) => cf.sql(db, 'DELETE FROM ask_sign_in WHERE aud = ?1', [aud]);
/** Says why Cloudflare did not do it, every reason once: a key without the right does not get it by running the command again. */
const reasons = (log) => { const said = new Set(); return (e) => { if (said.has(e.message)) return; said.add(e.message); if (e instanceof Stop) log(e.word, e.values); else log(e instanceof CloudflareError && [401, 403].includes(e.status) ? 'rights' : 'failed', { why: e.message }); }; };

/** The app `own` gets (or has got) sensitive data. Where may AI tools still sign in: there, and at every app that reads from it, if `office ask` switched it on. It stands here also before it is in the list of the apps. */
async function sensitiveWith(cf, db, own, tables) {
  const secret = SECRET_APPS.replace('WHERE sensitive = 1\n', 'WHERE sensitive = 1 UNION SELECT ?1\n'), noted = notedIn(tables), rows = await cf.sql(db, `SELECT a.aud, a.name, COALESCE(c.url, '') AS url, a.aud IN (${noted}) AS noted FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE a.aud IN (${secret}) AND (a.aud = ?1 OR a.aud IN (${noted})) ORDER BY a.name`, [own.aud]);
  return rows.some((row) => row.aud === own.aud) ? rows : [...rows, { aud: own.aud, name: own.title, url: '', noted: 0 }];
}
/** What Cloudflare says about the sign-in at those apps; `on: null` = it did not say, `why` = the reason. `app` is the name of the program, which an address of the company's own does not say. */
async function signInsLeft(cf, rows, own) {
  let locks, workers, why; try { locks = await cf.list('/access/apps'); } catch (e) { why = e; }
  try { workers = await cf.list('/workers/workers'); } catch (e) { why ??= e; }
  const nameOf = async (row, ids) => {
    const one = row.aud === own.aud ? own.app : ids.length === 1 && workers?.find((w) => w.id === ids[0])?.name; if (one) return one;
    const host = URL.parse(row.url)?.host ?? '', ours = `.${own.sub}.workers.dev`; if (host.endsWith(ours)) return host.slice(0, -ours.length);
    return (host && await cf.list('/workers/domains').catch(() => []))?.find?.((d) => d.hostname?.toLowerCase() === host)?.service ?? '-';
  };
  const left = [];
  for (const row of rows) {
    const front = locks?.find((a) => a.aud === row.aud), ids = (front?.destinations ?? []).filter((d) => d.type === 'worker').map((d) => d.worker_id), one = { aud: row.aud, title: row.name, front, shared: ids.length > 1 };
    if (why) { left.push({ ...one, on: null, why, app: await nameOf(row, ids) }); continue; }
    if (!front || !(row.noted || aiMaySignIn(front))) continue;
    let on = null, reason; try { on = aiMaySignIn(row.noted ? await cf.call('GET', `/access/apps/${front.id}`) : front); } catch (e) { reason = e; }
    left.push({ ...one, on, why: reason, app: await nameOf(row, ids) });
  }
  return left;
}
/** The word for a sign-in nobody has switched off. */
const leftWord = ({ on, shared }) => (on === null ? 'askMaybe' : shared ? 'askShared' : 'askLeft');
/** The database failed before anything could be switched off: names the apps where the sign-in is, or may be, on. `rows` = read before the first change; `null` = the database did not say which apps those are, so at least the app itself is named. */
async function nameLeft(cf, rows, own, log) { if (!rows) log('askMaybe', own); else for (const one of await signInsLeft(cf, rows, own)) if (one.on !== false) log(leftWord(one), { title: one.title, app: one.app, name: one.front?.name }); }
/** The run stops at the lock of the app, before anything ends: says where an AI may still ask and sign in, or the reason of the stop would sound as if everything were off. */
async function sayGoesOn(cf, db, { own, tables }, log) {
  try {
    const rows = await sensitiveWith(cf, db, own, tables), asks = new Set((await cf.sql(db, 'SELECT aud FROM asking')).map((r) => r.aud)), left = await signInsLeft(cf, rows, own);
    for (const { aud, name: title } of rows) {
      const one = left.find((x) => x.aud === aud); if (asks.has(aud)) log('askRuns', { title });
      if (one && one.on !== false) log(one.on && one.shared ? 'askShareOn' : leftWord(one), { title, app: one.app, name: one.front?.name });
    }
  } catch { log('askMaybe', own); }
}
/** Nobody may ask them any more and they have no sensitive data (now), but nobody has confirmed that the sign-in is off, e.g. an app that stopped borrowing after a run that failed. It is theirs to keep or to end, so they are only named. */
async function nameForgotten(cf, db, own, log) {
  const rows = await cf.sql(db, `SELECT a.aud, a.name, COALESCE(c.url, '') AS url, 1 AS noted FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE a.aud IN (SELECT aud FROM ask_sign_in) AND a.aud NOT IN (SELECT aud FROM asking) AND a.aud NOT IN (${SECRET_APPS}) ORDER BY a.name`);
  if (rows.length) await nameLeft(cf, rows, own, log);
}
/** Switches it off there: the row in `asking` stops only the questions, a signed-in AI could still open the other pages. `before` = the apps as they were before the first change, named when the database does not answer now. @returns {Promise<boolean>} is it off everywhere? */
async function closeSignIns(cf, db, { own, before, tables }, log) {
  const because = reasons(log); let whole = true, rows;
  try { rows = await sensitiveWith(cf, db, own, tables); } catch (e) { await nameLeft(cf, before, own, log); because(e); return false; }
  for (const one of await signInsLeft(cf, rows, own)) {
    const { aud: number, title, front, on, shared, app, why } = one;
    if (on === null || (shared && on)) { whole = false; log(leftWord(one), { title, app, name: front?.name }); if (why) because(why); continue; } // shared: only a person may decide about the other programs
    try { if (on) await setAiSignIn(cf, front.id, false); if (tables.includes('ask_sign_in')) await forgetSignIn(cf, db, number); if (on) log('askClosed', { title }); } catch (e) { whole = false; log('askLeft', { title, app }); because(e); }
  }
  if (tables.includes('ask_sign_in')) try { await nameForgotten(cf, db, own, log); } catch (e) { whole = false; because(e); }
  return whole;
}

/** The app, its lock and whether AI tools may sign in there now; everything that forbids `on` is said here, before the first change. `known(name)` = it is found. */
async function lookAt(cf, { app, on, repo }, { log, known }) {
  const { db, people, sub } = await officeOf(cf), trials = await trialsOf(cf, db) ?? [];
  if ((await cf.sql(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('asking', 'ask_sign_in')")).length < 2) throw new Stop('askOldOffice');
  const there = (await cf.list('/workers/workers')).find((w) => w.name === app), front = there && await lockOf(cf, there.id);
  if (trials.some((t) => t.name === app || t.aud === front?.aud)) throw new Stop('isTrial', { name: app });
  const [one] = front ? await cf.sql(db, `SELECT a.name, COALESCE(c.repo, '') AS repo, EXISTS (SELECT 1 FROM asking WHERE aud = a.aud) AS asks, a.aud IN (${SECRET_APPS}) AS secret FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE a.aud = ?1 AND a.aud <> COALESCE((SELECT json_extract(value, '$') FROM settings WHERE key = 'desk_aud'), '')`, [front.aud]) : [];
  if (!one) throw new Stop('notAnApp', { name: app });
  known(one.name);
  if (repo && !await inProject(cf, { tags: [there.id], card: one.repo, repo })) throw new Stop('askOtherRepo', { name: app }); // from a task: only the app of that very project
  const now = async () => aiMaySignIn(await cf.call('GET', `/access/apps/${front.id}`)), shared = others(front, there.id);
  // A run before this one may have lost the answer and left the sign-in on: refusing must not sound as if everything were off.
  const refuse = async (word, values) => { const still = await now().catch(() => null); if (still !== false && !(one.asks && !one.secret)) log(leftWord({ on: still, shared }), { title: one.name, app, name: front.name }); throw new Stop(word, values); };
  if (on && one.secret) await refuse('askSecret', { title: one.name });
  if (on && shared) await refuse('sharedLock', { name: front.name }); // a sign-in of an AI would hold for the other program too
  const domains = on ? await domainsOf(cf, app) : [], strange = on ? strangeAt(front, there.id, [`${app}.${sub}.workers.dev`, ...domains]) : [];
  if (strange.length) await refuse('askOtherPlace', { name: front.name, places: strange.join(', ') });
  if (on && !(front.policies ?? []).some((r) => (r.id ?? r) === people.id || sameRule(r, people))) await refuse('missingRule', { name: front.name, rule: people.name }); // asked also when the sign-in is on already: a run before this one may have ended with a lock Cloudflare broke
  return { db, front, there, one, signIn: await now(), domains };
}
/** May the AI of an employee ask this app (T210, #1421)? The row in `asking` decides, the sign-in for AI tools in Cloudflare only lets them come to the app. So on = first the sign-in, then the row; off = first the row, it holds at the next question whatever happens after it. A run that stopped halfway is finished by the same command. */
export async function switchAsking(cf, { app, on, repo = '', actor = 'setup', dry = false }, { log }) {
  if (!NAME.test(app)) throw new Stop('badName', { name: app });
  let title = app; const orSay = (word) => async (work) => { try { return await work(); } catch (e) { log(word, { title, app }); throw e; } }, orLeft = orSay('askLeft'), orMaybe = orSay('askMaybe'); // left = the sign-in in Cloudflare is on; maybe = nobody knows
  const { db, front, there, one, signIn, domains } = await lookAt(cf, { app, on, repo }, { log, known: (name) => { title = name; } }).catch((e) => { if (!on && !dry && !(e instanceof Stop)) log('askMaybe', { title, app }); throw e; });
  if (Boolean(one.asks) === on && signIn === on) { if (!on && !dry) await forgetSignIn(cf, db, front.aud); log(on ? 'askIsOn' : 'askIsOff', { title }); return; }
  const shared = !on && signIn && others(front, there.id); // left to a person, and the command does not end well until it is off
  if (dry) { if (shared) log('wouldShare', { title, name: front.name }); else log(on ? 'wouldAsk' : 'wouldNotAsk', { title }); if (domains.length) log('askDomains', { title, places: domains.join(', ') }); if (on) log('askKnow', { title }); return; }
  const at = new Date().toISOString(), may = `aud = ?1 AND aud NOT IN (${SECRET_APPS})`;
  if (on) {
    await cf.sql(db, 'INSERT INTO ask_sign_in (aud, at) VALUES (?1, ?2) ON CONFLICT (aud) DO NOTHING', [front.aud, at]); // before it goes on, so that a run stopped anywhere is known at the desk
    await orMaybe(() => setAiSignIn(cf, front.id, true));
    await orLeft(() => cf.batch(db, [ // asked again inside the change: it may have got sensitive data a moment ago
      [`INSERT INTO history (at, actor, action, app) SELECT ?2, ?3, 'ask-on', name FROM apps WHERE ${may} AND aud NOT IN (SELECT aud FROM asking)`, [front.aud, at, actor]],
      [`INSERT INTO asking (aud, at) SELECT aud, ?2 FROM apps WHERE ${may} ON CONFLICT (aud) DO NOTHING`, [front.aud, at]],
    ]));
    if (!(await orLeft(() => cf.sql(db, 'SELECT aud FROM asking WHERE aud = ?1', [front.aud]))).length) { await orLeft(() => setAiSignIn(cf, front.id, false)); await forgetSignIn(cf, db, front.aud); throw new Stop('askSecret', { title }); }
  } else {
    await orSay(signIn ? 'askLeft' : 'askStill')(() => cf.batch(db, [
      ["INSERT INTO history (at, actor, action, app) SELECT ?2, ?3, 'ask-off', name FROM apps WHERE aud = ?1 AND aud IN (SELECT aud FROM asking)", [front.aud, at, actor]],
      ['DELETE FROM asking WHERE aud = ?1', [front.aud]],
    ]));
    if (shared) { log('askOff', { title }); throw new Stop('askShared', { title, name: front.name }); }
    if (others(front, there.id)) { log('askShared', { title, name: front.name }); await forgetSignIn(cf, db, front.aud); } else { await orLeft(() => setAiSignIn(cf, front.id, false)); await forgetSignIn(cf, db, front.aud); }
  }
  log(on ? 'askOn' : 'askOff', { title });
}

/** @returns {Promise<{ url: string, aud: string, line: string, card: string, d1: string|null, connected: boolean, failed?: boolean }>} `failed` = it is connected, but the deploy did not work, or an AI may still sign in to an app with sensitive data, or nobody knows */
export async function addApp(cf, { name, title, admin, about = '', repo = '', builder = '', data = false, sensitive = false, commit, dry = false }, { log, note, github, ask, given, token: setupKey, fetchImpl, wait }) {
  if (!NAME.test(name) || TAKEN.has(name)) throw new Stop('badName', { name });
  if (!title.trim() || title.length > 80) throw new Stop('badTitle');
  if (repo && !REPO.test(repo)) throw new Stop('noRepo', { repo });
  const office = await officeOf(cf), ensure = ensurer({ dry, log }), url = `https://${name}.${office.sub}.workers.dev`;
  // A Worker or a database of that name may be a public web of the company. Only what the office has in its list is taken, or what is still empty (a run that stopped halfway).
  const there = (await cf.list('/workers/workers')).find((w) => w.name === name), front = there && await lockOf(cf, there.id);
  const known = await cf.sql(office.db, 'SELECT a.aud, a.name, c.url, d.id AS data FROM apps a LEFT JOIN cards c ON c.aud = a.aud LEFT JOIN databases d ON d.aud = a.aud WHERE a.name = ?1 COLLATE NOCASE OR c.url = ?2 OR a.aud = ?3', [title.trim(), url, front?.aud ?? '']);
  const same = known.find((a) => a.aud === front?.aud), trials = await trialsOf(cf, office.db) ?? [];
  if (trials.some((x) => x.name === name || x.aud === front?.aud)) throw new Stop('isTrial', { name }); // as an ordinary app it would get the watcher and with it the data of the company
  if (known.some((a) => a !== same)) throw new Stop('sameTitle', { title });
  if (there && !same && !await emptyWorker(cf, there.id)) throw new Stop('notOurs', { what: `Worker ${name}` });
  await noAddressLock(cf, there?.id, URL.parse(url).host);
  // A connected app keeps the databases and storages its command holds: without them its next approved change would not be put out, or it would run over an empty database.
  const linked = there ? await connectionOf(cf, there.id) : null, kept = readKept(linked?.production_settings, name), place = linked?.git_repository && `${linked.git_repository.provider_account_name}/${linked.git_repository.repo_name}`;
  if (repo && place && place.toLowerCase() !== repo.toLowerCase()) throw new Stop('otherRepo', { repo: place });
  const found = repo && !place ? await github(repo) ?? (() => { throw new Stop('noRepo', { repo }); })() : null; // asked before anything is made
  const keys = repo ? await deployKeys(cf, { ask, given, token: setupKey, fetchImpl, log, note }) : null, needed = keys && (!place || keys.wrong(linked.production_settings));
  if (dry && needed) await keys.look(); // T144: the plan says it already, with the link
  const deploy = !dry && needed ? await keys.current() : null; // asked before anything is made too
  // its copies are taken of a database the app really works with
  let d1 = (kept.d1.includes(same?.data) || !kept.d1.length ? same?.data : kept.d1[0]) ?? null;
  for (const id of new Set([...kept.d1, ...(d1 ? [d1] : [])])) if (id === office.db || trials.some((x) => x.d1 === id) || (await cf.sql(office.db, 'SELECT aud FROM databases WHERE id = ?1', [id])).some((d) => d.aud !== front?.aud)) throw new Stop('notOurs', { what: `D1 ${id}` });
  if (same?.data && d1 !== same.data) log('otherData', { from: same.data, to: d1 });
  if (d1 && data) log('there', { what: `D1 ${d1}` });
  if (data && !d1) {
    const own = (await cf.list(`/d1/database?name=${name}`)).find((d) => d.name === name)?.uuid;
    if (own && (trials.some((x) => x.d1 === own) || !await emptyDatabase(cf, own))) throw new Stop('notOurs', { what: `D1 ${name}` });
    d1 = await database(cf, ensure, name);
  }
  // Somebody removed it on the page People while it had sensitive data: the mark comes back with it. An older office has none of these tables.
  const tables = (await cf.sql(office.db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('marked', 'owners', 'builders', 'asking', 'ask_sign_in')")).map((r) => r.name), marks = tables.includes('marked');
  const marked = marks && (await cf.sql(office.db, 'SELECT thing FROM marked WHERE thing = ?1', [front?.aud ?? ''])).length > 0, secret = sensitive || marked;
  // Also an app that has sensitive data already, its own or borrowed: a run before this one, maybe of another app, may have stopped before the sign-in was off.
  const closes = tables.includes('asking') && (secret || (await cf.sql(office.db, `SELECT 1 AS yes WHERE ?1 IN (${SECRET_APPS})`, [front?.aud ?? ''])).length > 0);
  const own = { aud: front?.aud, title: same?.name ?? title.trim(), app: name, sub: office.sub };
  const tag = await worker(cf, ensure, name), aud = own.aud = await lock(cf, ensure, { name: `Teamwain app: ${name}`, worker: tag, policies: [office.people, office.guard], later: [office.guard], idps: office.idps }).catch(async (e) => { if (closes && front) await sayGoesOn(cf, office.db, { own, tables }, log); throw e; });
  if (dry && closes && aud) for (const { title: one, front: at, on, shared, why } of await signInsLeft(cf, await sensitiveWith(cf, office.db, own, tables), own)) { if (why) throw why; if (on) log(shared ? 'wouldShare' : 'wouldClose', { title: one, name: at.name }); }
  if (dry) { if (repo) log(place ? 'wouldPutOut' : 'wouldConnect', { repo }); return { url, aud: '', line: '', card: '', d1: null, connected: false }; }
  const at = new Date().toISOString();
  // Asked again inside the change: an administrator may take the mark off or say who is responsible at the same moment. Once they have said it, nobody else is written down as the owner. `CAST`: the documentation of D1 has parameters as texts, and '1' = 1 is not true in SQLite.
  const mark = marks && !sensitive ? 'EXISTS (SELECT 1 FROM marked WHERE thing = ?1 AND CAST(?6 AS INTEGER) = 1)' : '?6', owner = tables.includes('owners') ? "CASE WHEN EXISTS (SELECT 1 FROM owners WHERE aud = ?1) THEN '' ELSE ?4 END" : '?4';
  // An app from the older guide is in the list without a card. A mark is only put on here, an administrator takes it off on the page of the app; `updated_at` moves only with it.
  // T192: a new app with sensitive data waits, an administrator starts it on the page of the office. One that is in the list already is never stopped by this.
  const state = same ? "'running'" : `CASE WHEN ${mark} THEN 'waiting' ELSE 'running' END`;
  const card = [`INSERT INTO cards (aud, about, url, owner, repo, sensitive, state, updated_at) VALUES (?1, ?2, ?3, ${owner}, ?5, ${mark}, ${state}, ?7) ON CONFLICT (aud) DO UPDATE SET url = COALESCE(NULLIF(cards.url, ''), excluded.url), sensitive = MAX(cards.sensitive, excluded.sensitive), updated_at = CASE WHEN cards.sensitive < excluded.sensitive THEN excluded.updated_at ELSE cards.updated_at END`, [aud, about, url, admin, repo, secret ? 1 : 0, at]];
  const line = ["INSERT INTO history (at, actor, action, app) SELECT ?1, ?2, 'card', a.name FROM apps a JOIN cards c ON c.aud = a.aud WHERE a.aud = ?3 AND c.sensitive = 1 AND c.updated_at = ?1", [at, admin, aud]]; // only when this run put the mark on
  // A new app is written together with its card, or it would run without one for a while. Nobody gets in by this: people are let in one by one on the page of the office.
  const before = closes ? await sensitiveWith(cf, office.db, own, tables).catch(() => null) : [];
  try {
    if (!same) await cf.batch(office.db, [['INSERT INTO apps (aud, name) VALUES (?1, ?2)', [aud, title.trim()]], ["INSERT INTO history (at, actor, action, app) VALUES (?1, ?2, 'add-app', ?3)", [at, admin, title.trim()]], card, ...(marked ? [line] : [])]);
    else if (secret) await cf.batch(office.db, [card, line]); else if (!same.url) await cf.sql(office.db, ...card); // together: a card without its line would never get one
    if (closes) await cf.batch(office.db, askEnds(at)); // first the questions, they end whatever Cloudflare says
  } catch (e) { if (closes) await nameLeft(cf, before, own, log); throw e; }
  const whole = !closes || await closeSignIns(cf, office.db, { own, before, tables }, log);
  if (marked) await cf.sql(office.db, 'DELETE FROM marked WHERE thing = ?1 AND EXISTS (SELECT 1 FROM cards WHERE aud = ?1 AND sensitive = 1)', [aud]); // only while the card has it: the app may have been removed again a moment ago
  if (builder && tables.includes('builders')) await cf.sql(office.db, 'INSERT INTO builders (aud, builder) SELECT aud, ?2 FROM apps WHERE aud = ?1 ON CONFLICT (aud) DO NOTHING', [aud, builder]); // T150: what an administrator chose stays, also "not known" (an empty word)
  if (d1) await cf.sql(office.db, 'INSERT INTO databases (aud, id) VALUES (?1, ?2) ON CONFLICT (aud) DO UPDATE SET id = excluded.id', [aud, d1]);
  const made = putOutBy({ commit, name, team: office.team, aud, watch: office.watch, d1: kept.d1.length ? kept.d1 : d1 ? [d1] : [], r2: kept.r2, branch: kept.branch });
  const { connected, failed } = repo ? await putOut(cf, { name, url, repo, tag, made, there: linked, found, token: deploy }, { log, keys, wait }) : { connected: false, failed: false };
  return { url, aud, ...made, d1, connected, failed: failed || !whole };
}

/** Which Worker the app is and how it is connected now. */
async function connected(cf, app, workers) { const name = URL.parse(app.url)?.host.split('.')[0], tag = name && workers.find((w) => w.name === name)?.id; return { app, name, tag, now: tag ? await connectionOf(cf, tag) : null }; }
const isOurs = ({ now }) => OURS.test(heldBy(now?.production_settings).line);
/** Puts one app out again with the new version. @returns {Promise<string|false>} the number of the deploy; `false` = there is no project of ours to do it with */
async function refreshOne(cf, { app, name, tag, now }, { commit, watch, keys, log }) {
  if (!isOurs({ now })) return false;
  const was = heldBy(now.production_settings); readKept(now.production_settings, name); // the card of another app or one nobody can read would be refused by the check itself, only later and in the record of a build
  // The watcher may have a new number since. The line is read back like the shell reads it: when the new number is not there, the app is said to be left, not refreshed.
  const watched = (text) => text.replace(/(--watch(?:=|\s+)["']?)[0-9a-f]{32}\.access(?![\w.])/, `$1${watch}`), line = watched(`V=${commit}${was.line.slice(42)}`), card = watched(was.card);
  if (!watches({ line, card }, watch)) return false;
  const token = keys.wrong(now.production_settings) ? await keys.current() : null;
  // A trial holds a change nobody approved: whatever a hand has set there, no packages are installed and nothing is built before our check.
  if (app.trial || token || line !== was.line || card !== was.card) await cf.call('PATCH', `/builds/workers/${tag}`, { ...(app.trial ? { previews_enabled: false } : {}), production_settings: { ...(token ? { build_token_uuid: token } : {}), deploy_command: line, ...(card === was.card && !app.trial ? {} : { environment_variables: variablesOf(card, now.production_settings) }), ...(app.trial ? UNAPPROVED : {}) } });
  const run = await cf.call('POST', `/builds/workers/${tag}/builds`, { branch: now.git_repository?.branch ?? MAIN });
  log('refreshed', { what: app.name });
  return run?.build_uuid ?? '';
}
/** After a new version of the office every connected app gets the lock of the same version and is put out again: the old and the new lock do not understand each other. One app that cannot be put out does not stop the others. `renew` = with a new key to put them out. @returns {Promise<{ left: string[], broken: string[] }>} apps that are not connected, apps where it did not work */
export async function refreshApps(cf, { commit, renew = false, dry = false }, { log, note, ask, given, token, fetchImpl, wait }) {
  if (!dry && !COMMIT.test(commit)) throw new Stop('notFilled', { word: 'commit' });
  const { db, watch } = await officeOf(cf), trials = await trialsOf(cf, db) ?? [], listed = await cf.sql(db, "SELECT a.aud, a.name, COALESCE(c.url, '') AS url FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE a.aud <> COALESCE((SELECT json_extract(value, '$') FROM settings WHERE key = 'desk_aud'), '') ORDER BY a.name"), apps = listed.map((a) => { const trial = trials.find((x) => x.aud === a.aud); return trial ? { ...a, url: trial.url, trial: true } : a; }), workers = await cf.list('/workers/workers'), left = [], broken = [], seen = [], started = new Map(); let refused = null;
  // A trial that cannot be put out (its branch is gone, or still holds the old lock) is said, but nothing of the company is unfinished because of it.
  const failed = (app, e) => { if (!app.trial) broken.push(app.name); if (!app.trial && [401, 403].includes(e.status)) refused ??= e; log(dry ? 'wouldNotRefresh' : 'notRefreshed', { what: app.name, why: e.values?.why ?? e.message }); };
  for (const app of apps) try { seen.push(await connected(cf, app, workers)); } catch (e) { failed(app, e); }
  const keys = await deployKeys(cf, { ask, given, token, fetchImpl, renew, log, note }), needed = renew || seen.some((one) => isOurs(one) && keys.wrong(one.now.production_settings));
  if (dry) { // the plan reads what the real run would read and writes nothing
    if (needed) await keys.look();
    for (const one of seen) try { if (!isOurs(one)) { left.push(one.app.name); continue; } readKept(one.now.production_settings, one.name); log('wouldRefresh', { what: one.app.name }); } catch (e) { failed(one.app, e); }
    if (refused) throw refused; // the key, not one app: nothing of the plan would work
    return { left, broken };
  }
  if (needed) await keys.current(); // asked before the first change
  for (const one of seen) try { const id = await refreshOne(cf, one, { commit, watch, keys, log }); if (id === false) left.push(one.app.name); else if (id) started.set(id, one); } catch (e) { failed(one.app, e); }
  const moved = !broken.length; let works = false;
  if (refused) log('rights', { why: refused.message }); // the key, not the app: running it again would not help
  for (const [id, how] of await outcomes(cf, [...started.keys()], wait)) { const { app, name } = started.get(id); if (how === 'fail' && !app.trial) broken.push(app.name); works ||= how === 'success' && keys.ours(started.get(id).now.production_settings); log(SAID[how] ?? 'deployRuns', { what: app.name, link: buildPage(cf, name, id) }); }
  if (moved && works) { await keys.dropDead(); const free = await keys.dropBefore(async () => { const used = new Set(); for (const w of await cf.list('/workers/workers')) { const c = await connectionOf(cf, w.id); for (const s of [c?.production_settings, c?.previews_enabled && c.previews_base_config]) if (s?.build_token_uuid) used.add(s.build_token_uuid); } return used; }); if (renew && free) log('oldKey', { name: NAMES.deploy }); }
  return { left, broken };
}
