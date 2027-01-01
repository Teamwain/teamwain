// core/office/record.mjs - T144 (#1312): the project writes down its own database. After the app was made, a job WITHOUT any key to Cloudflare adds one block to `wrangler.toml`; the name and the number of a database are no secret.
// CH34: straight into the default branch, because the plan the person said "yes" to names exactly this entry; the rules of the project refuse it = a change to approve, as before. Never over a block that is there. Everything it is given comes from another job, so it is checked again here.
import { BRANCH } from './command.mjs';

export const FILE = 'wrangler.toml';
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/, ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** What the app needs to know about its database; nothing but the known shapes gets into the file. */
export function databaseBlock({ name, id }) {
  if (!NAME.test(name ?? '') || !ID.test(id ?? '')) throw new Error('database: another shape');
  return `[[d1_databases]]\nbinding = "DB"\ndatabase_name = "${name}"\ndatabase_id = "${id}"`;
}
/** From the job with the keys to the job that writes: one line. `running` = the app was put out too, so the last words under the task may say so. */
export const handOver = ({ issue, name, id, running = false }) => JSON.stringify({ issue, name, id, running });
/** @returns {{ issue: number, name: string, id: string, running: boolean } | null} */
export function takeOver(text) {
  try { const { issue, name, id, running } = JSON.parse(text); databaseBlock({ name, id }); return Number.isSafeInteger(issue) && issue > 0 ? { issue, name, id, running: running === true } : null; } catch { return null; }
}

/** GitHub said no to a write into the default branch: no right, somebody was faster, the rules of the project. */
const REFUSED = [403, 409, 422];
/** Any mention outside a note counts: what we do not understand we do not write beside. */
const HAS = /^[^#\n]*\bd1_databases\b/m;
const withBlock = (text, block) => { const end = text.includes('\r\n') ? '\r\n' : '\n'; return `${text.trimEnd()}\n\n${block}\n`.replace(/\r?\n/g, end); };
/** Is there where to write it? Asked before anything is made for the app. */
export const hasFile = (gh, base) => gh.call('GET', `/contents/${FILE}?ref=${encodeURIComponent(base)}`).then(() => true, (e) => { if (e.status === 404) return false; throw e; });
export const branchOf = (id) => `teamwain/office-d1-${id.slice(0, 8)}`;

/**
 * Writes the entry down, or opens the change, or says why not. It may be run again: what is there is used.
 * @param {{ title: string, body: string }} words of the pull request
 * @returns {Promise<{ word: 'written'|'opened'|'byHand'|'there'|'other'|'noFile'|'taken', url?: string, branch?: string }>} `byHand` = the branch is ready, but the project does not let its runs open a pull request; the link opens it
 */
export async function recordDatabase(gh, { base, name, id, server = 'https://github.com' }, { title, body }) {
  const block = databaseBlock({ name, id }), branch = branchOf(id); if (!BRANCH.test(base) || base === branch) throw new Error('default branch: another shape');
  const read = async (ref) => {
    const f = await gh.call('GET', `/contents/${FILE}?ref=${encodeURIComponent(ref)}`).catch((e) => { if (e.status === 404) return null; throw e; });
    if (f && (f.type !== 'file' || f.encoding !== 'base64')) throw new Error(`${FILE} is not a file`);
    return f && { sha: f.sha, text: Buffer.from(f.content, 'base64').toString('utf8') };
  };
  const { object: { sha } } = await gh.call('GET', `/git/ref/heads/${base}`), now = await read(sha);
  if (!now) return { word: 'noFile' };
  if (HAS.test(now.text)) return { word: now.text.includes(`"${id}"`) ? 'there' : 'other' };
  const wanted = withBlock(now.text, block), put = (into, file) => gh.call('PUT', `/contents/${FILE}`, { message: title, content: Buffer.from(wanted).toString('base64'), sha: file, branch: into });
  // `now.sha` is the file as it was read: when somebody has changed it since, GitHub refuses (409) and the change below is for a person to look at
  const written = await put(base, now.sha).then(() => true, (e) => { if (REFUSED.includes(e.status)) return false; throw e; });
  if (written) return { word: 'written' };
  try { await gh.call('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha }); } catch (e) {
    if (e.status !== 422) throw e;
    // 422 = a run before this one made it, or the rules of the project refuse it: then there is nothing to compare. The files are those changed since the two parted, as the pull request will show them
    const { files } = await gh.call('GET', `/compare/${sha}...${branch}`).catch((none) => { throw none.status === 404 ? e : none; });
    if (!Array.isArray(files) || files.some((f) => f.filename !== FILE)) return { word: 'taken', branch }; // the change would carry more than its text says
  }
  const there = await read(branch);
  if (there?.text !== wanted) {
    if (there?.text !== now.text) return { word: 'taken', branch }; // somebody works in it, or the file has changed since
    await put(branch, there.sha);
  }
  const [open] = await gh.call('GET', `/pulls?state=open&head=${encodeURIComponent(`${gh.repo.split('/')[0]}:${branch}`)}&base=${encodeURIComponent(base)}`);
  if (open) return { word: 'opened', url: open.html_url };
  try { return { word: 'opened', url: (await gh.call('POST', '/pulls', { title, body, head: branch, base })).html_url }; } catch (e) {
    if (e.status !== 403) throw e;
    return { word: 'byHand', url: `${server}/${gh.repo}/compare/${encodeURI(base)}...${encodeURI(branch)}?expand=1` };
  }
}
