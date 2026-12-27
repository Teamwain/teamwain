// core/office/app.mjs - T103j (#1203): one more app of the company, in one go: its own name, its own lock, its own database, its line in the list, and the repository connected so that an approved change puts itself out.
// The deploy command is the approved card (core/security/internal-guard.mjs): it lives in Cloudflare, never in the repository of the app.
import { BRANCH, saidBy } from './command.mjs';
import { BUCKET, database, DATABASE, emptyDatabase, emptyWorker, ensurer, key, lock, lockOf, NAMES, noAddressLock, sameRule, Stop, worker, WORKERS } from './parts.mjs';
import { deployLine } from './setup.mjs';

const NAME = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/, COMMIT = /^[0-9a-f]{40}$/, REPO = /^([A-Za-z0-9-]{1,39})\/([\w.-]{1,100})$/;
const DB = /^[0-9a-f-]{36}$/, STORE = /^(?:(?:eu|fedramp)\/)?[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
/** What the deploy command of a connected app holds; everything wrong with it is said here, before the first write. */
function readKept(line, name) {
  let said;
  try { said = saidBy(line); } catch (e) { throw new Stop('badCommand', { name, why: e.message }); }
  if (!said) throw new Stop('otherCommand', { name });
  return said;
}
/** Does the command tell the app this number of the watcher? An app from the older guide has none, nobody watches it by that and nothing has to change. */
function watches(line, id) { try { const said = saidBy(line); return said !== null && (!said.watch || said.watch === id); } catch { return false; } }
const MAIN = 'main', TAKEN = new Set([...Object.values(WORKERS), DATABASE, BUCKET]); // an app called "people" would get the list of people as its database

/** The deploy command of one app, filled in. Nothing but the known shapes gets into it, it is run by a shell. */
export function cardLine({ commit, name, team, aud, watch, d1 = [], r2 = [], branch = '' }) {
  const shapes = [[commit, COMMIT], [name, NAME], [team, /^[a-z0-9-]+\.cloudflareaccess\.com$/], [aud, /^[0-9a-f]{64}$/], [watch, /^[0-9a-f]{32}\.access$/], ...d1.map((v) => [v, DB]), ...r2.map((v) => [v, STORE]), ...(branch ? [[branch, BRANCH]] : [])];
  if (shapes.some(([v, form]) => !form.test(v ?? ''))) throw new Stop('notFilled', { word: 'deploy command' });
  return deployLine().replace('SET_TEAMWAIN_COMMIT', commit).replace('SET_APP_SLUG', name).replace('SET_TEAM_DOMAIN', team).replace('SET_ACCESS_AUD', `${aud} --watch ${watch}${d1.map((v) => ` --d1 ${v}`).join('')}${r2.map((v) => ` --r2 ${v}`).join('')}${branch ? ` --branch ${branch}` : ''}`);
}

/** What the office already has; without it there is nowhere to add an app. */
async function officeOf(cf) {
  const one = (list, name) => list.find((x) => x.name === name), [db, rules, tokens, org, idps] = [one(await cf.list(`/d1/database?name=${DATABASE}`), DATABASE), await cf.list('/access/policies'), await cf.list('/access/service_tokens'), await cf.call('GET', '/access/organizations').catch(() => null), await cf.list('/access/identity_providers')];
  const office = { db: db?.uuid, people: one(rules, NAMES.people) ?? rules.find((p) => p.include?.[0]?.external_evaluation?.evaluate_url?.startsWith(`https://${WORKERS.gate}.`)), guard: one(rules, NAMES.watch), watch: one(tokens, NAMES.watch)?.client_id, team: org?.auth_domain, idps: idps.filter((p) => p.type !== 'cloudflare').map((p) => p.id) };
  if (Object.values(office).some((v) => !v)) throw new Stop('noOffice');
  for (const [rule, kind] of [[office.people, 'external_evaluation'], [office.guard, 'service_token']]) if (!sameRule(rule, { decision: kind === 'service_token' ? 'non_identity' : 'allow', include: [{ [kind]: {} }] })) throw new Stop('changedRule', { name: rule.name }); // e.g. somebody opened it to everybody
  return { ...office, sub: (await cf.call('GET', '/workers/subdomain')).subdomain };
}

const settingsOf = (line, token) => ({ build_command: '', deploy_command: line, build_token_uuid: token, build_caching_enabled: false, environment_variables: { SKIP_DEPENDENCY_INSTALL: { value: '1', is_secret: false } } });

/** The key by which Cloudflare puts out the apps. It can change programs, not data and not locks. */
async function buildToken(cf, log) {
  const there = (await cf.list('/builds/tokens')).find((t) => t.build_token_name === NAMES.deploy);
  if (there) return there.build_token_uuid;
  const made = await key(cf, NAMES.deploy, ['Workers Scripts Write', 'Account Settings Read'], (value, id) => cf.call('POST', '/builds/tokens', { build_token_name: NAMES.deploy, build_token_secret: value, cloudflare_token_id: id }));
  log('secret', { what: NAMES.deploy });
  return made.build_token_uuid;
}

const connectionOf = (cf, tag) => cf.call('GET', `/builds/workers/${tag}`).catch((e) => { if (e.status === 404) return null; throw e; });
/** Connects the repository: only its main branch, no previews (they would run unapproved code), no memory between builds. */
async function connect(cf, { tag, repo, line, github, log }) {
  const there = await connectionOf(cf, tag);
  if (there?.git_repository) {
    if (`${there.git_repository.provider_account_name}/${there.git_repository.repo_name}`.toLowerCase() !== repo.toLowerCase()) throw new Stop('otherRepo', { repo: `${there.git_repository.provider_account_name}/${there.git_repository.repo_name}` });
    await cf.call('PATCH', `/builds/workers/${tag}`, { previews_enabled: false, production_settings: { deploy_command: line, build_caching_enabled: false } });
  } else {
    const found = await github(repo), token = await buildToken(cf, log);
    if (!found) throw new Stop('noRepo', { repo });
    await cf.call('POST', '/builds/workers', {
      script_tag: tag, previews_enabled: false, production_settings: settingsOf(line, token), previews_base_config: { ...settingsOf(line, token), deploy_command: 'exit 1' },
      git_repository: { provider_type: 'github', provider_account_id: String(found.owner), provider_account_name: found.login, repo_id: String(found.id), repo_name: found.name, branch: MAIN },
    });
  }
  await cf.call('POST', `/builds/workers/${tag}/builds`, { branch: there?.git_repository?.branch ?? MAIN });
}

/** @returns {Promise<{ url: string, aud: string, line: string, d1: string|null, connected: boolean }>} */
export async function addApp(cf, { name, title, admin, about = '', repo = '', data = false, sensitive = false, commit, dry = false }, { log, github }) {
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
  const now = there ? (await connectionOf(cf, there.id))?.production_settings?.deploy_command ?? '' : '', kept = readKept(now, name);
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
  if (dry) return { url, aud: '', line: '', d1: null, connected: false };
  const at = new Date().toISOString();
  if (!same) { // nobody gets in by this: people are let in one by one on the page of the office
    await cf.sql(office.db, 'INSERT INTO apps (aud, name) VALUES (?1, ?2)', [aud, title.trim()]);
    await cf.sql(office.db, "INSERT INTO history (at, actor, action, app) VALUES (?1, ?2, 'add-app', ?3)", [at, admin, title.trim()]);
  }
  if (!same?.url) await cf.sql(office.db, "INSERT INTO cards (aud, about, url, owner, repo, sensitive, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT (aud) DO UPDATE SET url = excluded.url", [aud, about, url, admin, repo, sensitive ? 1 : 0, at]); // an app from the older guide is in the list without a card
  if (d1) await cf.sql(office.db, 'INSERT INTO databases (aud, id) VALUES (?1, ?2) ON CONFLICT (aud) DO UPDATE SET id = excluded.id', [aud, d1]);
  const line = cardLine({ commit, name, team: office.team, aud, watch: office.watch, d1: kept.d1.length ? kept.d1 : d1 ? [d1] : [], r2: kept.r2, branch: kept.branch });
  let connected = false;
  if (repo) {
    try { await connect(cf, { tag, repo, line, github, log }); connected = true; log('connected', { repo }); } catch (e) { if (e instanceof Stop) throw e; log('notConnected', { repo, why: e.message }); }
  }
  return { url, aud, line, d1, connected };
}

/** After a new version of the office every connected app gets the lock of the same version and is put out again: the old and the new lock do not understand each other. @returns {Promise<string[]>} apps that are not connected */
export async function refreshApps(cf, { commit }, { log }) {
  if (!COMMIT.test(commit)) throw new Stop('notFilled', { word: 'commit' });
  const office = await officeOf(cf), apps = await cf.sql(office.db, "SELECT a.name, COALESCE(c.url, '') AS url FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE a.aud <> COALESCE((SELECT json_extract(value, '$') FROM settings WHERE key = 'desk_aud'), '') ORDER BY a.name"), workers = await cf.list('/workers/workers'), left = [];
  for (const app of apps) {
    const name = URL.parse(app.url)?.host.split('.')[0], tag = name && workers.find((w) => w.name === name)?.id, now = tag && await cf.call('GET', `/builds/workers/${tag}`).catch(() => null), line = now?.production_settings?.deploy_command ?? '';
    // The watcher may have a new number since. The line is read back like the shell reads it: when the new number is not there, the app is said to be left, not refreshed.
    const next = `V=${commit}${line.slice(42)}`.replace(/(--watch(?:=|\s+)["']?)[0-9a-f]{32}\.access(?![\w.])/, `$1${office.watch}`);
    if (!/^V=[0-9a-f]{40} && /.test(line) || !watches(next, office.watch)) { left.push(app.name); continue; }
    if (next !== line) await cf.call('PATCH', `/builds/workers/${tag}`, { production_settings: { deploy_command: next } });
    await cf.call('POST', `/builds/workers/${tag}/builds`, { branch: now.git_repository?.branch ?? MAIN });
    log('refreshed', { what: app.name });
  }
  return left;
}
