// core/mobile/version.mjs: the next version and build number of a mobile app (T95c1, #912). Pure; writes and tags nothing.
import { VERSION_RE, isBuild, isPlatform } from './constants.mjs';
import { readVersionFiles } from './version-files.mjs';

const BUMPS = Object.freeze(['patch', 'minor', 'major']);

/** `1.4.2` + patch → `1.4.3`; `1.4` counts as `1.4.0`. */
export function bumpVersion(version, bump = 'patch') {
  const m = VERSION_RE.exec(version);
  if (!m || !BUMPS.includes(bump)) throw new TypeError('bumpVersion needs a version like 1.4.2 and patch | minor | major');
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  if (bump === 'major') return `${major + 1}.0.0`;
  return bump === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

function nextFor(platform, readings, known, bump) {
  const own = readings.filter((r) => r.platform === platform);
  const remote = own.some((r) => r.remote);
  const of = (field) => own.filter((r) => r.field === field && !r.remote && !(remote && field === 'build'));
  const problem = [...of('version'), ...of('build')].find((r) => r.problem)?.problem;
  if (problem) return { question: problem };
  const versions = [...new Set(of('version').map((r) => r.value))];
  if (versions.length === 0) return { question: 'noVersion' };
  if (versions.length > 1) return { question: 'ambiguous' };
  if (known !== undefined && !(Array.isArray(known) && known.every(isBuild))) return { question: 'badKnown' };
  const builds = [...of('build').map((r) => r.value), ...(known ?? [])];
  if (builds.length === 0) return { question: remote ? 'remoteBuild' : 'noBuild' };
  const from = Math.max(...builds);
  if (!isBuild(from + 1)) return { question: 'badBuild' };
  return { version: { from: versions[0], to: bumpVersion(versions[0], bump) }, build: { from, to: from + 1 } };
}

/**
 * The next numbers, each platform on its own: build number = the highest known one + 1.
 * @param {{ files: { path: string, text: string }[], platforms: string[], known?: { android?: number[], ios?: number[] }, bump?: 'patch'|'minor'|'major' }} o
 *   `known` = build numbers already used elsewhere (tags, stores); a present but unusable list is asked about, not skipped.
 * @returns {{ ok: boolean, platforms: Record<string, { version: {from,to}, build: {from,to} } | { question: string }> }} `question` = key `mobile.question.<code>`
 */
export function nextVersion({ files, platforms, known = {}, bump = 'patch' }) {
  if (!Array.isArray(platforms) || platforms.length === 0 || !platforms.every(isPlatform)) throw new TypeError('nextVersion needs the platforms of the project');
  const readings = readVersionFiles(files ?? []);
  const out = Object.fromEntries(platforms.map((p) => [p, nextFor(p, readings, known[p], bump)]));
  return { ok: Object.values(out).every((r) => !r.question), platforms: out };
}
