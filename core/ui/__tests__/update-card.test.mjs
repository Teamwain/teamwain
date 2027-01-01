// T31b (#652): the card "A new version is available": how it is built (fake api, temporary workflows: no network), its closed schema and how it is drawn.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from '../render.mjs';
import { validateStatus } from '../status.mjs';
import { buildUpdate, dependabotPrUrl, installedPins, updatePrUrl, updateProblems, PR_PAGE_LIMIT } from '../update-card.mjs';
import { sampleStatus } from './fixture.mjs';

const NOTES = 'https://github.com/teamwain/teamwain/releases/tag/v0.4.0';
const PR_URL = 'https://github.com/acme/demo/pull/14';
const pr = (over = {}) => ({ title: 'Bump teamwain/teamwain from 0.3.2 to 0.4.0', html_url: PR_URL, user: { login: 'dependabot[bot]' }, head: { ref: 'dependabot/github_actions/teamwain/teamwain/x-0.4.0' }, ...over });
const use = (ref) => `jobs:\n  a:\n    uses: teamwain/teamwain/.github/workflows/x.yml@${ref}\n`;
const project = (...files) => {
  const root = mkdtempSync(join(tmpdir(), 'tw-update-'));
  mkdirSync(join(root, '.github', 'workflows'), { recursive: true });
  files.forEach((t, i) => writeFileSync(join(root, '.github', 'workflows', `w${i}.yml`), t));
  return root;
};
const release = (tag, html_url = NOTES) => async (m, p) => { assert.equal(m, 'GET'); assert.equal(p, '/repos/teamwain/teamwain/releases/latest'); return { tag_name: tag, html_url, body: 'SECRET TEXT', name: 'x' }; };
const run = async (files, api, prs, repo) => { const root = project(...files); try { return await buildUpdate({ api, root, prs, repo }); } finally { rmSync(root, { recursive: true, force: true }); } };

describe('review round 1 (group, fork)', () => {
  const grp = (over = {}) => pr({ title: 'Bump the teamwain group with 2 updates', head: { ref: 'dependabot/github_actions/teamwain-0123abcd' }, ...over });
  test('a group PR with several updates is linked; a Dependabot PR for another dependency is not', () => {
    assert.equal(updatePrUrl({ prs: [grp()], latest: 'v0.4.0' }), PR_URL);
    assert.equal(updatePrUrl({ prs: [pr({ title: 'Bump actions/checkout from 4 to 5', head: { ref: 'dependabot/github_actions/actions/checkout-5' } })], latest: 'v0.4.0' }), null);
  });
  test('a fork PR with the same branch name is not linked', () => {
    const fork = { html_url: PR_URL, head: { ref: 'teamwain/update-v0.4.0', repo: { full_name: 'evil/demo' } } };
    assert.equal(updatePrUrl({ prs: [fork], latest: 'v0.4.0', repo: 'acme/demo' }), null);
    assert.equal(updatePrUrl({ prs: [{ ...fork, head: { ...fork.head, repo: { full_name: 'acme/demo' } } }], latest: 'v0.4.0', repo: 'acme/demo' }), PR_URL);
    assert.equal(updatePrUrl({ prs: [{ ...fork, head: { ...fork.head, repo: null } }], latest: 'v0.4.0', repo: 'acme/demo' }), null, 'a deleted fork (head.repo null) is not ours');
    assert.equal(updatePrUrl({ prs: [{ ...fork, head: { ref: fork.head.ref } }], latest: 'v0.4.0', repo: 'acme/demo' }), null, 'no head.repo with a known repo is not ours');
    assert.equal(updatePrUrl({ prs: [{ ...fork, head: { ...fork.head, repo: { full_name: 'ACME/Demo' } } }], latest: 'v0.4.0', repo: 'acme/demo' }), PR_URL, 'owner/name compare without case');
  });
});

describe('buildUpdate', () => {
  test('an older pin and a newer release of the same major = available, with the link of the Dependabot PR; without PR prUrl is null', async () => {
    assert.deepEqual(await run([use('v0.3.2')], release('v0.4.0'), [pr()]), { state: 'available', current: 'v0.3.2', latest: 'v0.4.0', notesUrl: NOTES, prUrl: PR_URL });
    assert.equal((await run([use('v0.3.2')], release('v0.4.0'), [])).prUrl, null);
  });
  test('the same version = current; another major = major (by hand only, no PR link)', async () => {
    assert.equal((await run([use('v0.3.2')], release('v0.3.2'), [pr()])).state, 'current');
    const m = await run([use('v0.3.2')], release('v1.0.0'), [pr()]);
    assert.equal(m.state, 'major'); assert.equal(m.prUrl, null);
  });
  test('several pins: the installed version is the LOWEST; a SHA or a moving `v0` is ignored; no exact pin = no card', async () => {
    assert.equal((await run([use('v0.3.2'), use('v0.3.9')], release('v0.4.0'), [])).current, 'v0.3.2');
    assert.equal((await run([use('v0.3.9') + use('v0.3.1')], release('v0.4.0'), [])).current, 'v0.3.1');
    assert.equal((await run([use('v0.3.2'), use('0123456789abcdef0123456789abcdef01234567'), use('v0')], release('v0.4.0'), [])).current, 'v0.3.2');
    assert.equal(await run([use('v0'), use('0123456789abcdef0123456789abcdef01234567')], release('v0.4.0'), []), null);
    assert.equal(await run([], release('v0.4.0'), []), null);
  });
  test('T262 (#1593): new pins with an older manifest = the version of the manifest; both new = current; no manifest or a broken one = the pins alone, with a warning', async () => {
    const at = async (ref, pins) => {
      const root = project(...pins); const warned = [];
      try {
        if (ref !== undefined) { mkdirSync(join(root, '.teamwain')); writeFileSync(join(root, '.teamwain', 'manifest.json'), ref === null ? '{' : JSON.stringify({ schemaVersion: 1, ref, files: {} })); }
        const c = await buildUpdate({ api: release('v0.4.0'), root, prs: [], warn: (l) => warned.push(l) });
        return [c.state, c.current, warned.length];
      } finally { rmSync(root, { recursive: true, force: true }); }
    };
    assert.deepEqual(await at('v0.3.2', [use('v0.4.0')]), ['available', 'v0.3.2', 0]);
    assert.deepEqual(await at('v0.4.0', [use('v0.4.0')]), ['current', 'v0.4.0', 0]);
    assert.deepEqual(await at('v0.4.0', [use('v0.3.2')]), ['available', 'v0.3.2', 0]);
    assert.deepEqual(await at('v0.3.2', [use('v0.4.0'), use('a'.repeat(40))]), ['current', 'v0.4.0', 0], 'a project with a SHA pin is judged by its pins');
    assert.deepEqual(await at(undefined, [use('v0.4.0')]), ['current', 'v0.4.0', 1]);
    assert.deepEqual(await at(null, [use('v0.4.0')]), ['current', 'v0.4.0', 1]);
  });
  test('a failing api, a non-semver tag or a missing release = no card; a notes link outside the library releases = notesUrl null', async () => {
    assert.equal(await run([use('v0.3.2')], async () => { throw new Error('rate limit'); }, []), null);
    assert.equal(await run([use('v0.3.2')], async () => null, []), null);
    for (const t of ['latest', 'v1.2', 'v1.2.3-rc1', 7, undefined]) assert.equal(await run([use('v0.3.2')], release(t), []), null, String(t));
    for (const u of ['https://evil.example/teamwain/teamwain/releases/tag/v0.4.0', 'https://github.com/other/repo/releases/tag/v0.4.0', 'http://github.com/teamwain/teamwain/releases/tag/v0.4.0', null]) {
      assert.equal((await run([use('v0.3.2')], release('v0.4.0', u), [])).notesUrl, null, String(u));
    }
  });
  test('only a pull request of the bot AND from its branch counts', () => {
    assert.equal(dependabotPrUrl([pr({ user: { login: 'someone' } })]), null);
    assert.equal(dependabotPrUrl([pr({ head: { ref: 'feature/x' } })]), null);
    assert.equal(dependabotPrUrl([pr({ html_url: 'https://evil.example/pull/1' })]), null);
    assert.equal(dependabotPrUrl([pr({ user: { login: 'someone' } }), pr()]), PR_URL);
    assert.equal(dependabotPrUrl(undefined), null);
  });
  test('the card carries nothing of the release text, the PR title or a login', async () => {
    const c = await run([use('v0.3.2')], release('v0.4.0'), [pr({ title: 'Bump teamwain/teamwain TOPSECRETTITLE' })]);
    assert.equal(c.prUrl, PR_URL);
    assert.doesNotMatch(JSON.stringify(c), /SECRET|TOPSECRETTITLE|title|dependabot\[bot\]/);
  });
  test('installedPins reads only plain workflow file names and survives a missing folder', () => {
    const root = project(use('v0.3.2'));
    writeFileSync(join(root, '.github', 'workflows', 'notes.txt'), use('v0.1.0'));
    assert.deepEqual(installedPins(root), ['v0.3.2']);
    assert.deepEqual(installedPins(join(root, 'nowhere')), []);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('updatePrUrl (T31b2)', () => {
  const OWN = 'https://github.com/acme/demo/pull/20';
  const own = (tag) => ({ html_url: OWN, user: { login: 'github-actions[bot]' }, head: { ref: `teamwain/update-${tag}`, repo: { full_name: 'acme/demo' } } });
  const checkout = () => pr({ title: 'Bump actions/checkout from 4 to 5', html_url: 'https://github.com/acme/demo/pull/3' });
  test('the PR of the structural update wins, even after an earlier Dependabot PR', () => {
    assert.equal(updatePrUrl({ prs: [pr(), own('v0.6.0')], latest: 'v0.6.0' }), OWN);
    assert.equal(updatePrUrl({ prs: [own('v0.5.0')], latest: 'v0.6.0' }), null);
    assert.deepEqual(['v0.6.0-2', 'v0.6.0-x'].map((ref) => updatePrUrl({ prs: [own(ref)], latest: 'v0.6.0' })), [OWN, null]); // T262: the next branch after a refused PR
  });
  test('a Dependabot PR of another dependency is not ours; one that names the library is', () => {
    assert.equal(updatePrUrl({ prs: [checkout()], latest: 'v0.4.0' }), null);
    assert.equal(updatePrUrl({ prs: [checkout(), pr()], latest: 'v0.4.0' }), PR_URL);
    assert.equal(updatePrUrl({ prs: undefined, latest: 'v0.4.0' }), null);
  });
  test('a full page of foreign PRs = one targeted read by head; its failure = null, the card stays', async () => {
    const many = Array.from({ length: PR_PAGE_LIMIT }, (_, i) => ({ html_url: `https://github.com/acme/demo/pull/${100 + i}`, user: { login: 'x' }, head: { ref: `f/${i}` } }));
    const calls = [];
    const api = (found) => async (m, p) => { if (p.includes('/releases/latest')) return { tag_name: 'v0.4.0', html_url: NOTES }; calls.push(p); if (!found) throw new Error('boom'); return [own('v0.4.0')]; };
    const ok = await run([use('v0.3.2')], api(true), many, 'acme/demo');
    assert.equal(ok.prUrl, OWN);
    assert.deepEqual(calls, ['/repos/acme/demo/pulls?state=open&head=acme%3Ateamwain%2Fupdate-v0.4.0']);
    const bad = await run([use('v0.3.2')], api(false), many, 'acme/demo');
    assert.equal(bad.prUrl, null); assert.equal(bad.state, 'available');
    calls.length = 0;
    await run([use('v0.3.2')], api(true), many.slice(1), 'acme/demo');
    assert.deepEqual(calls, []);
  });
});

describe('status.json: the optional `update` part', () => {
  const good = () => ({ state: 'available', current: 'v0.3.2', latest: 'v0.4.0', notesUrl: NOTES, prUrl: PR_URL });
  const withCard = (u) => ({ ...sampleStatus(), update: u });
  test('an older document without it stays valid; null is fine; a good card is valid in every state', () => {
    assert.deepEqual(validateStatus(sampleStatus()), []);
    assert.deepEqual(validateStatus(withCard(null)), []);
    for (const state of ['current', 'available', 'major']) assert.deepEqual(validateStatus(withCard({ ...good(), state })), [], state);
    assert.deepEqual(validateStatus(withCard({ ...good(), notesUrl: null, prUrl: null })), []);
  });
  test('an unknown field, a bad tag, a bad state or a link that is not https / not ours is a problem', () => {
    const bad = (over) => validateStatus(withCard({ ...good(), ...over })).join('\n');
    assert.match(bad({ title: 'x' }), /unknown field title/);
    assert.match(bad({ latest: 'v1.2' }), /update\.latest/);
    assert.match(bad({ current: 'main' }), /update\.current/);
    assert.match(bad({ state: 'old' }), /update\.state/);
    assert.match(bad({ prUrl: 'javascript:alert(1)' }), /update\.prUrl/);
    assert.match(bad({ prUrl: 'https://evil.example/' }), /update\.prUrl/);
    assert.match(bad({ notesUrl: 'https://evil.example/' }), /update\.notesUrl/);
    assert.match(validateStatus(withCard('v0.4.0')).join('\n'), /update/);
    assert.deepEqual(updateProblems({}), []);
  });
});

describe('the card on the page', () => {
  const html = (u, lang = 'en') => render({ ...sampleStatus(), ...(u ? { update: u } : {}) }, lang);
  const card = (state, over = {}) => ({ state, current: 'v0.3.2', latest: 'v0.4.0', notesUrl: NOTES, prUrl: PR_URL, ...over });
  test('available: the heading, the button with the PR link and the link to what is new; cs has its own texts', () => {
    const h = html(card('available'));
    assert.match(h, /id="update"/); assert.match(h, /v0\.4\.0 is available \(you have v0\.3\.2\)/);
    assert.match(h, /href="https:\/\/github\.com\/acme\/demo\/pull\/14"[^>]*>Review and confirm the update/);
    assert.match(h, /href="https:\/\/github\.com\/teamwain\/teamwain\/releases\/tag\/v0\.4\.0"[^>]*>What is new/);
    assert.match(html(card('available'), 'cs'), /Je dostupná v0\.4\.0 \(máte v0\.3\.2\)[\s\S]*Zkontrolovat a potvrdit aktualizaci[\s\S]*Co je nového/);
    assert.match(html(card('available', { prUrl: null })), /once a week/);
  });
  test('major says "by hand" and has no PR button; current and an older document draw no card, and the older document HTML does not change', () => {
    const m = html(card('major', { latest: 'v1.0.0' }));
    assert.match(m, /by hand/); assert.doesNotMatch(m, /Review and confirm/);
    assert.doesNotMatch(html(card('current')), /id="update"/);
    assert.equal(html(card('current')), html(null));
    assert.doesNotMatch(html(null), /id="update"/);
  });
  test('a link that is not https is not drawn and every value is escaped', () => {
    const h = html(card('available', { prUrl: 'javascript:alert(1)', latest: '<b>v9.9.9</b>' }));
    assert.doesNotMatch(h, /javascript:/); assert.doesNotMatch(h, /<b>v9/);
  });
  test('the texts update.* have the same keys and placeholders in en / cs / de', () => {
    const P = createRequire(import.meta.url)('../../../ui/js/strings-pulpit.js');
    const keys = (l) => Object.keys(P[l]).filter((k) => k.startsWith('update.')).sort();
    assert.ok(keys('en').length >= 5);
    assert.deepEqual(keys('cs'), keys('en')); assert.deepEqual(keys('de'), keys('en'));
    const ph = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of keys('en')) for (const l of ['cs', 'de']) assert.equal(ph(P[l][k]), ph(P.en[k]), `${l}.${k}`);
  });
});
