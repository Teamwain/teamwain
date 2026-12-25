// core/takeover/ignored.mjs — T94k (#966): which new files git would leave out because of `.gitignore`: they would be in the folder, but not in the change. PURE, by reading only: git is not started,
// so a personal list outside the project (`core.excludesFile`) is not seen.

/** A pattern of .gitignore as a regular expression over a path inside `base`. */
function patternOf(line, base) {
  let glob = line.replace(/(?<!\\)[ \t]+$/, '');
  if (!glob || glob.startsWith('#')) return [];
  const keep = glob.startsWith('!');
  if (keep) glob = glob.slice(1);
  const folderOnly = glob.endsWith('/');
  if (folderOnly) glob = glob.slice(0, -1);
  const anchored = glob.includes('/');
  glob = glob.replace(/^\//, '');
  let re = '';
  for (let rest = glob; rest;) {
    const [part, as] = [
      [/^\*\*\//, () => '(?:.*/)?'], [/^\/\*\*$/, () => '/.+'], [/^\*+/, (m) => (m === '**' && !anchored ? '[^/]*' : m.length > 1 && glob === m ? '.*' : '[^/]*')], [/^\?/, () => '[^/]'],
      [/^\[[!^]?\]?[^\]]*\]/, (m) => m.replace(/^\[!/, '[^').replace(/^(\[\^?)\]/, '$1\\]')], [/^\\?[^]/, (m) => m.at(-1).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')],
    ].map(([shape, to]) => { const m = shape.exec(rest)?.[0]; return [m, m && to(m)]; }).find(([m]) => m);
    re += as;
    rest = rest.slice(part.length);
  }
  try { return [{ keep, folderOnly, base, re: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${re}$`) }]; } catch { return []; } // an odd range hides nothing in git either
}

/** @param {{ read: (path: string) => string | undefined, paths: string[] }} o @returns {string[]} the ones of `paths` git leaves out */
export function ignoredOf({ read, paths }) {
  const lists = new Map();
  const rulesIn = (file, base) => { if (!lists.has(file)) lists.set(file, (read(file) ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).flatMap((l) => patternOf(l, base))); return lists.get(file); };
  return paths.filter((path) => {
    const parts = path.split('/');
    let rules = [...rulesIn('.git/info/exclude', ''), ...rulesIn('.gitignore', '')];
    for (let i = 1; i <= parts.length; i += 1) { // from the top: what is in a hidden folder cannot be brought back
      const at = parts.slice(0, i).join('/');
      const hit = rules.findLast((r) => (!r.folderOnly || i < parts.length) && r.re.test(at.slice(r.base.length)));
      if (hit && !hit.keep) return true;
      if (i < parts.length) rules = [...rules, ...rulesIn(`${at}/.gitignore`, `${at}/`)];
    }
    return false;
  });
}
