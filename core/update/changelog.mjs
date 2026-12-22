// core/update/changelog.mjs - the human part of a release note: the section "Pro uživatele" / "For users" (docs/vydani.md). Pure.
// The release text is DATA from another repository: it is cut, HTML is made inert, @mentions are broken (no pings), nothing is interpreted.
import { MAX_SECTION_CHARS, USER_SECTION_HEADINGS } from './constants.mjs';

const HEADING = new RegExp(`^(#{1,4})[ \\t]*(?:${USER_SECTION_HEADINGS.join('|')})[ \\t]*#*[ \\t]*$`, 'i');
const ANY_HEADING = /^(#{1,6})[ \t]+\S/;

const inert = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replaceAll('<', '&lt;').replace(/(^|[^\w`])@(?=[A-Za-z0-9])/g, '$1@\u200b');

/** An unclosed code fence (a cut, or a broken note) must not swallow the rest of the issue. */
const closeFence = (t) => ((t.match(/^\s*(```|~~~)/gm) ?? []).length % 2 ? `${t}\n\`\`\`` : t);

/** The text of the section, or `''` when the release has none (the issue then says so and links the release). */
export function userSection(body) {
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((l) => HEADING.test(l));
  if (start < 0) return '';
  const level = HEADING.exec(lines[start])[1].length;
  const out = [];
  let fenced = false;
  for (const l of lines.slice(start + 1)) {
    if (/^\s*(```|~~~)/.test(l)) fenced = !fenced;
    const h = !fenced && ANY_HEADING.exec(l);
    if (h && h[1].length <= level) break;
    out.push(l);
  }
  const text = inert(out.join('\n')).trim();
  if (text.length <= MAX_SECTION_CHARS) return closeFence(text);
  const cut = text.slice(0, MAX_SECTION_CHARS);
  return `${closeFence(cut.slice(0, cut.lastIndexOf('\n') > 0 ? cut.lastIndexOf('\n') : MAX_SECTION_CHARS).trimEnd())}\n\n…`;
}
