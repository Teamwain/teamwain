// core/office/parts.mjs - T103j (#1203): "it is there, or make it" for every thing the office needs in the Cloudflare account of the company. Everything is found by its name, so the setup may be run again at any time.
// Nothing of the company is changed or deleted: what exists stays as it is, and what looks different is reported.

/** The period of the copies. The same number as COPY_DAYS in src/retention.mjs of the office, which core does not import (coupling gate); a test compares them. */
export const COPY_DAYS = 90;
export const DATABASE = 'people', BUCKET = 'company-copies', WORKERS = Object.freeze({ gate: 'people-gate', core: 'company-core', admin: 'people-admin', desk: 'company-desk' });
export const NAMES = Object.freeze({ people: 'Teamwain: people of the company', members: 'Teamwain: administrators', watch: 'Teamwain: watcher', server: 'Teamwain: company server', admin: 'Teamwain: administration', desk: 'Teamwain: desk', gate: 'Teamwain: gate (public)', apps: 'Teamwain: previous version of an app back', data: 'Teamwain: copies of data', deploy: 'Teamwain: deploys the apps', accountDeploy: 'Teamwain: puts out the apps' });
const EU = { headers: { 'cf-r2-jurisdiction': 'eu' } };

export class Stop extends Error { constructor(word, values = {}) { super(word); this.word = word; this.values = values; } }

/** `ensure(what, find, make)`: `null` from a dry run means "would be made". A dry run writes nothing, `ensure.dry` says so to everything that would change something that is there. */
export function ensurer({ dry, log }) {
  return Object.assign(async (what, find, make) => {
    const there = await find();
    log(there ? 'there' : dry ? 'would' : 'made', { what });
    return there ?? (dry ? null : make());
  }, { dry, log });
}

export async function database(cf, ensure, name = DATABASE) {
  const one = await ensure(`D1 ${name}`, async () => (await cf.list(`/d1/database?name=${name}`)).find((d) => d.name === name), () => cf.call('POST', '/d1/database', { name, jurisdiction: 'eu' }));
  return one?.uuid ?? null;
}

const COPIES_RULE = 'teamwain-copies', OLD_RULE = { id: 'teamwain-half-year', days: 180 }; // until 0.7.2 the setup gave a new storage half a year
const deletesAfter = (days, id = COPIES_RULE) => ({ id, enabled: true, conditions: { prefix: '' }, deleteObjectsTransition: { condition: { type: 'Age', maxAge: days * 86_400 } } });
const isRule = (r, days) => { const c = r.deleteObjectsTransition?.condition; return r.enabled === true && !r.conditions?.prefix && c?.type === 'Age' && c.maxAge === days * 86_400; };
/** May a file of a copy (`<app>/<day>-<number>.sql`, `office/…` for the office itself) start with this prefix? */
const ofCopies = (given, prefix = given ?? '') => (prefix.includes('/') ? /^(?:office|[0-9a-f]{64})\/[\d-]*[.sql]*$/.test(prefix) : 'office'.startsWith(prefix) || /^[0-9a-f]{1,64}$/.test(prefix));
/** A rule that deletes copies before COPY_DAYS. One by a date does too, and what we cannot read counts as one: better no promise than a wrong one. */
const isShorter = (r) => { const c = r.deleteObjectsTransition?.condition; return Boolean(r.deleteObjectsTransition) && r.enabled !== false && ofCopies(r.conditions?.prefix) && !(c?.type === 'Age' && c.maxAge >= COPY_DAYS * 86_400); };
/** The storage of the copies, where Cloudflare deletes every file after COPY_DAYS (files that are there already too). The rule is changed only in a storage this setup made: it has our rule, or it is empty and without any rule about deleting, i.e. left by a run that stopped halfway.
 * No lock against deletion (bucket lock) on purpose: it would win over everything and the company could not delete a copy when a person asks for it (T142, #1299). A rule of the company that deletes copies sooner stays too, only the period is not promised then.
 * @returns {Promise<boolean|null>} does the period hold? `null` = a dry run would make it */
export async function bucket(cf, ensure) {
  const at = `/r2/buckets/${BUCKET}`, none = (value) => (e) => { if (e.status === 404) return value; throw e; };
  if (!await ensure(`R2 ${BUCKET}`, () => cf.call('GET', at, undefined, EU).catch(none(null)), () => cf.call('POST', '/r2/buckets', { name: BUCKET }, EU))) return null;
  const rules = (await cf.call('GET', `${at}/lifecycle`, undefined, EU).catch(none(null)))?.rules ?? [], own = rules.find((r) => [COPIES_RULE, OLD_RULE.id].includes(r.id));
  const sooner = rules.find((r) => r !== own && isShorter(r)), holds = (yes) => { if (!sooner) return yes; ensure.log('shorterRule', { what: BUCKET, days: COPY_DAYS, rule: sooner.id }); return false; };
  if (own && isRule(own, COPY_DAYS)) return holds(true);
  const empty = async () => { const files = await cf.call('GET', `${at}/objects?per_page=1`, undefined, EU); return Array.isArray(files) && files.length === 0; };
  const ours = own ? own.id === OLD_RULE.id && isRule(own, OLD_RULE.days) : !rules.some((r) => r.deleteObjectsTransition) && await empty();
  if (!ours) { ensure.log('otherStorage', { what: BUCKET, days: COPY_DAYS }); return false; }
  ensure.log(ensure.dry ? 'wouldEnd' : 'end', { what: BUCKET, days: COPY_DAYS });
  if (ensure.dry) return holds(null);
  await cf.call('PUT', `${at}/lifecycle`, { rules: [...rules.filter((r) => r !== own), deletesAfter(COPY_DAYS)] }, EU); // replaces all of them, so the others go back as they were
  return holds(true);
}

/** An empty Worker with the name, so that its lock exists before its code. @returns {Promise<string|null>} its lasting number */
export async function worker(cf, ensure, name) {
  const one = await ensure(`Worker ${name}`, async () => (await cf.list('/workers/workers')).find((w) => w.name === name), () => cf.call('POST', '/workers/workers', { name }));
  return one?.id ?? null;
}

export async function signIns(cf, ensure) {
  const all = await cf.list('/access/identity_providers'), of = (type) => all.find((p) => p.type === type);
  const code = await ensure('One-time PIN', async () => of('onetimepin'), () => cf.call('POST', '/access/identity_providers', { name: 'One-time PIN', type: 'onetimepin', config: {} }));
  // Members only: anybody can make an account at Cloudflare, so an account there proves nothing about a colleague.
  const own = await ensure('Cloudflare sign-in', async () => of('cloudflare'), () => cf.call('POST', '/access/identity_providers', { name: 'Cloudflare', type: 'cloudflare', config: { restrict_to_account_members: true } }));
  // Who may into the administration is decided by the rule (members of this account), not by the way of signing in. A wide one is said all the same: a rule of the company may stand on it.
  if (own && of('cloudflare') && own.config?.restrict_to_account_members !== true) ensure.log('openSignIn', { name: own.name ?? 'Cloudflare' });
  return { people: [...all.filter((p) => !['cloudflare', 'onetimepin'].includes(p.type)).map((p) => p.id), ...(code ? [code.id] : [])], members: own ? [own.id] : [] };
}

/** Does a rule in Cloudflare let in the same people as ours? Its name does not say it: an older guide named them otherwise, and somebody may have opened ours to everybody. */
export function sameRule(there, ours) {
  const [got, want] = [there?.include ?? [], ours.include];
  return there?.decision === ours.decision && got.length === want.length && want.every((w, i) => { const [[kind, values]] = Object.entries(w), has = got[i]?.[kind]; return has !== undefined && Object.entries(values).every(([k, v]) => has[k] === undefined || has[k] === v); });
}
/** @returns {Promise<{ id: string|null, name: string, decision: string, include: object[] }>} `id: null` = a dry run would make it */
export async function policy(cf, ensure, name, body) {
  const one = await ensure(`Access policy "${name}"`, async () => { const all = await cf.list('/access/policies'); return all.find((p) => p.name === name) ?? all.find((p) => sameRule(p, body)); }, () => cf.call('POST', '/access/policies', { name, ...body }));
  if (one && !sameRule({ ...body, ...one }, body)) {
    // The machine sign-in was deleted and made again: its rule still names the old one, so it lets in nobody. That is no change of a person. A rule somebody made narrower (`require`, `exclude`) is one: written again it would lose that.
    const old = one.include?.length === 1 && one.include[0].service_token?.token_id;
    if (!old || !body.include[0].service_token || one.decision !== body.decision || one.require?.length || one.exclude?.length || (await cf.list('/access/service_tokens')).some((t) => t.id === old)) throw new Stop('changedRule', { name: one.name });
    ensure.log(ensure.dry ? 'would' : 'made', { what: `Access policy "${one.name}"` });
    if (!ensure.dry) await cf.call('PUT', `/access/policies/${one.id}`, { name: one.name, decision: body.decision, include: body.include });
  }
  return { ...body, name, id: one?.id ?? null };
}

/** Which lock really stands in front of a Worker, whatever it is called: a company set up by hand has one too, and Cloudflare does not say which of two would count. */
export async function lockOf(cf, id) {
  const all = (await cf.list('/access/apps')).filter((a) => (a.destinations ?? []).some((d) => d.type === 'worker' && d.worker_id === id));
  if (all.length > 1) throw new Stop('twoLocks', { names: all.map((a) => a.name).join(', ') });
  return all[0] ?? null;
}
/** What Cloudflare fills in by itself; everything else of a lock that is there goes back unchanged, because a change replaces the whole lock. */
const FILLED = new Set(['id', 'uid', 'aud', 'created_at', 'updated_at', 'policies']);
/** Addresses a lock is written down with, the older way of Cloudflare: it does not say which program it protects. */
const placesOf = (app) => [app.domain, ...(app.self_hosted_domains ?? []), ...(app.destinations ?? []).filter((d) => (d.type ?? 'public') === 'public').map((d) => d.uri)].filter(Boolean).map((u) => String(u).replace(/^https?:\/\//, '').split('/')[0].replace(/:\d+$/, '').toLowerCase());
/** "*.acme.workers.dev" stands in front of every program of the company. */
const covers = (place, address) => new RegExp(`^${place.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(address);
/** Is there a lock in front of the address already, written down with it and not with the program? Asked before the first change. */
export async function noAddressLock(cf, id, address) {
  if (id && await lockOf(cf, id)) return;
  for (const a of await cf.list('/access/apps')) {
    const place = placesOf(a).find((p) => covers(p, address));
    if (place) throw new Stop(place.includes('*') ? 'starLock' : 'addressLock', { name: a.name, address }); // one with a star guards other addresses too, nobody may be told to take it away
  }
}
/** Does the lock stand in front of another program too? */
export const others = (app, id) => (app.destinations ?? []).some((d) => d.type === 'worker' && d.worker_id !== id);
/** What stands behind the lock of the Worker `id` and is not that app: addresses besides `own` and anything that is no address and no program of it (all Workers, a private network). A sign-in of an AI would hold there too. */
export const strangeAt = (app, id, own) => [...new Set([...placesOf(app).filter((p) => !own.includes(p)), ...(app.destinations ?? []).filter((d) => (d.type ?? 'public') !== 'public' && !(['worker', 'preview_worker'].includes(d.type) && d.worker_id === id)).map((d) => d.type)])];
/** Addresses of its own the company gave to a Worker ("Custom domains"). */
export const domainsOf = async (cf, name) => (await cf.list('/workers/domains')).filter((d) => d.service === name).map((d) => d.hostname.toLowerCase());
/** What of a lock that is there is sent back with a change. */
const asSent = (app) => Object.fromEntries(Object.entries(app).filter(([k, v]) => v !== null && !FILLED.has(k)));
/** May AI tools sign in at this lock in the name of a person ("Managed OAuth" of Cloudflare)? Without the word `enabled` it is on. */
export const aiMaySignIn = (app) => Boolean(app.oauth_configuration) && app.oauth_configuration.enabled !== false;
const heart = (app) => JSON.stringify([(app.policies ?? []).map((r) => r.id ?? r), (app.destinations ?? []).map((d) => [d.type, d.worker_id ?? d.uri]), app.allowed_idps ?? [], app.session_duration ?? '']);
/** Switches that on or off (T210, #1421) and nothing else: Cloudflare replaces the whole lock, so everything goes back as it was, and the answer has to say the same. People sign in as before, says its documentation. */
export async function setAiSignIn(cf, id, on) {
  const app = await cf.call('GET', `/access/apps/${id}`);
  if (aiMaySignIn(app) === on) return;
  const now = await cf.call('PUT', `/access/apps/${id}`, { ...asSent(app), policies: (app.policies ?? []).map((r, i) => ({ id: r.id ?? r, precedence: r.precedence ?? i + 1 })), oauth_configuration: { ...app.oauth_configuration, enabled: on } });
  if (aiMaySignIn(now) !== on || heart(now) !== heart(app)) throw new Stop('askNotSet', { name: app.name });
}
/** The lock in front of one Worker: every address of it. `policies` = rules from `policy()`. `later` = those of them that may be added to a lock which is there already; any other missing one was taken away by a person, for example in an emergency, and only a person gives it back. @returns {Promise<string|null>} its number (`aud`) */
export async function lock(cf, ensure, { name, worker: id, policies, idps, session = '24h', later = [] }) {
  const body = {
    name, type: 'self_hosted', destinations: [{ type: 'worker', worker_id: id }], policies: policies.map((p, i) => ({ id: p.id, precedence: i + 1 })),
    allowed_idps: idps, auto_redirect_to_identity: idps?.length === 1, session_duration: session, app_launcher_visible: false, http_only_cookie_attribute: true,
  };
  const find = async () => { const own = id && await lockOf(cf, id); if (!own && (await cf.list('/access/apps')).some((a) => a.name === name)) throw new Stop('otherLock', { name }); if (own && others(own, id)) throw new Stop('sharedLock', { name: own.name }); return own; };
  let app = await ensure(`Access "${name}"`, find, () => cf.call('POST', '/access/apps', body));
  if (!app) return null; // a dry run
  const same = (rule, p) => (rule.id ?? rule) === p.id || sameRule(rule, p), missing = () => policies.filter((p) => !(app.policies ?? []).some((r) => same(r, p)));
  if ((app.policies ?? []).some((r) => !policies.some((p) => same(r, p)))) throw new Stop('otherRules', { name: app.name }); // somebody let more people in: only a person may decide about that
  const gone = missing().find((p) => !later.includes(p));
  if (gone) throw new Stop('missingRule', { name: app.name, rule: gone.name });
  if (missing().length) {
    ensure.log(ensure.dry ? 'would' : 'made', { what: `Access "${app.name}" + "${missing()[0].name}"` });
    if (ensure.dry) return app.aud;
    const rules = [...(app.policies ?? []).map((r) => r.id ?? r), ...missing().map((p) => p.id)], places = app.destinations.length;
    app = await cf.call('PUT', `/access/apps/${app.id}`, { ...asSent(app), policies: rules.map((rule, i) => ({ id: rule, precedence: i + 1 })) });
    if (missing().length || (app.destinations ?? []).length < places) throw new Stop('otherRules', { name: app.name });
  }
  if (!/^[0-9a-f]{64}$/.test(app.aud ?? '')) throw new Stop('noNumber', { name: app.name });
  return app.aud;
}

/** Is there really nothing yet? A Worker or a database which the office does not know may be taken only when it is empty, i.e. left by a run that stopped halfway; anything else belongs to somebody else in the company. */
export const emptyWorker = async (cf, id) => (await cf.call('GET', `/workers/workers/${id}/versions?per_page=1`)).length === 0;
export const emptyDatabase = async (cf, id) => (await cf.sql(id, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' LIMIT 1")).length === 0;

/** A machine sign-in. The secret is shown by Cloudflare only once, so it is either new here or the old one stays where it is. */
export async function machine(cf, ensure, name) {
  let fresh = null;
  const one = await ensure(`Service token "${name}"`, async () => (await cf.list('/access/service_tokens')).find((t) => t.name === name), async () => { fresh = await cf.call('POST', '/access/service_tokens', { name, duration: '8760h' }); return fresh; });
  return { token: one?.id ?? null, id: one?.client_id ?? null, secret: fresh?.client_secret ?? null };
}
/** A new secret of a machine sign-in. The old one works for another hour: when the run stops before the new one is stored, nothing goes dark and the same command puts it right. */
export const newSecret = async (cf, token, now = Date.now()) => (await cf.call('POST', `/access/service_tokens/${token}/rotate`, { previous_client_secret_expires_at: new Date(now + 3_600_000).toISOString() })).client_secret;

/** A key of the account that can do only `rights` (names of Cloudflare; a missing one stops it below, so the total of their list, which its API does not promise to fit, need not). It is stored first (`store(value)`), and only then an older one of the same name is deleted. */
export async function key(cf, name, rights, store) {
  const groups = await cf.list('/tokens/permission_groups', { counted: false }), ids = rights.map((r) => groups.find((g) => g.name === r && (g.scopes ?? []).includes('com.cloudflare.api.account'))?.id ?? (() => { throw new Stop('noRight', { right: r }); })());
  const old = (await cf.list('/tokens')).filter((t) => t.name === name);
  const made = await cf.call('POST', '/tokens', { name, policies: [{ effect: 'allow', resources: { [`com.cloudflare.api.account.${cf.account}`]: '*' }, permission_groups: ids.map((id) => ({ id })) }] });
  const stored = await store(made.value, made.id);
  for (const t of old) await cf.call('DELETE', `/tokens/${t.id}`);
  return stored;
}
