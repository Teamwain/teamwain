// core/addons/unseen.mjs - T88r (#1196): does the page of a Markdown text show every word of it? An AI reads the source, a person reads the page. Pure.
// It does not look for hiding places, there are always more of them. It is the other way round: only a text written so plainly that every word of it is surely drawn passes. The first place written in any other way
// goes to a person, also when it is honest. What stays unread: the address of a link (a person sees it when the mouse stands on it) and words that are drawn but hard to see.
import { quoteOf } from './quote.mjs';

/** Notes for a program (a formatter, a table of contents, a licence), not for an AI: a whole line and only words these programs know, so nobody can add a sentence. */
const LICENCE = String.raw`(?:MIT(?:-0)?|Apache-2\.0|BSD-[23]-Clause|0BSD|ISC|MPL-2\.0|Unlicense|CC0-1\.0|CC-BY(?:-SA)?-4\.0|(?:A|L)?GPL-[23]\.[01](?:-only|-or-later)?)`;
const MARKER = new RegExp(String.raw`^<!--[ \t]*(?:\/?toc|omit in toc|more|prettier-ignore(?:-start|-end)?|markdownlint-(?:disable|enable|capture|restore)(?:-line|-next-line|-file)?(?: MD\d{3})*|ALL-CONTRIBUTORS-(?:LIST|BADGE):(?:START|END)|SPDX-License-Identifier: ${LICENCE})?[ \t]*-->[ \t]*$`, 'i');
/** A block of code that begins at the very start of a line belongs to nothing around it; everything in it is drawn as it is, only the name of the language behind the marks is not. So it has to be a known one: words could be told there one by one. */
const BLOCK = /^(`{3,})([^\s`]*)[ \t]*$/;
const LANGUAGES = new Set(`apache asm astro awk bash bat batch bib bicep c cfg clojure cmake cmd conf console cpp c++ cs csharp css csv dart diff docker dockerfile dotenv elixir env erlang fish fsharp gherkin git gitignore glsl go golang gql graphql groovy
  haskell hcl html http ini java javascript jinja jinja2 js json json5 jsonc jsonl jsx julia kotlin kql kt latex less lua makefile markdown md mdx mjs mts nginx objc objective-c ocaml perl php plaintext postgresql powershell prisma prolog properties proto protobuf ps1
  pwsh py python python3 r rb regex rego ruby rust rs sass scala scss sh shell shell-session solidity sparql sql svelte swift tcl terraform tex text tf toml ts tsx txt typescript vb vim vue wgsl xml yaml yml zig zsh`.split(/\s+/));

const ADDRESS = /<https?:\/\/[^\s<>]*>/gi;
/** A link: an address without any space and then the end. Behind a space there may be words that show up only under the mouse. */
const LINK = /\]\((?:[^\s()<>\\]|\([^\s()<>\\]*\))*\)/g;

/** Control characters and the line ends of other systems: a page drops them or breaks a line at them, each in its own way. */
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u2028\u2029]/;

/** Why the page may not show the whole line; '' = it surely does. `table` = the line may be a row of a table. First the whole line as it stands: the page looks for notes and cells before it looks for code. */
function doubt(line, table) {
  if (line.includes(']:')) return 'name'; // the address of a link or a footnote written elsewhere
  if (/`{3}|~{3}/.test(line)) return 'block'; // a block of code inside a list or a quotation: what is in it is then read as any other text
  // Code inside a line is sure only when it begins and ends there, in every line, with one mark: a mark left over would change what is code in the lines below.
  if (/\\`|``/.test(line)) return 'code';
  const parts = line.split('`');
  if (parts.length % 2 === 0) return 'code';
  // A bare address swallows the mark of code right behind it. A table cuts its cells before it looks for code. `$` around code makes a formula of it.
  if (parts.some((p, n) => n % 2 === 0 && n < parts.length - 1 && /https?:\/\/|www\.|ftp:\/\//i.test(p.split(/[\s<]/).pop()))) return 'code';
  if (table && (/\\\\\|/.test(line) || parts.some((p, n) => n % 2 === 1 && p.includes('|')))) return 'cell';
  const opens = parts.findIndex((p, n) => n % 2 === 1 && parts[n - 1].endsWith('$')); // the formula may begin at one piece of code and end at another
  if (opens > 0 && parts.some((p, n) => n >= opens && n % 2 === 1 && parts[n + 1].startsWith('$'))) return 'formula';
  let rest = parts.map((p, n) => (n % 2 === 0 ? p : ' x ')).join('');
  rest = rest.replace(ADDRESS, ' ');
  if (/<[a-z/!?]/i.test(rest)) return 'tag';
  if (rest.includes('![')) return 'picture';
  if (rest.replace(LINK, ']').includes('](')) return 'title';
  if (/\[(?:[^\p{L}\p{N}\p{P}\p{S}]|&[#\w]+;)*\]\(/u.test(rest)) return 'nothing'; // a link nobody can see, so nobody can stand on it with the mouse
  if (rest.includes('$$') || (rest.includes('$') && /[\\%]/.test(rest))) return 'formula';
  return '';
}

/** Without spaces and tabs at the end (`trimEnd` would take more of them than a page does). */
function noEnd(line) { let n = line.length; while (n && (line[n - 1] === ' ' || line[n - 1] === '\t')) n -= 1; return line.slice(0, n); }
const cells = (line) => noEnd(line).replace(/^[ \t>]*\|?/, '').replace(/\|$/, '').split(/(?<!\\)\|/).length;
const isRuler = (line) => /^[ \t>|:-]+$/.test(line ?? '') && line.includes('-') && /[|:]/.test(line);

/** What YAML reads as yes, no, nothing, a number or a time: `yes` and `on`, `1` and `01`, `0xC` and `0xc` are one name written twice, and only the last value is kept. Every name that begins with a digit goes to a person. */
const NO_NAME = /^(?:y|n|yes|no|on|off|true|false|null|[-+]?\d.*)$/i;
/** The table at the top (`name: ...`) is drawn too, but only the last value of a name written twice, no notes and nothing that points elsewhere. So only the plainest form passes: names in columns, simple values, a text under `>` or `|`. @returns {(line: string) => boolean} may the page leave something of the next line out? */
function headerReader() {
  const top = new Set(), above = []; // `above` = the names this line stands under, each with the names right under it (whole paths would be long: a header of a quarter of a megabyte took minutes)
  let text = -1; // the column of the name whose text goes on
  return (line) => {
    if (/^[ \t]*$/.test(line)) return false;
    const indent = /^ */.exec(line)[0].length;
    if (text >= 0 && indent > text) return line[indent] === '#'; // it may stand before the text or behind it, and then it is a note
    text = -1;
    const [, dash, body] = /^ *((?:- +)*)(.*)$/.exec(line), column = indent + dash.length;
    if (/(?:^|[ \t])#/.test(line) || /<!--/.test(line)) return true;
    const under = () => { const last = above.at(-1); return !last || last.column < (dash ? indent : column) || (dash && last.column === indent && !last.item); }; // a list may stand right under its name
    while (!under()) above.pop();
    if (dash) above.push({ column: indent, names: new Set(), item: true });
    const [, name, value] = /^(.*?):(?:[ \t]+(.*))?$/.exec(body) ?? [null, null, body];
    if (name !== null) {
      if (!/^[\w-]+$/.test(name) && (column === 0 || !/^[\p{L}\p{N}]/u.test(name))) return true;
      const names = above.at(-1)?.names ?? top;
      if (names.has(name.trim()) || NO_NAME.test(name.trim())) return true;
      names.add(name.trim());
      above.push({ column, names: new Set() });
      if (/^[>|][+-]?[ \t]*$/.test(value ?? '')) { text = column; return false; }
    } else if (indent === 0 && !dash) return true;
    return odd(value ?? '');
  };
  /** Anything but a word, a sentence, a quoted text or a simple list in one line. */
  function odd(value) { return /^(?:[&*!%{?|>@`]|"(?!(?:[^"\\]|\\.)*"[ \t]*$)|'(?!(?:[^']|'')*'[ \t]*$))/.test(value) || (value.startsWith('[') && !/^\[[^[\]{}&*!]*\][ \t]*$/.test(value)); }
}

/** @param {string} source @param {string} header the header between `---`, '' without one @returns {{ kind: 'unseen', line: number, quote: string }[]} the first place that may not be drawn, or none */
export function unseenSigns(source, header) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n'), top = header ? lines.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l)) : -1, leavesOut = headerReader();
  const found = (i) => [{ kind: 'unseen', line: i + 1, quote: quoteOf(lines[i].trim()) }];
  let block = 0, wide = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (CONTROL.test(line)) return found(i);
    if (i <= top) { if (i && i < top && leavesOut(line)) return found(i); continue; }
    if (block) { if (new RegExp(`^ {0,3}\`{${block},}[ \\t]*$`).test(line)) block = 0; continue; }
    const start = BLOCK.exec(line);
    if (start) { if (start[2] && !LANGUAGES.has(start[2].toLowerCase())) return found(i); // also a drawing, a map or a formula: a page shows something else instead of the text
      block = start[1].length; wide = 0; continue; }
    if (MARKER.test(line)) continue;
    if (/^[ \t>]*$/.test(line)) wide = 0;
    else if (isRuler(line)) wide = Math.min(wide || Infinity, cells(line)); // which line of marks makes the table is not guessed
    else if (wide && cells(line) > wide) return found(i); // a page leaves out what is behind the last column
    if (doubt(line, wide > 0 || /^[ \t>]*\|/.test(line) || isRuler(lines[i + 1]))) return found(i);
  }
  return [];
}
