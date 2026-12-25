// core/takeover/globs.mjs — T94k (#966): a pattern of the project's own data as patterns Teamwain reads the same way or wider. PURE. What we cannot be sure about throws: the file then counts as not understood.

/** `[a-c]` and `{a,b}` become a star, which covers at least the same files, also the ones really named so. An exception (`!x`, `!(x)`) and what is left after that (nested braces, `(a|b)`) we do not understand. */
export function widened(glob) {
  if (/^!|[@+?*!]\(/.test(glob)) throw new Error('pattern');
  const out = glob.replace(/\[[^\]]*\]|\{[^{}]*\}/g, (m) => (m.includes('/') ? '**' : '*'));
  if (/[{}[\]()|]/.test(out)) throw new Error('pattern');
  return out;
}
/** The same for a folder named without stars. */
export const withFolder = (glob, files) => (glob.endsWith('/') ? [`${glob}**`] : files.some((f) => f.toLowerCase().startsWith(`${glob.toLowerCase()}/`)) ? [glob, `${glob}/**`] : [glob]);
