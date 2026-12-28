// One part of the office (T103a, #1203), for example watching or the library: everything it adds lives in its own file in `parts/`, the pages only ask all parts the same questions.
// `ctx` = { db, env, me, lang, look, url, fetch, now }; `me` = the signed-in administrator, null in a job.

/**
 * @typedef {object} Part
 * @property {string} id
 * @property {[string, string, string]} [nav] the name in the menu, with `pages['/' + id]`
 * @property {Record<string, (ctx: object) => Promise<{ title: string, body: string }|{ go: string }>>} pages path -> a page of the administration, or another address
 * @property {Record<string, { max?: number, run: (ctx: object, form: FormData) => Promise<string|null|{ go: string }|{ file: Response }> }>} actions name -> a change; null = done, 'invalid' … = the text of an error, `go` = another page, `file` = a download
 * @property {(ctx: object, app: object) => Promise<string>} onApp HTML on the page of one app
 * @property {(ctx: object) => Promise<string[]>} waiting what waits for the administrator, HTML
 * @property {(ctx: object, apps: object[]) => Promise<Map<string, { state: 'ok'|'bad'|'off', text: string }>>} states what is known about each app
 * @property {(ctx: object, apps: object[]) => Promise<Map<string, string>>} notes a few words behind the state of an app on the overview
 * @property {(ctx: object) => Promise<string>} settings HTML on the page Settings
 * @property {(notice: object, lang: string) => { title: string, note: string }|null} says the sentence for a notice of this part
 * @property {{ id: string, every: number, run: (ctx: object) => Promise<void> }[]} jobs what the core does by itself, `every` = minutes
 * @property {Record<string, (ctx: object, app: object, ...args: unknown[]) => Promise<unknown>>} api what an app may ask the office for
 */

/** @returns {Part} a part with everything it does not say left empty */
export const part = (p) => Object.freeze({ pages: {}, actions: {}, onApp: async () => '', waiting: async () => [], states: async () => new Map(), notes: async () => new Map(), settings: async () => '', says: () => null, jobs: [], api: {}, ...p });

const LIMIT_MS = 8000;
/** Asks one part and never lets it take the others along: an error or a slow answer = `fallback`. The log gets a fixed word, a message of the database could hold an e-mail. */
export async function ask(what, work, fallback) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(no, LIMIT_MS, new Error('late')); });
  try { return await Promise.race([work(), late]); } catch (e) {
    console.log(JSON.stringify({ event: 'part-failed', what, error: e?.name === 'Error' ? 'Error' : String(e?.name) }));
    return fallback;
  } finally { clearTimeout(timer); }
}
