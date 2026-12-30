// core/office/deploy-key.mjs - T117 (#1257): the key by which Cloudflare puts out the apps, and how a deploy ended.
// It has to be the key of a person: "only user tokens are supported" (https://developers.cloudflare.com/workers/ci-cd/builds/configuration/#api-token). Tried 27. 12. 2026: with a key of the account every deploy ends in six seconds.
// So somebody makes it by a link where everything is chosen and pastes it once. It stays at Cloudflare, it is never shown and never written to a file here.
import { cloudflare, keyPage } from './cloudflare.mjs';
import { NAMES, Stop } from './parts.mjs';

export const DEPLOY_KEY = 'TEAMWAIN_DEPLOY_KEY';
const VERIFY = 'https://api.cloudflare.com/client/v4/user/tokens/verify', SHAPE = /^[\w-]{20,200}$/, LIMIT_MS = 30_000;
/** What the key may do: change programs and read which account it is in. */
const RIGHTS = [['workers_scripts', 'edit'], ['account_settings', 'read']];
export const deployKeyPage = (account) => keyPage(RIGHTS, NAMES.deploy, account);

/** What it has no need for and what a look tells. Not everything can be asked: a right to write only does not show itself. */
const WIDER = [['D1', '/d1/database?per_page=1'], ['R2', '/r2/buckets'], ['API tokens', '/tokens?per_page=1']];

/** Only the names we give ourselves, whole: a key of the company may begin with the same words. */
const OUR_NAME = new RegExp(`^${NAMES.deploy} \\(\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\)$`), OLD_NAME = new RegExp(`^${NAMES.accountDeploy}$`);

/** Is it a key of a person that gets into this account? @returns {Promise<string>} its number at Cloudflare */
async function numberOf(value, { account, token, fetchImpl, log }) {
  const link = deployKeyPage(account);
  if (value === token) throw new Stop('deploySame', { link }); // the key of the setup may do much more than put out programs
  if (!SHAPE.test(value)) throw new Stop('deployRefused', { link });
  const res = await fetchImpl(VERIFY, { redirect: 'error', headers: { Authorization: `Bearer ${value}` }, signal: AbortSignal.timeout(LIMIT_MS) }), said = await res.json().catch(() => null);
  if (res.status >= 500 || res.status === 429) throw new Error(`Cloudflare ${res.status}: /user/tokens/verify`);
  if (!res.ok || said?.result?.status !== 'active' || !said.result.id) throw new Stop('deployRefused', { link });
  try { await cloudflare({ key: value, account, fetchImpl }).call('GET', '/workers/subdomain'); } catch (e) { if ([401, 403].includes(e.status)) throw new Stop('deployRefused', { link }); throw e; }
  if (await cloudflare({ key: value, account, fetchImpl }).call('GET', '/access/policies').then(() => true, (e) => { if ([401, 403].includes(e.status)) return false; throw e; })) throw new Stop('deploySame', { link }); // an older key of the setup: it would lie at Cloudflare with rights to the locks. Only a clear "no" counts; its other rights cannot be read with the key itself
  const more = [], unsure = []; // it works, so it is taken, but it lies at Cloudflare: a wider one is said aloud with the way to a narrow one
  for (const [name, path] of WIDER) if (await cloudflare({ key: value, account, fetchImpl }).call('GET', path).then(() => true, (e) => { if (![401, 403].includes(e.status)) unsure.push(name); return false; })) more.push(name); // only 401 and 403 are a "no"
  if (more.length) log('deployWide', { rights: more.join(', '), link });
  if (unsure.length) log('deployUnsure', { rights: unsure.join(', ') });
  return said.result.id;
}

/**
 * The keys that put out the apps in this account. Somebody is asked at most once, and only when it is needed: `ask(link)` gives what they pasted.
 * `given(link)` = the same for a plan, which asks nobody: what is there already, or nothing.
 * `renew` = a new one also when there is one (its person left the company, or it was deleted).
 */
export async function deployKeys(cf, { ask, given, token, fetchImpl, renew = false, log, now = Date.now() }) {
  const all = await cf.list('/builds/tokens'), named = (form) => all.filter((t) => form.test(t.build_token_name ?? '')).sort((a, b) => (a.build_token_name < b.build_token_name ? 1 : -1)).map((t) => t.build_token_uuid);
  const dead = named(OLD_NAME), ours = named(OUR_NAME), before = renew ? ours : ours.slice(1), known = new Set(all.map((t) => t.build_token_uuid));
  let asked = null, newest = null;
  const make = async () => {
    const value = String(await ask(deployKeyPage(cf.account)) ?? '').trim(), id = await numberOf(value, { account: cf.account, token, fetchImpl, log });
    newest = id;
    const made = await cf.call('POST', '/builds/tokens', { build_token_name: `${NAMES.deploy} (${new Date(now).toISOString().slice(0, 19)})`, build_token_secret: value, cloudflare_token_id: id }); // the newest one is found by its name
    log('secret', { what: NAMES.deploy });
    return made.build_token_uuid;
  };
  const drop = async (ids) => { for (const id of ids) await cf.call('DELETE', `/builds/tokens/${id}`).catch(() => {}); };
  return {
    current: () => (asked ??= !renew && ours.length ? Promise.resolve(ours[0]) : make()),
    /** The plan: would somebody be asked, and is what they prepared any good? Said before anything is put out, writes nothing. */
    look: async () => {
      if (!renew && ours.length) return;
      const value = String(await given(deployKeyPage(cf.account)) ?? '').trim();
      if (value) await numberOf(value, { account: cf.account, token, fetchImpl, log }); else log('needDeploy', { name: DEPLOY_KEY });
    },
    /** Does this connection need the newest of our keys? One that somebody chose by hand stays; one that is gone, never worked or was replaced does not. */
    wrong: (settings) => { const has = settings?.build_token_uuid; return !has || !known.has(has) || dead.includes(has) || before.includes(has); },
    /** The key of the account, which never put anything out. What does not go away harms nothing. */
    dropDead: () => (async () => {
      if (!dead.length) return;
      for (const t of (await cf.list('/tokens')).filter((x) => x.name === NAMES.accountDeploy)) await cf.call('DELETE', `/tokens/${t.id}`); // the living key first: when this fails, the next run still finds it by the other half
      await drop(dead);
    })().catch(() => {}),
    /** Is it put out by the newest of ours after this run, not by one somebody chose? */
    ours: (settings) => { const has = settings?.build_token_uuid; return !has || !known.has(has) || dead.includes(has) || ours.includes(has); },
    /** Our older ones, once a deploy with the newest worked. One that anything in the account still uses stays. `usedNow()` = the keys all the connections have now. @returns {Promise<boolean>} may whoever made the older ones delete them too? */
    dropBefore: async (usedNow) => {
      if (!before.length) return false;
      const used = await usedNow().catch(() => null); if (!used) return false;
      await drop(before.filter((id) => !used.has(id)));
      return !before.some((id) => used.has(id)) && !all.some((t) => before.includes(t.build_token_uuid) && t.cloudflare_token_id === newest); // the same key pasted again is not an older one
    },
  };
}

const PAUSE_MS = 5000, LOOKS = 48;
export const buildPage = (cf, name, id) => `https://dash.cloudflare.com/${cf.account}/workers/services/view/${name}/production/builds/${id}`;
/** How the started deploys ended. It waits up to four minutes for all of them together and asks about one at a time: Cloudflare works on them in a row. @param {string[]} ids @returns {Promise<Map<string, 'success'|'fail'|'skipped'|null>>} `null` = it still runs, or Cloudflare does not say */
export async function outcomes(cf, ids, wait) {
  const ended = new Map(); let looks = LOOKS;
  for (const id of ids) for (ended.set(id, null); ;) {
    const said = await cf.call('GET', `/builds/builds/${id}`).catch((e) => ({ over: e.status >= 400 && e.status < 500 && e.status !== 429 }));
    if (said?.build_outcome) ended.set(id, said.build_outcome === 'success' ? 'success' : ['skipped', 'cancelled'].includes(said.build_outcome) ? 'skipped' : 'fail'); // a newer one took its place or somebody stopped it
    if (said?.build_outcome || said?.over || (looks -= 1) < 0) break;
    await wait(PAUSE_MS);
  }
  return ended;
}
