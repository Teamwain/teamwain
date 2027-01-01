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

/**
 * What it has no need for and what a look tells. Not everything can be asked: a right to write only does not show itself.
 * CH32, as the real Cloudflare answered on 30. 12. 2026: the narrow key gets 200 with an EMPTY list for the policies, the locks and the service tokens, 403 for the organization, 401 for D1, 403 for R2 and the tokens. So an empty list proves nothing;
 * a right to the locks shows itself by the organization, or by anything that is really in one of the lists.
 */
const LOCKS = ['organizations', 'policies', 'apps', 'service_tokens'].map((what) => ['Access', `/access/${what}`]), WIDER = [['D1', '/d1/database'], ['API tokens', '/tokens'], ['R2', '/r2/buckets']];
/** "Please enable R2": the key may, only the account has no storage. */
export const NO_STORAGE = 10042;
const rowsOf = (result) => [result?.buckets ?? result ?? []].flat(), codeOf = (e) => (e.status ? `HTTP ${e.status}${Number.isInteger(e.code) ? ` (${e.code})` : ''}` : 'no answer');
/**
 * What one address says to the key: `may` = it gave something, or the right is there and the storage is off | `empty` | `no` = 401, 403 | `unsure`.
 * @returns {Promise<{ how: string, line: string }>} `line` = for the record of the run: the address, the number of the answer and how many rows, never a value
 */
async function lookAt(own, path) {
  try { const { length } = rowsOf(await own.call('GET', path)); return { how: length ? 'may' : 'empty', line: `${path} HTTP 200, ${length ? `rows: ${length}` : 'empty'}` }; } catch (e) { return { how: e.code === NO_STORAGE ? 'may' : [401, 403].includes(e.status) ? 'no' : 'unsure', line: `${path} ${codeOf(e)}` }; }
}

/** Only the names we give ourselves, whole: a key of the company may begin with the same words. */
const OUR_NAME = new RegExp(`^${NAMES.deploy} \\(\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\)$`), OLD_NAME = new RegExp(`^${NAMES.accountDeploy}$`);

/** Is it a key of a person that gets into this account? `note(line)` = the record for IT: what Cloudflare answered, without any value. @returns {Promise<string>} its number at Cloudflare */
async function numberOf(value, { cf, token, fetchImpl, log, note = () => {} }) {
  const { account } = cf, link = deployKeyPage(account), own = cloudflare({ key: value, account, fetchImpl });
  if (value === token) { note('the same as the key of the setup'); throw new Stop('deploySame', { link }); } // it may do much more than put out programs
  if (!SHAPE.test(value)) { note('not in the shape of a key'); throw new Stop('deployRefused', { link }); }
  const res = await fetchImpl(VERIFY, { redirect: 'error', headers: { Authorization: `Bearer ${value}` }, signal: AbortSignal.timeout(LIMIT_MS) }), said = await res.json().catch(() => null);
  note(`/user/tokens/verify HTTP ${res.status}`);
  if (res.status >= 500 || res.status === 429) throw new Error(`Cloudflare ${res.status}: /user/tokens/verify`);
  if (!res.ok || said?.result?.status !== 'active' || !said.result.id) throw new Stop('deployRefused', { link });
  try { await own.call('GET', '/workers/subdomain'); } catch (e) { note(`/workers/subdomain ${codeOf(e)}`); if ([401, 403].includes(e.status)) throw new Stop('deployRefused', { link }); throw e; }
  const looks = []; for (const [name, path] of [...LOCKS, ...WIDER]) { const { how, line } = await lookAt(own, path); note(line); looks.push([name, how]); }
  const which = (how) => [...new Set(looks.filter(([, h]) => h === how).map(([name]) => name))];
  if (which('may').includes('Access')) throw new Stop('deploySame', { link }); // an older key of the setup: it would lie at Cloudflare with rights to the locks
  if (which('unsure').includes('Access')) throw new Stop('deployLater', {}); // N1: a key nobody could judge is not stored: with rights to the locks it would stay at Cloudflare
  const more = which('may'), unsure = which('unsure'); // it works, so it is taken, but it lies at Cloudflare: a wider one is said aloud with the way to a narrow one
  if (more.length) log('deployWide', { rights: more.join(', '), link });
  if (unsure.length) log('deployUnsure', { rights: unsure.join(', ') });
  return said.result.id;
}

/**
 * The keys that put out the apps in this account. Somebody is asked at most once, and only when it is needed: `ask(link)` gives what they pasted.
 * `given(link)` = the same for a plan, which asks nobody: what is there already, or nothing.
 * `renew` = a new one also when there is one (its person left the company, or it was deleted).
 */
export async function deployKeys(cf, { ask, given, token, fetchImpl, renew = false, log, note, now = Date.now() }) {
  const all = await cf.list('/builds/tokens'), named = (form) => all.filter((t) => form.test(t.build_token_name ?? '')).sort((a, b) => (a.build_token_name < b.build_token_name ? 1 : -1)).map((t) => t.build_token_uuid);
  const dead = named(OLD_NAME), ours = named(OUR_NAME), before = renew ? ours : ours.slice(1), known = new Set(all.map((t) => t.build_token_uuid));
  let asked = null, newest = null;
  const make = async () => {
    const value = String(await ask(deployKeyPage(cf.account)) ?? '').trim(), id = await numberOf(value, { cf, token, fetchImpl, log, note });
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
      if (value) await numberOf(value, { cf, token, fetchImpl, log, note }); else log('needDeploy', { name: DEPLOY_KEY });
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

/**
 * CH31: the second key was stored a moment ago and the app needs it right after the desk: a wrong one is said in the plan of the desk already. Only what is wrong with the key stops it: when Cloudflare does not answer or cannot say what the key may do, or no key is there yet, the plan of the app says it.
 */
export async function lookEarly(cf, { given, token, fetchImpl, log, note = () => {} }) {
  if (!given) return;
  try { await (await deployKeys(cf, { given: () => given, token, fetchImpl, log, note })).look(); } catch (e) { if (e instanceof Stop && e.word !== 'deployLater') throw e; note(`the second key was not checked: ${e instanceof Stop ? 'Cloudflare did not say what it may do' : codeOf(e)}`); }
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
