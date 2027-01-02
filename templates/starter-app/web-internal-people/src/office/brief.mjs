// One file with what the company wants, for whoever builds the next app (T103n, #1203): the AI builds in the project of the app and cannot see the library, a finished app can. So the look and the templates are only
// named here, and the app takes them itself; what the AI has to know while it builds is written out. The person adds the file to the idea in the setup wizard. PURE: the files come through `read`.
import { decode } from '../../../../../core/intake/csv.mjs';
import { readDocx } from '../../../../../core/intake/batch/docx.mjs';
import { typeOf } from './fill.mjs';

/** The wizard describes one file in 17 000 characters; what does not fit here is named, never cut in the middle. */
export const BRIEF_MAX = 15_000;
/** Of that at most: the list of templates, and room kept for the names of what is not written out. */
const TEMPLATES_MAX = 4000, SITES_MAX = 3000, BLANKS = 800, NAMES = 1500, LEAST = 60;
/** One reading of the database; Cloudflare counts them (50 in one request without a paid plan), and what we read has to fit in the memory. */
const AT_ONCE = Object.freeze({ files: 25, bytes: 2_000_000, times: 20 }), PLAIN = ['txt', 'md', 'csv'];
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** The text of a file, or null when it cannot be written out here (a PDF, a picture, a workbook). `whole` = false: there are pictures or comments in it that are not in the text. */
export async function textOf(file, bytes) {
  const type = typeOf(file), word = type === 'docx' ? await readDocx(bytes) : null, text = word ? !word.cut && word.lines.join('\n') : PLAIN.includes(type) && decode(bytes), clean = text && text.replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\t]/gu, '').replace(/\n{3,}/g, '\n\n').trim();
  return clean ? { text: clean, whole: !word?.unread.length } : null;
}
/** Is there any use in reading the file? A longer text would not fit, and a Word file this big is mostly pictures. */
const worthIt = (k) => { const type = typeOf(k.file); return PLAIN.includes(type) ? k.size <= 4 * BRIEF_MAX : type === 'docx' && k.size <= AT_ONCE.bytes; };

/** A text of the company as a part of ours: its headings stay under ours however they are written, a block of code it forgot to end ends with it, and nothing in it hides the rest. */
function under(text) {
  const out = []; let code = '', fence = false; // fence = the line above belongs to a block of code, so it is no heading
  for (const line of text.split('\n')) {
    const mark = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)]) +)?(`{3,}(?!.*`)|~{3,})(.*)$/.exec(line), before = fence ? '' : out.at(-1) ?? ''; fence = Boolean(mark); // ```one line``` is no block, and a block may begin behind a bullet
    if (code) { out.push(line); if (mark && mark[1][0] === code[0] && mark[1].length >= code.length && !mark[2].trim()) code = ''; }
    else if (mark) { out.push(line); [, code] = mark; }
    else if (/^ {0,3}(?:=+|-{2,}) *$/.test(line) && /^ {0,3}[^\s#>|*+-]/.test(before)) out[out.length - 1] = `#### ${before.trim()}`; // a heading with a line under it
    else out.push(line.replace(/^ {0,3}(#{1,6})(?=\s|$)/, (_, h) => '#'.repeat(Math.min(6, h.length + 3))).replace(/<!--/g, '‹!--'));
  }
  return [...out, ...(code ? [code] : [])].join('\n');
}
/** The names of the blanks of one template: a form with hundreds of them must not push the other templates out. */
function few(names) {
  const out = []; let size = 0;
  for (const n of names) { if ((size += n.length + 2) > BLANKS) break; out.push(n); }
  return out.length < names.length ? [...out, `+${names.length - out.length}`] : out;
}
/** As many lines as fit into `room` characters, and how many more there are. */
function listed(t, lines, room) {
  const size = (list) => list.reduce((n, l) => n + l.length + 1, 0), out = [...lines], more = () => `- ${t('more', { n: lines.length - out.length })}`;
  while (out.length && size(out) + (out.length < lines.length ? more().length + 1 : 0) > room) out.pop();
  return out.length < lines.length ? [...out, more()] : out;
}

/**
 * `t` = the words of the page, `sites` = the checked websites (T104), `look` = the look of the company, `templates` = `{ name, kind, file, main, blanks }`, `known` = `{ name, kind, file, size }`,
 * `rules` = `{ file, lines }`, the rules from repairs (T173), the newest first, or null,
 * `read(list)` = what `textOf` says about each of these files, asked for in few groups and only while there is room.
 */
export async function briefOf(t, { at, look, templates, known, read, sites = [], rules = null }) {
  const none = `- ${t('noneKnown')}`, facts = [[t('accent'), look.accent], [t('font'), look.font]].filter(([, v]) => v).map(([k, v]) => `- ${k}: ${oneLine(v)}`), length = (list) => list.join('\n').length;
  const forms = templates.map((x) => `- ${t(x.kind)} „${oneLine(x.name)}“ (\`fill\`: \`${x.main ? x.kind : oneLine(x.name).replace(/`/g, "'")}\`). ${x.blanks.length ? t('blanks', { names: few(x.blanks).join(', ') }) : t('noBlanks')}`);
  const head = [`# ${oneLine(t('briefTitle', { name: look.name ?? '' }))}`, '', t('briefHow', { at }), '', `## ${t('look')}`, '', ...(facts.length ? facts : [none]), '', `## ${t('templates')}`, '', ...(forms.length ? listed(t, forms, TEMPLATES_MAX) : [none]), '', ...(sites.length ? [`## ${t('sites')}`, '', t('sitesHow'), '', ...listed(t, sites.map((s) => `- \`${s.site}\`${s.why ? ` ${oneLine(s.why)}` : ''}`), SITES_MAX), ''] : [])], shelf = [`## ${t('knowledge')}`, ''];
  const fixes = rules?.lines.length ? `- ${t('fixRules')} (${rules.file})` : '';
  const nameOf = (k) => `- ${oneLine(k.name)} (${k.file})`, title = [`## ${t('beside')}`, ''], parts = [], beside = [];
  let room = BRIEF_MAX - length(head) - length(shelf) - length(title) - none.length - 10 - Math.min(NAMES, known.reduce((n, k) => n + nameOf(k).length + 1, fixes ? fixes.length + 1 : 0));
  if (fixes) {
    const intro = [`## ${t('fixRules')}`, '', t('fixHow'), ''], fit = listed(t, rules.lines, room - length(intro) - 3);
    head.push(...intro, ...fit, ''); room -= length([...intro, ...fit, '']) + 1;
    if (fit.length < rules.lines.length || fit.at(-1) !== rules.lines.at(-1)) beside.push(fixes);
  }
  for (let from = 0, to, times = 0; from < known.length; from = to) {
    let bytes = 0; const size = (k) => (worthIt(k) ? k.size : 0);
    for (to = from; to < known.length && to - from < AT_ONCE.files && bytes + size(known[to]) <= AT_ONCE.bytes; to += 1) bytes += size(known[to]);
    const group = known.slice(from, to), wanted = room > LEAST && times < AT_ONCE.times ? group.filter(worthIt) : [], got = new Map(wanted.length ? (await read(wanted)).map((x, i) => [wanted[i], x]) : []);
    if (wanted.length) times += 1;
    for (const k of group) {
      const found = got.get(k), part = found && [`### ${oneLine(k.name)} (${t(k.kind)})`, '', ...(found.whole ? [] : [`_${t('notWhole')}_`, '']), under(found.text), ''].join('\n');
      if (part && part.length < room) { parts.push(part); room -= part.length + 1; } else beside.push(nameOf(k));
    }
  }
  const body = [...head, ...shelf, ...(parts.length ? parts : [none, ''])];
  return [...body, ...(beside.length ? [...title, ...listed(t, beside, BRIEF_MAX - length(body) - length(title) - 5), ''] : [])].join('\n');
}
