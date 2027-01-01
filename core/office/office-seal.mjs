// core/office/office-seal.mjs - T285 (#1650): `OFFICE_SEAL`, the secret that opens the keys the office keeps in its database (templates/.../src/office/seal.mjs). Two programs of the office have it and Cloudflare never gives its value back,
// so when one of them has lost it, only a new one for both helps, and every key sealed with the old one is lost. That is said before the first change and done only when a person agrees.
import { randomBytes } from 'node:crypto';
import { terminalIo } from '#core/setup/prompt.mjs';
import { CloudflareError } from './cloudflare.mjs';
import { Stop, WORKERS } from './parts.mjs';
import { say } from './words.mjs';

const SEAL = 'OFFICE_SEAL', PLACES = [WORKERS.core, WORKERS.admin];
/** Settings of the office with a sealed `key` in them, and what people call them. The key for Microsoft is not here: the office makes itself a new one (office-key.mjs). */
export const SEALED = Object.freeze({ ai: 'AI', notion: 'Notion', slack: 'Slack', dropbox: 'Dropbox' });
/** What `log('sealNew')` gives back when a person has already said yes to this very sentence, with the same program and the same keys (the approved plan of the workflow, actions.mjs). */
export const AGREED = Symbol('agreed');

export const secretsOf = async (cf, name) => (await cf.call('GET', `/workers/scripts/${name}/secrets`)).map((s) => s.name);
export const putSecret = (cf, name, secret, text) => cf.call('PUT', `/workers/scripts/${name}/secrets`, { name: secret, text, type: 'secret_text' });

/** The programs without the seal; one that is not there or has no code yet has none. */
async function without(cf) {
  const out = [];
  for (const name of PLACES) if (!(await secretsOf(cf, name).catch((e) => { if (e.status === 404) return []; throw e; })).includes(SEAL)) out.push(name);
  return out;
}
const hasKey = (text) => { try { return Boolean(JSON.parse(text)?.key); } catch { return false; } };
/** The stored keys by the names people know, '' = none. */
async function keysIn(cf, db) {
  const kept = (await cf.sql(db, `SELECT key, value FROM settings WHERE key IN (${Object.keys(SEALED).map((k) => `'${k}'`).join(', ')}) ORDER BY key`)).filter((r) => hasKey(r.value));
  return kept.map((r) => SEALED[r.key]).join(', ');
}
/** What a new seal would destroy now; `null` = nothing. Lost at both places = the stored keys cannot be opened already, a new one takes nothing away. */
async function atRisk(cf, db, missing) {
  const what = db && missing.length === 1 ? await keysIn(cf, db) : '';
  return what ? { where: missing[0], what } : null;
}
/** Is it the same loss? A "yes" holds only for the program and the keys the person has read. */
export const sameLoss = (a, b) => Boolean(a && b) && a.where === b.where && a.what === b.what;

/** Asked in the window of the person; where nobody can answer, it is a no. */
export async function askTerminal(question, { input = process.stdin, output = process.stdout } = {}) {
  if (!input.isTTY) return false;
  const io = terminalIo(input, output);
  try { return /^(?:ano|yes|ja)$/i.test((await io.ask(question)).trim()); } finally { io.close(); }
}

/** Before the first change: says what would be lost and asks. A plan only says it. @returns {Promise<{ where: string, what: string }|null>} the loss a person agreed to */
export async function sealGuard(cf, db, { dry, log, lang, confirm = askTerminal }) {
  const risk = db ? await atRisk(cf, db, await without(cf)) : null;
  if (!risk) return null;
  if (log('sealNew', risk) === AGREED) return risk;
  if (dry) return null;
  if (await confirm(say(lang)('sealAsk')) !== true) throw new Stop('sealStop', risk);
  return risk;
}

/** The same seal for both programs, when one of them has none. `agreed` = what sealGuard gave. @returns {Promise<{ made: boolean, lost?: string }>} was a new one made, and which stored keys were lost by it? */
export async function putSeal(cf, db, agreed) {
  const missing = await without(cf);
  if (!missing.length) return { made: false };
  const risk = await atRisk(cf, db, missing), stored = risk?.what ?? await keysIn(cf, db);
  if (risk && !sameLoss(risk, agreed)) throw new Stop('sealStop', risk); // it got lost, or a key was stored, while the setup was running
  const seal = randomBytes(32).toString('base64');
  const [first, last] = [...PLACES].sort((a, b) => missing.includes(a) - missing.includes(b)); // the one without it last: a run that stops in between is seen by the next one, two different seals would not be
  await putSecret(cf, first, SEAL, seal);
  try { await putSecret(cf, last, SEAL, seal); } catch (e) {
    if (!stored) throw e; // no key to lose: the next run simply finishes it
    throw new Stop('sealHalf', { where: last, what: stored, why: e instanceof CloudflareError ? e.message : e.name });
  }
  return { made: true, lost: risk?.what };
}
