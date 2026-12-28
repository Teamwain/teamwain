// scripts/release/md-links.mjs — T130: a link of a public document must lead somewhere for a visitor of the public project, who does not have the files left out of a release (publish-exclude.txt).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

/** Targets of the Markdown links of a text, code left out. */
export function linksOf(text) {
  const plain = text.replace(/^(`{3,})[\s\S]*?^\1`*$/gm, '').replace(/`[^`\n]*`/g, (code) => code.replace(/[()[\]]/g, ' '));
  return [...plain.matchAll(/\]\(<?([^)>\s]+)>?(?:\s+"[^"]*")?\)/g)].map((m) => m[1]);
}

/** @param {string} root @param {string[]} files paths of the repository @param {RegExp[]} left patterns of the files a release leaves out @returns {string[]} `file -> link` of every link to a missing or left out file */
export function deadLinks(root, files, left = []) {
  const out = (path) => left.some((re) => re.test(path));
  return files.filter((f) => f.endsWith('.md') && !out(f)).flatMap((f) => linksOf(readFileSync(join(root, f), 'utf8'))
    .filter((link) => !/^[a-z][a-z+.-]*:|^#|\{\{/i.test(link))
    .filter((link) => { const path = posix.join(dirname(f), decodeURIComponent(link.split('#')[0])).replace(/\/$/, ''); return path.startsWith('..') || out(path) || !existsSync(join(root, path)); })
    .map((link) => `${f} -> ${link}`));
}
