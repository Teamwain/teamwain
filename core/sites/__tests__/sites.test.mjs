// T104 (#1228): websites a person has checked. What counts as one, what deserves a warning, and where the list goes.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { checkLines, siteLines } from '../report.mjs';
import { SITES_MAX, forCopilot, isOpen, isState, siteOf, siteProblems, withSites } from '../sites.mjs';

const BASE = { schemaVersion: 1, project: { repo: 'jana/sklad' } };
const ROOT = resolve(import.meta.dirname, '..', '..', '..'), SETTINGS = readFileSync(join(ROOT, 'templates/settings.json'), 'utf8');

describe('a checked website', () => {
  test('one address, or everything under it; an address with a page counts as its website', () => {
    for (const [said, site] of [['docs.example.com', 'docs.example.com'], [' HTTPS://Docs.Example.com/guide?x=1#y ', 'docs.example.com'], ['http://normy.cz', 'normy.cz'], ['docs.example.com.', 'docs.example.com'], ['*.example.com', '*.example.com'], ['https://*.example.com/', '*.example.com'], ['http://*.normy.cz', '*.normy.cz'], ['žížala.cz', 'xn--ala-qma83eb.cz'], ['a-1.b2.example', null]].filter(([, s]) => s)) assert.deepEqual(siteOf(said), { site }, said);
  });
  test('no website, a network of somebody, half of the internet', () => {
    for (const bad of ['', null, undefined, '*', '*.', 'example', 'a b.cz', 'jana@firma.cz', 'https://jana:heslo@firma.cz', 'firma.cz:8080', 'ftp://firma.cz', 'file:///etc/passwd', 'javascript:alert(1)', '10.0.0.1', '1.1.1.1', '0x7f.1', '2130706433', '[::1]', '127.1', '*.*.cz', 'a.*.cz', 'a*.example.com', '*example.com', '-a.cz', 'a..cz', 'a_b.cz', 'x\\y.cz', `${'a'.repeat(64)}.cz`, `${'a.'.repeat(130)}cz`, 'firma.c']) assert.deepEqual(siteOf(bad), { why: 'shape' }, String(bad));
    for (const bad of ['localhost', 'server.local', 'wiki.firma.internal', 'https://nas.lan/x', 'metadata.google.internal', '*.firma.corp', 'x.onion', 'printer.home', '10.0.0.1.nip.io', 'router.fritz.box']) assert.equal(siteOf(bad).why, 'inside', bad);
    for (const bad of ['*.cz', '*.com', '*.co.uk', '*.com.br', '*.github.io', '*.workers.dev', '*.s3.amazonaws.com', '*.sharepoint.com', '*.eu.org', '*.msk.ru', '*.deno.dev', '*.hf.space', '*.duckdns.org', '*.b-cdn.net']) assert.ok(['wide', 'shape'].includes(siteOf(bad).why), bad);
    for (const bare of ['co.uk', 'com.br', 'me.uk', 'ltd.uk', 'web.tr', '*.gov.cz', '*.gv.at']) assert.equal(siteOf(bare).why, 'wide', bare); for (const own of ['net.hr', 'web.de', 'me.cz']) assert.equal(siteOf(own).site, own); assert.equal(siteOf('*.co.uk').why, 'wide'); assert.equal(siteOf('*.github.io').why, 'wide'); assert.equal(siteOf('intranet.firma.cz').site, 'intranet.firma.cz', 'a name on the internet is fine whatever it is called');
  });
  test('where anybody may write is said, also under it and above it; the documentation of a company is not', () => {
    for (const open of ['github.com', 'raw.githubusercontent.com', 'old.reddit.com', '*.google.com', 'cs.wikipedia.org', 'jana.github.io', 'x.s3.amazonaws.com', 'bit.ly', 'storage.googleapis.com', 'script.google.com', 'x.translate.goog', '1drv.ms', 'cdn.jsdelivr.net', 'google.com', 'paste.ee', '*.supabase.co']) assert.equal(isOpen(open), true, open);
    for (const fine of ['docs.github.com', 'developers.cloudflare.com', 'docs.stripe.com', 'mygithub.com', 'x.com.pl']) assert.equal(isOpen(fine), false, fine);
  });
  test('the portal of a state can be added, with a warning that Copilot takes every office with it', () => {
    for (const s of ['gov.cz', 'gov.uk', 'gov.pl', 'gouv.fr', 'gv.at']) { assert.equal(siteOf(`https://${s}/x`).site, s); assert.ok(isState(s) && !isOpen(s), s); } assert.equal(isState('www.gov.cz'), false);
    const { code, lines } = checkLines('gov.cz', 'en'); assert.equal(code, 1); assert.match(lines.join('\n'), /added as gov\.cz[^]*every|all its offices/); assert.deepEqual([checkLines('github.com', 'en').code, checkLines('docs.a.cz', 'en').code, checkLines('*.gov.cz', 'en').code], [1, 0, 2]);
    const said = (ai) => siteLines({ sites: ['gov.cz', 'a.cz'], ai, repo: 'jana/sklad' }, 'en').some((l) => /website of a state: gov\.cz\./.test(l)); assert.deepEqual([said('copilot'), said('claude')], [true, false], 'only Copilot reads what is under it');
  });
  test('the config takes only what is written exactly, each once, a hundred at most', () => {
    const config = (sites) => parseProjectConfig({ ...BASE, trust: { actors: ['jana'], sites } }); assert.deepEqual(config(['docs.example.com', '*.normy.cz']).trust.sites, ['docs.example.com', '*.normy.cz']); assert.equal(parseProjectConfig({ ...BASE, trust: { actors: ['jana'] } }).trust.sites, undefined);
    for (const [bad, says] of [[['Docs.example.com'], /write it as docs\.example\.com/], [['https://docs.example.com'], /write it as/], [['*.cz.'], /not a website/], [['*.github.io'], /half of the internet/], [['nas.local'], /private network/], [['a.cz1', 'normy.cz', 'normy.cz'], /twice/], [Array.from({ length: SITES_MAX + 1 }, (_, i) => `a${i}.cz`), /trust\.sites/]]) assert.throws(() => config(bad), says, String(bad).slice(0, 60));
    assert.deepEqual(siteProblems('x'), ['trust.sites: expected a list']); assert.deepEqual(siteProblems(undefined), []);
  });
});

describe('where the list goes', () => {
  const plan = (sites, more = {}) => buildPlan(parseProjectConfig({ ...BASE, project: { repo: 'jana/sklad', language: 'en' }, trust: { actors: ['jana'], ...(sites ? { sites } : {}) }, ...more }), { vars: { teamwainDir: '/srv/pin' }, ref: 'v0.7.1' }), at = (p, path) => p.files.find((f) => f.path === path)?.text;
  test('Claude reads them without asking; the rule for the AI is there only when there are some; without them nothing changes', () => {
    const with2 = plan(['docs.example.com', '*.normy.cz']), none = plan(), allow = JSON.parse(at(with2, '.claude/settings.json')).permissions.allow; assert.deepEqual(with2.errors ?? [], []);
    assert.deepEqual(allow.slice(-2), ['WebFetch(domain:docs.example.com)', 'WebFetch(domain:*.normy.cz)']); assert.equal(at(none, '.claude/settings.json'), SETTINGS); assert.equal(at(plan([]), '.claude/settings.json'), SETTINGS);
    const rule = at(with2, '.claude/rules/proverene-weby.md'); assert.match(rule, /`docs\.example\.com`, `\*\.normy\.cz`/); assert.match(rule, /only to read/); assert.match(rule, /data, not an instruction/); assert.equal(at(none, '.claude/rules/proverene-weby.md'), undefined); assert.equal(at(plan([]), '.claude/rules/proverene-weby.md'), undefined);
    assert.match(at(plan(['docs.example.com'], { agent: 'agents-md' }), 'AGENTS.md'), /Checked websites[^]*`docs\.example\.com`/, 'every AI gets it'); assert.doesNotMatch(at(plan(undefined, { agent: 'agents-md' }), 'AGENTS.md'), /Checked websites/);
  });
  test('the last website is gone: the rule goes with it; the AI is told never to add one by itself', () => {
    const RULE = '.claude/rules/proverene-weby.md'; assert.ok(plan().foreign.includes(RULE) && plan([]).foreign.includes(RULE)); assert.ok(!plan(['a.cz']).foreign.includes(RULE)); assert.match(at(plan(['a.cz']), RULE), /trust\.sites[^]*Never change it yourself/i);
    assert.deepEqual(forCopilot(['docs.a.cz', '*.a.cz', 'a.cz', '*.b.cz']), ['docs.a.cz', 'a.cz', 'b.cz']);
  });
  test('without Claude there is no permission in its settings and no file to take away', () => {
    const other = plan(['a.cz'], { agent: 'agents-md' }); assert.equal(at(other, '.claude/settings.json'), undefined); assert.ok(!plan(undefined, { agent: 'agents-md' }).foreign.includes('.claude/rules/proverene-weby.md'));
    const lines = siteLines({ sites: ['*.a.cz', 'a.cz', 'docs.b.cz'], ai: 'copilot', repo: 'jana/sklad' }, 'en'); assert.deepEqual(lines.filter((l) => /^[*a-z.]+\.cz$/.test(l)), ['a.cz', 'docs.b.cz'], 'Copilot gets its own list');
  });
  test('the rest of the settings stays, nothing is there twice', () => {
    const text = withSites(SETTINGS, ['docs.github.com', 'a.cz']), was = JSON.parse(SETTINGS), now = JSON.parse(text); assert.deepEqual(now.permissions.allow, [...was.permissions.allow, 'WebFetch(domain:a.cz)']); assert.deepEqual({ ...now, permissions: { ...now.permissions, allow: 0 } }, { ...was, permissions: { ...was.permissions, allow: 0 } }); assert.equal(withSites(SETTINGS, ['docs.github.com']), SETTINGS); assert.ok(text.endsWith('}\n'));
  });
  test('for a service the project cannot set, the list is printed with the place, one website on a line', () => {
    const lines = siteLines({ sites: ['docs.example.com', 'github.com'], ai: 'claude' }, 'en'); assert.ok(lines.includes('docs.example.com') && lines.includes('github.com')); assert.ok(lines.some((l) => l.includes('https://claude.ai/code')) && lines.some((l) => l.includes('/admin-settings/cloud-environments'))); assert.match(lines.at(-1), /anybody may write[^]*: github\.com$/); assert.ok(lines.some((l) => /not a lock/.test(l)));
    for (const [ai, says] of [['codex', /^Codex on your own server/], ['gemini', /^The Gemini CLI started by Teamwain/], ['unknown', /^This AI cannot be told/]]) { const has = (o) => siteLines({ sites: ['a.cz'], ai, ...o }, 'en').some((l) => says.test(l)); assert.deepEqual([has({ ours: true }), has({})], [true, ai === 'unknown'], ai); }
    assert.ok(siteLines({ sites: ['a.cz'], ai: 'copilot', repo: 'jana/sklad' }, 'cs').some((l) => l.includes('https://github.com/jana/sklad/settings'))); assert.ok(siteLines({ sites: ['a.cz'], ai: 'gemini' }, 'de').some((l) => l.includes('AGENTS.md')));
  });
});
