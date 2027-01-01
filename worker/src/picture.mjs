// worker/src/picture.mjs — the picture of an app for the gallery "My apps" (0.14.0).
//   GET /api/projects/:repo/picture -> { picture: 'data:image/webp;base64,…' | null, look: {…} | null }
// A project will put a small picture of the running app into a comment, hidden in an HTML comment (0.14.1; until then only the drawing is there); we read the newest comments with the token of the person and never a file of the project.
// `look` = the drawing of the plan (core/connections/look.mjs) for an app that has no picture yet; the page checks every value of it again (wizard/js/look.js) before it draws anything.
// Everything here is data of somebody else: only a picture written by the GitHub Actions bot, of one type and a small size, is passed on. Nothing is stored or logged.
import { gh } from './github.mjs';
import { json } from './http.mjs';

/** The line the project will write. */
export const PICTURE_RE = /^<!-- teamwain-picture v1 (data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}) -->$/m;
const LOOK_RE = /^<!-- teamwain-look v1 (\{.{1,2000}\}) -->$/m;
/** A comment of GitHub has 65,536 characters; the rest of it needs a place too. */
export const PICTURE_MAX = 60_000;
const BOT = 'github-actions[bot]';
/** In a public project anybody may write a comment: the drawing counts only from the bot or from somebody who belongs to the project. */
const OURS = ['OWNER', 'MEMBER', 'COLLABORATOR'];

/** RIFF….WEBP: the bytes really are the type the address claims. */
function isWebp(address) {
  const head = atob(address.slice(address.indexOf(',') + 1).slice(0, 16));
  return head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP';
}

/** @param {{body: string, user: {login: string, type: string}}[]} comments the newest first */
export function pictureOf(comments) {
  let picture = null, look = null;
  for (const c of comments) {
    const body = String(c?.body ?? '');
    const bot = c?.user?.type === 'Bot' && c.user.login === BOT, found = !picture && bot ? PICTURE_RE.exec(body)?.[1] : null;
    if (found && found.length <= PICTURE_MAX && isWebp(found)) picture = found;
    const drawn = look || !(bot || OURS.includes(c?.author_association)) ? null : LOOK_RE.exec(body)?.[1];
    if (drawn) { try { look = JSON.parse(drawn); } catch { /* not ours: the next one */ } }
    if (picture) break;
  }
  return { picture, look: picture ? null : look };
}

export async function picture({ fetch, session, target }) {
  const path = `/repos/${target.owner}/${target.name}/issues/comments?sort=created&direction=desc&per_page=100`, comments = await gh(fetch, { token: session.token, path, code: 'picture' });
  return json(200, pictureOf(Array.isArray(comments) ? comments : []));
}
