// T12c (#267): the pure parts of the self-update - versions / pins, the changelog section, the plan of the ONE issue, the optional PR.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyPins, compareTags, hasShaPins, parseTag, pinsOf, rewritePins } from '../version.mjs';
import { olderReleaseCommits, releaseCommit } from '../release-sha.mjs';
import { userSection } from '../changelog.mjs';
import { markerVersion, planUpdate, updateIssue } from '../plan.mjs';
import { MAX_SECTION_CHARS, UPSTREAM_REPO as UP } from '../constants.mjs';
import { LIB_NAMES_SINCE } from '#core/rename/lib-names.mjs';
import { missingKeys, resetMissing } from '../../i18n/index.mjs';

const wf = (ref, more = '') => `jobs:\n  a:\n    uses: ${UP}/.github/workflows/teamwain-lib-help.yml@${ref}\n${more}`;

describe('versions and pins', () => {
  test('exact tags only; newer / same / older compare as numbers (v0.10.0 > v0.9.0)', () => {
    assert.deepEqual(parseTag('v1.2.3'), [1, 2, 3]);
    for (const bad of ['v1', 'v1.2', '1.2.3', 'v1.2.3-rc1', 'main', '', null]) assert.equal(parseTag(bad), null, String(bad));
    assert.equal(compareTags('v0.9.0', 'v0.10.0'), -1);
    assert.equal(compareTags('v1.0.0', 'v1.0.0'), 0);
    assert.equal(compareTags('v2.0.0', 'v1.9.9'), 1);
    assert.equal(compareTags('v1', 'v1.0.0'), null);
  });
  test('newer release: the outdated files, the oldest pin is "current"; one file with two pins counts both', () => {
    const r = classifyPins([{ name: 'a.yml', text: wf('v0.1.0', wf('v0.1.0')) }, { name: 'b.yml', text: wf('v0.2.0') }, { name: 'c.yml', text: wf('v0.3.0') }], 'v0.3.0');
    assert.equal(r.status, 'outdated');
    assert.equal(r.current, 'v0.1.0');
    assert.deepEqual(r.outdated, [{ file: 'a.yml', old: 'v0.1.0', count: 2, to: 'v0.3.0' }, { file: 'b.yml', old: 'v0.2.0', count: 1, to: 'v0.3.0' }]);
  });
  test('the same version and an OLDER release (the project is ahead) = current, nothing to do', () => {
    assert.equal(classifyPins([{ name: 'a.yml', text: wf('v0.3.0') }], 'v0.3.0').status, 'current');
    assert.equal(classifyPins([{ name: 'a.yml', text: wf('v0.4.0') }], 'v0.3.0').status, 'current');
  });
  test('a moving tag, a SHA and files without any pin are left alone (status none)', () => {
    const sha = 'a'.repeat(40);
    assert.equal(classifyPins([{ name: 'a.yml', text: wf('v0') }, { name: 'b.yml', text: wf(sha) }, { name: 'c.yml', text: 'name: x\n' }], 'v1.0.0').status, 'none');
    assert.equal(rewritePins(wf('v0'), 'v1.0.0'), wf('v0'));
    assert.equal(rewritePins(wf(sha), 'v1.0.0'), wf(sha));
  });
  test('only lines `uses: <owner>/teamwain/...@ref` count; another repository or a comment does not', () => {
    const text = `# uses: ${UP}/x@v0.1.0\n  uses: other/teamwain/x@v0.1.0\n  uses: ${UP}/actions/setup@v0\n  uses: ${UP}/.github/workflows/a.yml@v0.1.0 # pin\n`;
    assert.deepEqual(pinsOf(text), ['v0', 'v0.1.0']);
    assert.equal(rewritePins(text, 'v0.2.0'), text.replace('a.yml@v0.1.0', 'a.yml@v0.2.0'));
  });
});

describe('T24a (#565): SHA pins follow the commit of the release', () => {
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
  test('another SHA is behind (one snapshot commit per release); the same SHA is current; without latestSha nothing changes', () => {
    const files = [{ name: 'a.yml', text: wf(A, wf(A)) }, { name: 'b.yml', text: wf(B) }];
    const olderShas = new Set([A]);
    assert.deepEqual(classifyPins(files, 'v0.4.0', { latestSha: B, olderShas }), { status: 'outdated', current: A, outdated: [{ file: 'a.yml', old: A, count: 2, to: B }] });
    assert.equal(classifyPins([files[1]], 'v0.4.0', { latestSha: B }).status, 'current');
    assert.equal(classifyPins(files, 'v0.4.0').status, 'none');
    assert.equal(classifyPins(files, 'v0.4.0', { latestSha: 'v0.4.0' }).status, 'none', 'only a real SHA counts');
    assert.equal(hasShaPins(files), true);
    assert.equal(hasShaPins([{ name: 'c.yml', text: wf('v0.3.0') }]), false);
  });
  test('rewrite: the SHA moves and gets the note `# vX.Y.Z` (an old note replaced, a person\'s comment kept); tags and the moving v0 as before', () => {
    const line = (ref, rest = '') => `    uses: ${UP}/.github/workflows/x.yml@${ref}${rest}\n`;
    assert.equal(rewritePins(line(A), 'v0.4.0', { latestSha: B, olderShas: new Set([A]) }), line(B, ' # v0.4.0'));
    assert.equal(rewritePins(line(A, ' # v0.3.1'), 'v0.4.0', { latestSha: B, olderShas: new Set([A]) }), line(B, ' # v0.4.0'));
    assert.equal(rewritePins(line(A, '  # mine'), 'v0.4.0', { latestSha: B, olderShas: new Set([A]) }), line(B, '  # mine'));
    assert.equal(rewritePins(line(B, ' # v0.4.0'), 'v0.4.0', { latestSha: B, olderShas: new Set([A]) }), line(B, ' # v0.4.0'));
    const crlf = (x) => x.replaceAll('\n', '\r\n');
    for (const note of ['', ' # v0.3.1']) assert.equal(rewritePins(crlf(line(A, note)), 'v0.4.0', { latestSha: B, olderShas: new Set([A]) }), crlf(line(B, ' # v0.4.0')), 'CRLF stays');
    assert.equal(rewritePins(line('v0.3.1') + line('v0'), 'v0.4.0', { latestSha: B, olderShas: new Set([A]) }), line('v0.4.0') + line('v0'));
    assert.equal(rewritePins(line(A), 'v0.4.0'), line(A));
  });
  test('T63e × T24a: a SHA moving to a release with teamwain-lib-* names gets the new file name; to an older release it keeps the name', () => {
    const lib = (ref, name, rest = '') => `    uses: ${UP}/.github/workflows/${name}.yml@${ref}${rest}\n`;
    assert.equal(rewritePins(lib(A, 'teamwain-captain', ' # v0.3.2'), 'v0.4.0', { latestSha: B, olderShas: new Set([A]) }), lib(B, 'teamwain-lib-captain', ' # v0.4.0'));
    assert.equal(rewritePins(lib(A, 'teamwain-lib-captain'), 'v0.4.1', { latestSha: B, olderShas: new Set([A]) }), lib(B, 'teamwain-lib-captain', ' # v0.4.1'));
    assert.equal(rewritePins(lib(A, 'teamwain-captain'), 'v0.3.9', { latestSha: B, olderShas: new Set([A]) }), lib(B, 'teamwain-captain', ' # v0.3.9'));
  });
  test('releaseCommit: an annotated tag is peeled, a lightweight one is taken as is; anything else is null', async () => {
    const api = (map) => async (url) => { const k = Object.keys(map).find((x) => url.endsWith(x)); return { ok: Boolean(k), json: async () => map[k] }; };
    assert.equal(await releaseCommit('v0.4.0', api({ 'ref/tags/v0.4.0': { object: { type: 'tag', sha: 't' } }, 'git/tags/t': { object: { type: 'commit', sha: B } } })), B);
    assert.equal(await releaseCommit('v0.4.0', api({ 'ref/tags/v0.4.0': { object: { type: 'commit', sha: A } } })), A);
    assert.equal(await releaseCommit('v0.4.0', api({})), null);
    assert.equal(await releaseCommit('v0.4.0', api({ 'ref/tags/v0.4.0': { object: { type: 'commit', sha: 'nope' } } })), null);
    assert.equal(await releaseCommit('v0.4.0', async () => { throw new Error('offline'); }), null);
  });
});

describe('user section of the release', () => {
  const body = '## Co je nového\ndev stuff\n\n## Pro uživatele\nTeamwain umí **víc**.\n\n- jedno\n- druhé\n\n## Technicky\nnope\n';
  test('only the section, up to the next heading of the same level; the English heading works too; no section = empty', () => {
    assert.equal(userSection(body), 'Teamwain umí **víc**.\n\n- jedno\n- druhé');
    assert.equal(userSection('### For users\nHello\n#### detail\nmore\n### Other\nx'), 'Hello\n#### detail\nmore');
    assert.equal(userSection('## Technicky\nx'), '');
    assert.equal(userSection(null), '');
  });
  test('release text is data: HTML and comments inert, @mentions broken, an unclosed fence closed, a long text cut', () => {
    const s = userSection('## Pro uživatele\n<script>x</script> <!-- hidden --> ping @someone and mail a@b.cz\n```\nunclosed');
    assert.ok(!s.includes('<script>') && !s.includes('hidden'));
    assert.ok(s.includes('@\u200bsomeone') && s.includes('a@b.cz'));
    assert.equal((s.match(/```/g) ?? []).length % 2, 0);
    const long = userSection(`## Pro uživatele\n${'řádek textu\n'.repeat(1000)}`);
    assert.ok(long.length <= MAX_SECTION_CHARS + 5 && long.endsWith('…'));
  });
});

describe('plan of the one issue', () => {
  const release = { tag: 'v0.3.0', url: `https://github.com/${UP}/releases/tag/v0.3.0`, body: '## Pro uživatele\nNovinky.\n' };
  const outdated = [{ file: 'help.yml', old: 'v0.1.0', count: 2 }, { file: 'x y.yml', old: 'v0.1.0', count: 1 }];
  const issue = updateIssue({ repo: 'acme/demo', branch: 'main', release, current: 'v0.1.0', outdated, lang: 'cs' });
  test('the issue: marker with the version, changelog, a link per file (a strange file name gets no link), the exact steps, the optional token hint', () => {
    assert.equal(markerVersion(issue.body), 'v0.3.0');
    assert.match(issue.title, /v0\.3\.0/);
    assert.ok(issue.body.includes('Novinky.'));
    assert.ok(issue.body.includes('(https://github.com/acme/demo/edit/main/.github/workflows/help.yml)'));
    assert.ok(!issue.body.includes('x y.yml'));
    assert.match(issue.body, /Commit changes/);
    assert.match(issue.body, /TEAMWAIN_UPDATE_TOKEN/);
    assert.match(issue.body, /teamwain sync --ref v0\.3\.0/);
  });
  test('a release without the section says so and links the release; English texts exist', () => {
    const i = updateIssue({ repo: 'acme/demo', branch: 'main', release: { ...release, body: 'x' }, current: 'v0.1.0', outdated, lang: 'cs' });
    assert.match(i.body, /chybí.*\[stránce vydání\]\(https:\/\/github\.com\/[^)]+\/teamwain\/releases\/tag\/v0\.3\.0\)/);
    assert.match(updateIssue({ repo: 'acme/demo', branch: 'main', release, current: 'v0.1.0', outdated, lang: 'en' }).title, /^New Teamwain version/);
    resetMissing();
    updateIssue({ repo: 'acme/demo', branch: 'main', release, current: 'v0.1.0', outdated, lang: 'en', fallbackWhy: 'x' });
    assert.deepEqual(missingKeys(), []);
  });
  test('T88d (#823): a beginner (locked main branch) is sent to the weekly pull request, never to a direct write, in every language; other projects keep the clicks', () => {
    const direct = /Commit changes|directly|přímo do|direkt in|\/edit\//i;
    resetMissing();
    for (const lang of ['cs', 'en', 'de']) {
      const o = { repo: 'acme/demo', branch: 'main', release, current: 'v0.1.0', outdated, lang };
      const { body } = updateIssue({ ...o, beginner: true });
      assert.doesNotMatch(body, direct, lang);
      assert.match(body, /https:\/\/github\.com\/acme\/demo\/pulls\)[\s\S]*chore\(teamwain\)[\s\S]*Merge pull request/, lang);
      assert.match(body, /https:\/\/github\.com\/acme\/demo\/network\/updates\)[\s\S]*Check for updates/, `${lang}: what to do when it is not there yet`);
      assert.doesNotMatch(body, /migrate --apply/, lang);
      assert.match(updateIssue({ ...o, release: { ...release, tag: 'v0.4.0' }, beginner: true }).body, /#v0\.4\.0 migrate --apply/, `${lang}: the version that renames files`);
      assert.match(updateIssue(o).body, direct, `${lang}: the scan can fail`);
    }
    assert.deepEqual(missingKeys(), []);
    assert.match(readFileSync(new URL('../../../templates/dependabot.yml', import.meta.url), 'utf8'), /prefix: "chore\(teamwain\)"/, 'the name the text tells the person to look for');
  });
  test('no issue yet -> create; the same issue open and unchanged -> nothing (never a second one); changed -> update the SAME issue', () => {
    const base = { status: 'outdated', issue, latest: 'v0.3.0', current: 'v0.1.0', lang: 'cs' };
    assert.equal(planUpdate({ ...base, issues: [] }).action, 'create');
    const open = { number: 4, state: 'open', title: issue.title, body: issue.body };
    assert.equal(planUpdate({ ...base, issues: [open] }).action, 'none');
    assert.deepEqual(planUpdate({ ...base, issues: [{ ...open, body: 'old' }] }), { action: 'update', number: 4, ...issue });
  });
  test('closed by the person for THIS version = not asked again; a newer release opens a new one; up to date closes the open one', () => {
    const base = { status: 'outdated', issue, latest: 'v0.3.0', current: 'v0.1.0', lang: 'cs' };
    assert.equal(planUpdate({ ...base, issues: [{ number: 4, state: 'closed', title: 't', body: issue.body }] }).action, 'none');
    assert.equal(planUpdate({ ...base, issues: [{ number: 4, state: 'closed', title: 't', body: issue.body.replace('v0.3.0', 'v0.2.0') }] }).action, 'create');
    const open = { number: 4, state: 'open', title: 't', body: issue.body };
    assert.equal(planUpdate({ issues: [open], status: 'current', latest: 'v0.3.0', lang: 'cs' }).action, 'close');
    assert.equal(planUpdate({ issues: [], status: 'current', latest: 'v0.3.0', lang: 'cs' }).action, 'none');
    assert.equal(planUpdate({ issues: [], status: 'none', latest: 'v0.3.0', lang: 'cs' }).action, 'none');
  });
});

// T63e (#622): the update across the rename boundary (LIB_NAMES_SINCE) moves the file names together with the ref.
describe('update across the teamwain-lib-* rename', () => {
  const old = (ref) => `jobs:\n  a:\n    uses: ${UP}/.github/workflows/teamwain-captain.yml@${ref}\n  b:\n    uses: ${UP}/.github/workflows/teamwain-b-request.yml@${ref}\n`;
  test('v0.3.2 → v0.4.0 rewrites the name AND the ref (an internal reusable workflow keeps its name)', () => {
    assert.equal(LIB_NAMES_SINCE, 'v0.4.0');
    const out = rewritePins(old('v0.3.2'), 'v0.4.0');
    assert.match(out, /workflows\/teamwain-lib-captain\.yml@v0\.4\.0\n/);
    assert.match(out, /workflows\/teamwain-b-request\.yml@v0\.4\.0\n/);
  });
  test('v0.3.1 → v0.3.2 changes the ref only (no lib names in either release)', () => {
    const out = rewritePins(old('v0.3.1'), 'v0.3.2');
    assert.match(out, /workflows\/teamwain-captain\.yml@v0\.3\.2\n/);
    assert.doesNotMatch(out, /teamwain-lib-/);
  });
  test('a pin already at or after the boundary is not renamed twice; v0.4.0 → v0.4.1 keeps lib names', () => {
    const t = `jobs:\n  a:\n    uses: ${UP}/.github/workflows/teamwain-lib-captain.yml@v0.4.0\n`;
    assert.equal(rewritePins(t, 'v0.4.1'), t.replace('@v0.4.0', '@v0.4.1'));
  });
  test('the issue of a project crossing the boundary tells the person about the names (all languages); one that does not crosses gets no such line', () => {
    const issue = (current, lang) => updateIssue({ repo: 'o/r', branch: 'teamwain/update-v0.4.0', release: { tag: 'v0.4.0', body: '' }, current, outdated: [{ file: 'captain.yml', old: current, count: 1 }], lang });
    for (const lang of ['en', 'cs', 'de']) assert.match(issue('v0.3.2', lang).body, /teamwain-lib-/, lang);
    const same = updateIssue({ repo: 'o/r', branch: 'b', release: { tag: 'v0.3.3', body: '' }, current: 'v0.3.2', outdated: [{ file: 'captain.yml', old: 'v0.3.2', count: 1 }], lang: 'en' });
    assert.doesNotMatch(same.body, /teamwain-lib-/);
  });
});

describe('T24a review (#565): SHA pins - old library names and a newer note', () => {
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
  const line = (ref, name, rest = '') => `    uses: ${UP}/.github/workflows/${name}.yml@${ref}${rest}\n`;
  const issueFor = (text, latest) => {
    const pins = classifyPins([{ name: 'help.yml', text }], latest, { latestSha: B, olderShas: new Set([A]) });
    return updateIssue({ repo: 'acme/demo', branch: 'main', release: { tag: latest }, current: pins.current, outdated: pins.outdated, lang: 'en' }).body;
  };
  test('the manual steps of a SHA pin with the old name also say to rename it to teamwain-lib-*', () => {
    assert.match(issueFor(line(A, 'teamwain-help'), 'v0.4.0'), /teamwain-lib-<name>\.yml/);
    assert.doesNotMatch(issueFor(line(A, 'teamwain-lib-help'), 'v0.4.1'), /teamwain-lib-<name>\.yml/);
    assert.doesNotMatch(issueFor(line(A, 'teamwain-help'), 'v0.3.9'), /teamwain-lib-<name>\.yml/);
  });
  test('a SHA noted as a newer version is never moved back', () => {
    const text = line(A, 'teamwain-lib-help', ' # v0.5.0');
    assert.equal(classifyPins([{ name: 'a.yml', text }], 'v0.4.0', { latestSha: B }).status, 'current');
    assert.equal(rewritePins(text, 'v0.4.0', { latestSha: B }), text);
  });
});

describe('T24a review 2 (#565): only a provably older SHA moves, and no advice that does nothing', () => {
  const [A, B, C] = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
  const line = (ref, rest = '', name = 'teamwain-lib-help') => `    uses: ${UP}/.github/workflows/${name}.yml@${ref}${rest}\n`;
  const o = { latestSha: B, olderShas: new Set([A]) };
  test('an unknown SHA (no note, or a person\'s comment) is reported and left alone', () => {
    for (const rest of ['', ' # pinned v0.5.0', ' # v0.4.0']) {
      const text = line(C, rest);
      assert.equal(rewritePins(text, 'v0.4.0', o), text, rest);
      assert.deepEqual(classifyPins([{ name: 'a.yml', text }], 'v0.4.0', o), { status: 'current', current: null, outdated: [], unknown: [{ file: 'a.yml', sha: C }] });
    }
    assert.equal(rewritePins(line(C), 'v0.4.0', { latestSha: B }), line(C), 'no list of older releases = nothing is proven');
  });
  test('a known older commit or an older note moves; an unknown one in the same file stays', () => {
    assert.equal(rewritePins(line(C, ' # v0.3.1'), 'v0.4.0', o), line(B, ' # v0.4.0'));
    assert.equal(rewritePins(line(A) + line(C), 'v0.4.0', o), line(B, ' # v0.4.0') + line(C));
    assert.equal(classifyPins([{ name: 'a.yml', text: line(A) + line(C) }], 'v0.4.0', o).outdated[0].count, 1);
  });
  test('olderReleaseCommits: commits of exact older tags only, more pages, unreadable = null', async () => {
    const page = (n) => Array.from({ length: n }, () => ({ name: 'v0', commit: { sha: C } }));
    const got = await olderReleaseCommits('v0.4.0', async (url) => ({ ok: true, json: async () => (url.endsWith('&page=1') ? page(100) : [{ name: 'v0.3.0', commit: { sha: A } }, { name: 'v0.4.0', commit: { sha: B } }, { name: 'v0.5.0', commit: { sha: C } }]) }));
    assert.deepEqual([...got], [A]);
    assert.equal(await olderReleaseCommits('v0.4.0', async () => ({ ok: false })), null);
    assert.equal(await olderReleaseCommits('v0.4.0', async () => { throw new Error('offline'); }), null);
  });
  test('the issue of a SHA pin advises neither sync nor migrate nor a command that does not exist (all languages)', () => {
    const body = (old, to, lang, oldNames) => updateIssue({ repo: 'o/r', branch: 'b', release: { tag: 'v0.4.0', body: '' }, current: old, outdated: [{ file: 'help.yml', old, count: 1, to, ...(oldNames ? { oldNames } : {}) }], lang }).body;
    for (const lang of ['en', 'cs', 'de']) {
      const sha = body(A, B, lang, true);
      assert.match(sha, /teamwain-lib-<[^>]+>\.yml/, lang);
      assert.doesNotMatch(sha, /teamwain (sync|update|migrate)\b/, lang);
      const tag = body('v0.3.0', 'v0.4.0', lang);
      assert.match(tag, /teamwain sync --ref v0\.4\.0/, lang);
      assert.match(tag, /`npx github:teamwain\/teamwain#v0\.4\.0 migrate --apply`/, lang);
      assert.doesNotMatch(tag, /teamwain update`/, lang);
    }
  });
});
