// The SSR bundle of the web (WEB-009 upstream, T2g4a2): lib/server-bundle.mjs - a temporary repo with the web source, its build and the copy of it.
// Ported from the upstream test; the `deployNotes` tests live in deploy-notes.test.mjs (T2g4b0); the real-registry parts are not part of this step (see
// docs/rozhodnuti/T2g4a2-skripty-gcp.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { checkServerBundle, functionsNeedingServerBundle } from '../lib/server-bundle.mjs';

const registry = { functions: [
  { name: 'ssrBlog', extraInputs: ['site/src', 'site\\astro.config.mjs'] },
  { name: 'collectEmail' },
  { name: 'weeklyJob', extraInputs: ['docs/templates'] },
] };

/** A temporary repo with settable file ages. */
function fixture({ copy = true, dist = true, srcAge = 100, distAge = 50, distRel = 'site/build/server', copyRel = 'backend/lib/server' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ssr-bundle-'));
  const w = (rel, text, ageSec) => {
    const f = join(root, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, text);
    const t = (Date.now() - ageSec * 1000) / 1000;
    utimesSync(f, t, t);
  };
  w('site/src/pages/blog.astro', 'source', srcAge);
  if (dist) { w(`${distRel}/entry.mjs`, 'export default 1', distAge); w(`${distRel}/chunks/a.mjs`, 'a', distAge); }
  if (copy) { w(`${copyRel}/entry.mjs`, 'export default 1', 0); w(`${copyRel}/chunks/a.mjs`, 'a', 0); }
  return { root, w, done: () => rmSync(root, { recursive: true, force: true }) };
}
const SOURCES = ['site/src'];
const LAYOUT = { distDir: 'site/build/server', copyDir: 'backend/lib/server' };
const problems = (f, over = {}) => checkServerBundle({ root: f.root, sources: SOURCES, ...LAYOUT, ...over });

const WEB = { webPrefix: 'site/' };

test('functionsNeedingServerBundle: by extraInputs into the web prefix only (also a backslash path), only of the asked names', () => {
  assert.deepEqual(functionsNeedingServerBundle(registry, ['ssrBlog', 'collectEmail'], WEB), ['ssrBlog']);
  assert.deepEqual(functionsNeedingServerBundle(registry, ['collectEmail'], WEB), []);
  assert.deepEqual(functionsNeedingServerBundle(registry, [], WEB), []);
  assert.deepEqual(functionsNeedingServerBundle(registry, ['weeklyJob'], WEB), [], 'extraInputs outside the web prefix need no bundle');
  assert.deepEqual(functionsNeedingServerBundle({ functions: [{ name: 'x', extraInputs: ['other/src'] }] }, ['x'], { webPrefix: 'other/' }), ['x']);
  assert.throws(() => functionsNeedingServerBundle(registry, ['ssrBlog']), /webPrefix .* is required/);
});

test('checkServerBundle: a fresh build and an identical copy -> ok', () => {
  const f = fixture();
  try { assert.deepEqual(problems(f), { ok: true, problems: [] }); } finally { f.done(); }
});

test('checkServerBundle: the copy step did not run (the copy is missing) -> a problem', () => {
  const f = fixture({ copy: false });
  try {
    const r = problems(f);
    assert.equal(r.ok, false);
    assert.match(r.problems.join('\n'), /the copy step did not run/);
  } finally { f.done(); }
});

test('checkServerBundle: the web build did not run (the web build directory is missing) -> a problem', () => {
  const f = fixture({ dist: false });
  try {
    const r = problems(f);
    assert.equal(r.ok, false);
    assert.match(r.problems.join('\n'), /site\/build\/server does not exist - the web build did not run/);
  } finally { f.done(); }
});

test('checkServerBundle: an OLD copy (a different file content) -> a problem - exactly the ssrBlog case of 8 Oct upstream', () => {
  const f = fixture();
  try {
    f.w('backend/lib/server/chunks/a.mjs', 'OLD BUNDLE', 0);
    const r = problems(f);
    assert.equal(r.ok, false);
    assert.match(r.problems.join('\n'), /differs from site\/build\/server.*different content 1/);
  } finally { f.done(); }
});

test('checkServerBundle: a new file missing in the copy / an old file left over -> a problem', () => {
  const f = fixture();
  try {
    f.w('site/build/server/chunks/new.mjs', 'n', 10);
    f.w('backend/lib/server/chunks/leftover.mjs', 'z', 0);
    const r = problems(f);
    assert.equal(r.ok, false);
    assert.match(r.problems.join('\n'), /missing 1, extra 1/);
  } finally { f.done(); }
});

test('checkServerBundle: the web source is newer than the build -> a problem even with an identical copy; without sources the age is not checked', () => {
  const f = fixture({ srcAge: 5, distAge: 60 });
  try {
    const r = problems(f);
    assert.equal(r.ok, false);
    assert.match(r.problems.join('\n'), /the web source is newer/);
    assert.equal(problems(f, { sources: [] }).ok, true);
  } finally { f.done(); }
});

test('the layout is REQUIRED (there is no built-in one) and any other layout works', () => {
  const f = fixture({ distRel: 'out/dist', copyRel: 'srv/copy' });
  try {
    assert.throws(() => checkServerBundle({ root: f.root, sources: SOURCES }), /distDir and copyDir are required/);
    assert.equal(problems(f).ok, false, 'the layout of the other fixture is not there');
    assert.deepEqual(problems(f, { distDir: 'out/dist', copyDir: 'srv/copy' }), { ok: true, problems: [] });
  } finally { f.done(); }
});
