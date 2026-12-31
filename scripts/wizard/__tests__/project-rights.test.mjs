// T222 (#1465): before a page of GitHub asks for a permission, the wizard says what it lets us do; privacy and terms are under every screen. Without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { json, source, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render');
const CFG = { ...json('wizard/config.json'), loginUrl: '/api/login', startUrl: '/api/install' };
const NONE = { exists: false, installUrl: 'https://x.example/api/install?target=1' };
const at = (project = {}, o = {}) => { const s = { ...M.initialState('en'), screen: 'project', solo: true, login: 'jana', ...o }; s.build = { ...s.build, description: 'Shop' }; s.project = { ...s.project, name: 'shop', ...project }; return s; };
const page = (s, lang = 'en') => R.render({ ...s, lang }, json(`locales/${lang}/wizard.json`), CFG);

test('the sentence stands before every page of GitHub that asks, in every language, and nowhere else', () => {
  const asks = { 'signed out': at({}, { login: null }), 'signed out, came back': at({}, { login: null, returning: true }), 'first visit': at({ lookup: { ...NONE, make: 'install' } }), 'a new permission': at({ lookup: { ...NONE, make: 'allow', installationId: 7 } }),
    'made by hand': at({ byHand: true, lookup: { exists: true, appInstalled: false, installUrl: 'https://github.com/apps/x/installations/new' } }) };
  // the project is made by us with what was allowed before; the person makes an empty project; the person takes projects away from us
  const quiet = { 'made by us': [at({ lookup: { ...NONE, make: 'now' } }), 'data-action="make-project"'], 'an empty project by hand': [at({ byHand: true, lookup: { exists: false } }), 'data-action="open-create"'],
    'fewer projects for us': [at({ lookup: { exists: true, appInstalled: true, scope: 'all', company: true, installationId: 7 } }), 'settings/installations/7'] };
  const seen = new Set();
  for (const lang of M.LANGS) {
    const d = json(`locales/${lang}/wizard.json`), said = R.esc(d['project.rights']);
    const more = `${said} <a class="" href="https://teamwain.app/security" target="_blank" rel="noopener noreferrer" hreflang="en">${R.esc(d['project.rights.more'])}</a></p>`;
    for (const [name, s] of Object.entries(asks)) { const out = page(s, lang); assert.equal(out.split(said).length, 2, `${lang}: ${name}`); assert.ok(out.includes(more), `${lang}: ${name}, the exact list is one press away`); assert.ok(out.indexOf(said) < out.indexOf('class="btn main"'), `${lang}: ${name}, read before the button`); }
    for (const [name, [s, link]] of Object.entries(quiet)) { const out = page(s, lang); assert.ok(out.includes(link), `${lang}: ${name}`); assert.ok(!out.includes(said), `${lang}: ${name} asks for no permission`); }
    seen.add(said);
  }
  assert.equal(seen.size, M.LANGS.length, 'each language has its own words');
});

test('the words follow the rights of the App: whoever changes them rewrites `project.rights` in all languages', () => {
  // create a private project = repository_creation · read and write tasks = issues · proposed changes = pull_requests, so "whole files", not "files" (CH13) · see how the work is going = actions · no files = no contents · "the projects you give us access to" = all of them with "All repositories" · keys: their names, never the values = secrets: read
  assert.deepEqual(json('worker/github-app.json').default_permissions, { actions: 'read', issues: 'write', metadata: 'read', pull_requests: 'write', repository_creation: 'write', secrets: 'read' });
});

test('the logs and saved results of a run, which GitHub would let us open, are asked for nowhere (promised in /security and SECURITY.md)', () => {
  const src = new URL('../../../worker/src/', import.meta.url), files = readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.mjs'));
  assert.ok(files.includes('github.mjs') && files.length > 20, 'the code of the server was found');
  const opens = /\/logs\b|\/artifacts\b|\b(?:logs|artifacts|archive_download)_url\b/;
  for (const call of ['/actions/runs/7/logs', '/actions/jobs/7/logs', '/actions/artifacts/7/zip', 'run.logs_url', 'archive_download_url']) assert.match(call, opens);
  for (const file of files) assert.doesNotMatch(readFileSync(new URL(file, src), 'utf8'), opens, file);
});

test('privacy and terms: under every screen, marked as English, and none without a website', () => {
  assert.match(source('index.html'), /<\/main>[\s\S]*<p class="legal" id="legal"><\/p>/);
  assert.match(source('js/app.js'), /getElementById\('legal'\)\.innerHTML = R\.legal\(state, R\.makeTr\(dict\), cfg\)/);
  for (const lang of M.LANGS) {
    const d = json(`locales/${lang}/wizard.json`), out = R.legal({ lang }, R.makeTr(d), CFG);
    assert.deepEqual([...out.matchAll(/<a [^>]*href="([^"]+)" target="_blank" rel="noopener noreferrer" hreflang="en">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]),
      [['https://teamwain.app/privacy', R.esc(d['legal.privacy'])], ['https://teamwain.app/terms', R.esc(d['legal.terms'])]], lang);
  }
  assert.match(R.legal({ lang: 'en' }, (k) => k, { siteUrl: 'https://teamwain.app', contactEmail: 'hello@teamwain.app' }), /<a href="mailto:hello@teamwain\.app">hello@teamwain\.app<\/a>/);
  assert.doesNotMatch(R.legal({ lang: 'en' }, (k) => k, { siteUrl: 'https://teamwain.app', contactEmail: '"><b>' }), /mailto|<b>/);
  assert.equal(R.legal({ lang: 'en' }, (k) => k, {}), '');
  assert.equal(R.legal({ lang: 'en' }, (k) => k, { siteUrl: 'javascript:alert(1)' }).trim(), '', 'only a safe address');
});
