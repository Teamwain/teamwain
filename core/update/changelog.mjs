// core/update/changelog.mjs - the human parts of a release note: the sections "Pro uživatele" / "For users" and "Co udělat" / "What to do" (docs/vydani.md). Pure.
// The release text is DATA from another repository: it is cut, HTML is made inert, @mentions are broken (no pings), nothing is interpreted.
import { MAX_SECTION_CHARS, SECTION_FALLBACK, SECTION_HEADINGS } from './constants.mjs';

const ANY_HEADING = /^(#{1,6})[ \t]+\S/;

const inert = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replaceAll('<', '&lt;').replace(/(^|[^\w`])@(?=[A-Za-z0-9])/g, '$1@\u200b');

/** An unclosed code fence (a cut, or a broken note) must not swallow the rest of the issue. */
const closeFence = (t) => ((t.match(/^\s*(```|~~~)/gm) ?? []).length % 2 ? `${t}\n\`\`\`` : t);

/** The lines under the first heading `name` up to the next heading of the same or a higher level, or `null`. `nested: false` = only up to the first heading of any level. */
function linesUnder(lines, name, nested) {
  const heading = new RegExp(`^(#{1,4})[ \\t]*${name}[ \\t]*#*[ \\t]*$`, 'i');
  const start = lines.findIndex((l) => heading.test(l));
  if (start < 0) return null;
  const level = nested ? heading.exec(lines[start])[1].length : Infinity;
  const out = [];
  let fenced = false;
  for (const l of lines.slice(start + 1)) {
    if (/^\s*(```|~~~)/.test(l)) fenced = !fenced;
    const h = !fenced && ANY_HEADING.exec(l);
    if (h && h[1].length <= level) break;
    out.push(l);
  }
  return out;
}

/** The section `kind` in the language of the project, else in English, else in any language it has; `''` when the release has none. */
function section(body, kind, lang, nested = true) {
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n');
  const names = SECTION_HEADINGS[kind];
  for (const l of new Set([lang, SECTION_FALLBACK, ...Object.keys(names)])) {
    const found = Object.hasOwn(names, l) ? linesUnder(lines, names[l], nested) : null;
    const text = found ? inert(found.join('\n')).trim().replace(/(?:^|\n\s*)-{3,}$/, '') : ''; // a line between two languages is not a part of the section
    if (text) return cutTo(text);
  }
  return '';
}

function cutTo(text) {
  if (text.length <= MAX_SECTION_CHARS) return closeFence(text);
  const cut = text.slice(0, MAX_SECTION_CHARS);
  return `${closeFence(cut.slice(0, cut.lastIndexOf('\n') > 0 ? cut.lastIndexOf('\n') : MAX_SECTION_CHARS).trimEnd())}\n\n…`;
}

/** What is new, for people. `''` = the release has no such section (the issue then says so and links the release). */
export const userSection = (body, lang) => section(body, 'news', lang);
/** T265 (#1599): what the person has to do. `nested: false` = without the parts under their own headings (the steps of the update, when the issue has its own). */
export const todoSection = (body, lang, { nested = true } = {}) => section(body, 'todo', lang, nested);
