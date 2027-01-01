// core/mobile/tag.mjs: the tag of the next attempt to release a version (T95c1, #912). Pure; it creates no tag.
import { TAG_PATTERN, VERSION_RE } from './constants.mjs';

const REF = /^refs\/tags\//;
/** `{version}` and `{n}` once each, not side by side (`1.4.3` + `1` would read as `1.4.31`), otherwise only characters safe in a tag. */
export const isPattern = (p) => typeof p === 'string' && ['{version}', '{n}'].every((k) => p.split(k).length === 2)
  && !p.includes('}{') && /^[\w./+-]+$/.test(p.replace('{version}', '').replace('{n}', ''));

/**
 * The highest attempt of this version + 1 (the first one = 1), so an existing tag is never returned.
 * @param {{ version: string, tags: string[], pattern?: string }} o `tags` = ALL tags of the repository (`refs/tags/` in front is fine); `pattern` = a setting of the project
 */
export function nextTag({ version, tags, pattern = TAG_PATTERN }) {
  if (!VERSION_RE.test(version ?? '')) throw new TypeError('nextTag needs a version like 1.4.2');
  if (!isPattern(pattern)) throw new TypeError(`nextTag needs a pattern like ${TAG_PATTERN}`);
  if (!Array.isArray(tags) || !tags.every((x) => typeof x === 'string')) throw new TypeError('nextTag needs the list of existing tags');
  const [before, after] = pattern.replace('{version}', version).split('{n}');
  const used = tags.map((x) => x.replace(REF, '')).filter((x) => x.startsWith(before) && x.endsWith(after))
    .map((x) => x.slice(before.length, x.length - after.length)).filter((n) => /^\d+$/.test(n)).map(Number);
  const n = used.reduce((a, b) => Math.max(a, b), 0) + 1;
  if (!Number.isSafeInteger(n)) throw new RangeError('nextTag: the number of the last attempt is too high');
  return `${before}${n}${after}`;
}

/** Below 0 when `a` is the older version (`1.4` counts as `1.4.0`). */
export const versionOrder = (a, b) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); return x[0] - y[0] || x[1] - y[1] || (x[2] ?? 0) - (y[2] ?? 0); };

/** Every attempt among the tags as { tag, version, n }, the newest version and attempt first; other tags are left out. */
function attempts(tags, pattern) {
  const shape = new RegExp(`^${pattern.replace(/[.+]/g, '\\$&').replace('{version}', '(?<version>[\\d.]+)').replace('{n}', '(?<n>\\d+)')}$`);
  return tags.map((tag) => ({ tag, ...shape.exec(tag)?.groups })).filter((x) => VERSION_RE.test(x.version ?? '')).sort((a, b) => versionOrder(b.version, a.version) || b.n - a.n);
}

/** The newest tag of an OLDER version (what people had before), or null: the start of "what is new". */
export const previousTag = ({ version, tags, pattern = TAG_PATTERN }) => attempts(tags, pattern).find((x) => versionOrder(x.version, version) < 0)?.tag ?? null;

/** The highest version that already has a tag, when it is higher than this one; else null. */
export function higherVersion({ version, tags, pattern = TAG_PATTERN }) {
  const top = attempts(tags, pattern)[0]?.version;
  return top && versionOrder(version, top) < 0 ? top : null;
}
