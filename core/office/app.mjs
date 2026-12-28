// core/office/app.mjs - T103j (#1203): one more app of the company, in one go: its own name, its own lock, its own database, its line in the list, and the repository connected so that an approved change puts itself out.
// The deploy command is the approved card (core/security/internal-guard.mjs): it lives in Cloudflare, never in the repository of the app.
import { BRANCH, saidBy } from './command.mjs';
import { buildPage, deployKeys, outcomes } from './deploy-key.mjs';
import { BUCKET, database, DATABASE, emptyDatabase, emptyWorker, ensurer, lock, lockOf, NAMES, noAddressLock, sameRule, Stop, worker, WORKERS } from './parts.mjs';
import { CARD } from '../security/internal-guard.mjs';
import { cardText, deployLine } from './setup.mjs';

const NAME = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/, COMMIT = /^[0-9a-f]{40}$/, REPO = /^([A-Za-z0-9-]{1,39}(?:_[A-Za-z0-9]{1,38})?)\/([\w.-]{1,100})$/;
const DB = /^[0-9a-f-]{36}$/, STORE = /^(?:(?:eu|fedramp)\/)?[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
/** The deploy command of a connected app and the card beside it. */
const heldBy = (settings) => ({ line: settings?.deploy_command ?? '', card: settings?.environment_variables?.[CARD]?.value ?? '' });
/** What they hold; everything wrong with it is said here, before the first write. */
function readKept(settings, name) {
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
/** The deploy command of one app and its card, filled in. Nothing but the known shapes gets into them, the command is run by a shell. @returns {{ line: string, card: string }} */
export function putOutBy({ commit, name, team, aud, watch, d1 = [], r2 = [], branch = '' }) {
  const shapes = [[commit, COMMIT], [name, NAME], [team, /^[a-z0-9-]+\.cloudflareaccess\.com$/], [aud, /^[0-9a-f]{64}$/], [watch, /^[0-9a-f]{32}\.access$/], ...d1.map((v) => [v, DB]), ...r2.map((v) => [v, STORE]), ...(branch ? [[branch, BRANCH]] : [])];
  if (shapes.some(([v, form]) => !form.test(v ?? ''))) throw new Stop('notFilled', { word: 'deploy command' });
  const line = deployLine().replace('SET_TEAMWAIN_COMMIT', commit), card = cardText().replace('SET_APP_SLUG', name).replace('SET_TEAM_DOMAIN', team).replace('SET_ACCESS_AUD', `${aud} --watch ${watch}${d1.map((v) => ` --d1 ${v}`).join('')}${r2.map((v) => ` --r2 ${v}`).join('')}${branch ? ` --branch ${branch}` : ''}`);
  if (/SET_/.test(line + card) || line.length > LINE_MAX) throw new Stop('notFilled', { word: 'deploy command' });
  return { line, card };
}

/** What the office already has; without it there is nowhere to add an app. */
async function officeOf(cf) {
  const one = (list, name) => list.find((x) => x.name === name), [db, rules, tokens, org, idps] = [one(await cf.list(`/d1/database?name=${DATABASE}`), DATABASE), await cf.list('/access/policies'), await cf.list('/access/service_tokens'), await cf.call('GET', '/access/organizations').catch(() => null), await cf.list('/access/identity_providers')];
  const office = { db: db?.uuid, people: one(rules, NAMES.people) ?? rules.find((p) => p.include?.[0]?.external_evaluation?.evaluate_url?.startsWith(`https://${WORKERS.gate}.`)), guard: one(rules, NAMES.watch), watch: one(tokens, NAMES.watch)?.client_id, team: org?.auth_domain, idps: idps.filter((p) => p.type !== 'cloudflare').map((p) => p.id) };
  if (Object.values(office).some((v) => !v)) throw new Stop('noOffice');
  for (const [rule, kind] of [[office.people, 'external_evaluation'], [office.guard, 'service_token']]) if (!sameRule(rule, { decision: kind === 'service_token' ? 'non_identity' : 'allow', include: [{ [kind]: {} }] })) throw new Stop('changedRule', { name: rule.name }); // e.g. somebody opened it to everybody
  return { ...office, sub: (await cf.call('GET', '/workers/subdomain')).subdomain };
}

/** The build variables: ours, and what somebody added beside them. A secret one comes back empty and is not sent: a change keeps what it does not name and deletes only what is sent as `null` (the OpenAPI of Cloudflare, `PATCH /builds/workers/{script_tag}`). */
const variablesOf = (card, settings) => ({
  ...Object.fromEntries(Object.entries(settings?.environment_variables ?? {}).filter(([, v]) => typeof v?.value === 'string' && v.is_secret !== true).map(([name, { value }]) => [name, { value, is_secret: false }])),
  SKIP_DEPENDENCY_INSTALL: { value: '1', is_secret: false }, [CARD]: { value: card, is_secret: false },
});
const settingsOf = ({ line, card }, token) => ({ build_command: '', deploy_command: line, build_token_uuid: token, build_caching_enabled: false, environment_variables: variablesOf(card) });

const connectionOf = (cf, tag) => cf.call('GET', `/builds/workers/${tag}`).catch((e) => { if (e.status === 404) return null; throw e; });
/** Connects the repository: only its main branch, no previews (they would run unapproved code), no memory between builds. */
async function connect(cf, { tag, made, there, found, token }) {
  if (there?.git_repository) {
    await cf.call('PATCH', `/builds/workers/${tag}`, { previews_enabled: false, production_settings: { ...(token ? { build_token_uuid: token } : {}), deploy_command: made.line, build_caching_enabled: false, environment_variables: variablesOf(made.card, there.production_settings) } });
  } else {
    await cf.call('POST', '/builds/workers', {
      script_tag: tag, previews_enabled: false, production_settings: settingsOf(made, token), previews_base_config: { ...settingsOf(made, token), deploy_command: 'exit 1' },
      git_repository: { provider_type: 'github', provider_account_id: String(found.owner), provider_account_name: found.login, repo_id: String(found.id), repo_name: found.name, branch: MAIN },
    });
  }
}
const SAID = { success: 'deployed', fail: 'deployFailed', skipped: 'deploySkipped' };
/** Why it was not connected: 400 = what we sent is wrong and no permission of the company would help, no answer or a fault of Cloudflare = try later (also when the project is connected already), the rest is mostly the permission on GitHub. */
const whyNot = ({ status }, there) => (status === 400 ? 'ourFault' : there && [401, 403].includes(status) ? 'rights' : there || !status || status === 429 || status >= 500 ? 'tryLater' : 'notConnected');

/** @returns {Promise<{ url: string, aud: string, line: string, card: string, d1: string|null, connected: boolean, failed?: boolean }>} `failed` = it is connected, but the deploy did not work */
export async function addApp(cf, { name, title, admin, about = '', repo = '', data = false, sensitive = false, commit, dry = false }, { log, github, ask, given, token: setupKey, fetchImpl, wait }) {
  if (!NAME.test(name) || TAKEN.has(name)) throw new Stop('badName', { name });
  if (!title.trim() || title.length > 80) throw new Stop('badTitle');
  if (repo && !REPO.test(repo)) throw new Stop('noRepo', { repo });
  const office = await officeOf(cf), ensure = ensurer({ dry, log }), url = `https://${name}.${office.sub}.workers.dev`;
  // A Worker or a database of that name may be a public web of the company. Only what the office has in its list is taken, or what is still empty (a run that stopped halfway).
  const there = (await cf.list('/workers/workers')).find((w) => w.name === name), front = there && await lockOf(cf, there.id);
  const known = await cf.sql(office.db, 'SELECT a.aud, a.name, c.url, d.id AS data FROM apps a LEFT JOIN cards c ON c.aud = a.aud LEFT JOIN databases d ON d.aud = a.aud WHERE a.name = ?1 COLLATE NOCASE OR c.url = ?2 OR a.aud = ?3', [title.trim(), url, front?.aud ?? '']);
  const same = known.find((a) => a.aud === front?.aud);
  if (known.some((a) => a !== same)) throw new Stop('sameTitle', { title });
  if (there && !same && !await emptyWorker(cf, there.id)) throw new Stop('notOurs', { what: `Worker ${name}` });
  await noAddressLock(cf, there?.id, URL.parse(url).host);
  // A connected app keeps the databases and storages its command holds: without them its next approved change would not be put out, or it would run over an empty database.
  const linked = there ? await connectionOf(cf, there.id) : null, kept = readKept(linked?.production_settings, name), place = linked?.git_repository && `${linked.git_repository.provider_account_name}/${linked.git_repository.repo_name}`;
  if (repo && place && place.toLowerCase() !== repo.toLowerCase()) throw new Stop('otherRepo', { repo: place });
  const found = repo && !place ? await github(repo) ?? (() => { throw new Stop('noRepo', { repo }); })() : null; // asked before anything is made
  const keys = repo ? await deployKeys(cf, { ask, given, token: setupKey, fetchImpl, log }) : null, needed = keys && (!place || keys.wrong(linked.production_settings));
  if (dry && needed) await keys.look(); // T144: the plan says it already, with the link
  const deploy = !dry && needed ? await keys.current() : null; // asked before anything is made too
  // its copies are taken of a database the app really works with
  let d1 = (kept.d1.includes(same?.data) || !kept.d1.length ? same?.data : kept.d1[0]) ?? null;
  for (const id of new Set([...kept.d1, ...(d1 ? [d1] : [])])) if (id === office.db || (await cf.sql(office.db, 'SELECT aud FROM databases WHERE id = ?1', [id])).some((d) => d.aud !== front?.aud)) throw new Stop('notOurs', { what: `D1 ${id}` });
  if (same?.data && d1 !== same.data) log('otherData', { from: same.data, to: d1 });
  if (d1 && data) log('there', { what: `D1 ${d1}` });
  if (data && !d1) {
    const own = (await cf.list(`/d1/database?name=${name}`)).find((d) => d.name === name)?.uuid;
    if (own && !await emptyDatabase(cf, own)) throw new Stop('notOurs', { what: `D1 ${name}` });
    d1 = await database(cf, ensure, name);
  }
  const tag = await worker(cf, ensure, name), aud = await lock(cf, ensure, { name: `Teamwain app: ${name}`, worker: tag, policies: [office.people, office.guard], later: [office.guard], idps: office.idps });
  if (dry) { if (repo) log(place ? 'wouldPutOut' : 'wouldConnect', { repo }); return { url, aud: '', line: '', card: '', d1: null, connected: false }; }
  const at = new Date().toISOString();
  if (!same) { // nobody gets in by this: people are let in one by one on the page of the office
    await cf.sql(office.db, 'INSERT INTO apps (aud, name) VALUES (?1, ?2)', [aud, title.trim()]);
    await cf.sql(office.db, "INSERT INTO history (at, actor, action, app) VALUES (?1, ?2, 'add-app', ?3)", [at, admin, title.trim()]);
  }
  // Somebody removed it on the page People while it had sensitive data: the mark comes back with it. An older office has none of these tables.
  const tables = (await cf.sql(office.db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('marked', 'owners')")).map((r) => r.name), marks = tables.includes('marked');
  const marked = marks && (await cf.sql(office.db, 'SELECT thing FROM marked WHERE thing = ?1', [aud])).length > 0, secret = sensitive || marked;
  // Asked again inside the change: an administrator may take the mark off or say who is responsible at the same moment. Once they have said it, nobody else is written down as the owner. `CAST`: the documentation of D1 has parameters as texts, and '1' = 1 is not true in SQLite.
  const mark = marks && !sensitive ? 'EXISTS (SELECT 1 FROM marked WHERE thing = ?1 AND CAST(?6 AS INTEGER) = 1)' : '?6', owner = tables.includes('owners') ? "CASE WHEN EXISTS (SELECT 1 FROM owners WHERE aud = ?1) THEN '' ELSE ?4 END" : '?4';
  // An app from the older guide is in the list without a card. A mark is only put on here, an administrator takes it off on the page of the app; `updated_at` moves only with it.
  const card = [`INSERT INTO cards (aud, about, url, owner, repo, sensitive, updated_at) VALUES (?1, ?2, ?3, ${owner}, ?5, ${mark}, ?7) ON CONFLICT (aud) DO UPDATE SET url = COALESCE(NULLIF(cards.url, ''), excluded.url), sensitive = MAX(cards.sensitive, excluded.sensitive), updated_at = CASE WHEN cards.sensitive < excluded.sensitive THEN excluded.updated_at ELSE cards.updated_at END`, [aud, about, url, admin, repo, secret ? 1 : 0, at]];
  const line = ["INSERT INTO history (at, actor, action, app) SELECT ?1, ?2, 'card', a.name FROM apps a JOIN cards c ON c.aud = a.aud WHERE a.aud = ?3 AND c.sensitive = 1 AND c.updated_at = ?1", [at, admin, aud]]; // only when this run put the mark on
  if (same ? secret : marked) await cf.batch(office.db, [card, line]); else if (!same?.url || secret) await cf.sql(office.db, ...card); // together: a card without its line would never get one
  if (marked) await cf.sql(office.db, 'DELETE FROM marked WHERE thing = ?1 AND EXISTS (SELECT 1 FROM cards WHERE aud = ?1 AND sensitive = 1)', [aud]); // only while the card has it: the app may have been removed again a moment ago
  if (d1) await cf.sql(office.db, 'INSERT INTO databases (aud, id) VALUES (?1, ?2) ON CONFLICT (aud) DO UPDATE SET id = excluded.id', [aud, d1]);
  const made = putOutBy({ commit, name, team: office.team, aud, watch: office.watch, d1: kept.d1.length ? kept.d1 : d1 ? [d1] : [], r2: kept.r2, branch: kept.branch });
  let connected = false, failed = false;
  if (repo) {
    try { await connect(cf, { tag, made, there: linked, found, token: deploy }); connected = true; } catch (e) { if (e instanceof Stop) throw e; log(whyNot(e, linked?.git_repository), { repo, why: e.message }); }
    // a project that is connected and only did not start needs no permission and no line to copy
    const run = connected && await cf.call('POST', `/builds/workers/${tag}/builds`, { branch: linked?.git_repository?.branch ?? MAIN }).catch((e) => { log('notStarted', { repo, why: e.message }); return null; });
    if (deploy && connected) await keys.dropDead();
    if (run) {
      log('connected', { repo });
      const id = run.build_uuid, how = id ? (await outcomes(cf, [id], wait)).get(id) : null, link = id ? buildPage(cf, name, id) : url;
      failed = how === 'fail'; log(SAID[how] ?? 'deployRuns', { what: repo, link });
    }
  }
  return { url, aud, ...made, d1, connected, failed };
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
  if (token || line !== was.line || card !== was.card) await cf.call('PATCH', `/builds/workers/${tag}`, { production_settings: { ...(token ? { build_token_uuid: token } : {}), deploy_command: line, ...(card === was.card ? {} : { environment_variables: variablesOf(card, now.production_settings) }) } });
  const run = await cf.call('POST', `/builds/workers/${tag}/builds`, { branch: now.git_repository?.branch ?? MAIN });
  log('refreshed', { what: app.name });
  return run?.build_uuid ?? '';
}
/** After a new version of the office every connected app gets the lock of the same version and is put out again: the old and the new lock do not understand each other. One app that cannot be put out does not stop the others. `renew` = with a new key to put them out. @returns {Promise<{ left: string[], broken: string[] }>} apps that are not connected, apps where it did not work */
export async function refreshApps(cf, { commit, renew = false, dry = false }, { log, ask, given, token, fetchImpl, wait }) {
  if (!dry && !COMMIT.test(commit)) throw new Stop('notFilled', { word: 'commit' });
  const { db, watch } = await officeOf(cf), apps = await cf.sql(db, "SELECT a.name, COALESCE(c.url, '') AS url FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE a.aud <> COALESCE((SELECT json_extract(value, '$') FROM settings WHERE key = 'desk_aud'), '') ORDER BY a.name"), workers = await cf.list('/workers/workers'), left = [], broken = [], seen = [], started = new Map(); let refused = null;
  const failed = (app, e) => { broken.push(app.name); if ([401, 403].includes(e.status)) refused ??= e; log(dry ? 'wouldNotRefresh' : 'notRefreshed', { what: app.name, why: e.values?.why ?? e.message }); };
  for (const app of apps) try { seen.push(await connected(cf, app, workers)); } catch (e) { failed(app, e); }
  const keys = await deployKeys(cf, { ask, given, token, fetchImpl, renew, log }), needed = renew || seen.some((one) => isOurs(one) && keys.wrong(one.now.production_settings));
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
  for (const [id, how] of await outcomes(cf, [...started.keys()], wait)) { const { app, name } = started.get(id); if (how === 'fail') broken.push(app.name); works ||= how === 'success' && keys.ours(started.get(id).now.production_settings); log(SAID[how] ?? 'deployRuns', { what: app.name, link: buildPage(cf, name, id) }); }
  if (moved && works) { await keys.dropDead(); const free = await keys.dropBefore(async () => { const used = new Set(); for (const w of await cf.list('/workers/workers')) { const c = await connectionOf(cf, w.id); for (const s of [c?.production_settings, c?.previews_enabled && c.previews_base_config]) if (s?.build_token_uuid) used.add(s.build_token_uuid); } return used; }); if (renew && free) log('oldKey', { name: NAMES.deploy }); }
  return { left, broken };
}
