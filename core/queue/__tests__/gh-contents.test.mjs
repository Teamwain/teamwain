// VETO-JADRO-ZUZENI-R1 (#1326): loadContents / readerOf in gh-contents.mjs — behaviour moved out of the queue commands (fail closed → risk B); the re-export is the same function
// and the module has no relative imports (a signing daemon must not pull the dispatcher graph through it). No network. Port of upstream gh-contents.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadContents, readerOf } from '#core/queue/gh-contents.mjs';
import * as pq from '#core/queue/bin/prompt-queue.mjs';
import * as commands from '#core/queue/queue-commands.mjs';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

test('loadContents: obsah, 404 = null, HTTP chyba / složka / výjimka / chybějící SHA = Error', async () => {
  const calls = [];
  const client = {
    raw: async (method, path) => {
      calls.push([method, path]);
      if (path.startsWith('/contents/a/ok.mjs')) return { ok: true, status: 200, data: { encoding: 'base64', content: b64('x = 1') } };
      if (path.startsWith('/contents/a/missing.mjs')) return { ok: false, status: 404 };
      if (path.startsWith('/contents/a/err.mjs')) return { ok: false, status: 500 };
      if (path.startsWith('/contents/a/dir')) return { ok: true, status: 200, data: [] };
      throw new Error('síť');
    },
  };
  const m = await loadContents(client, ['a/ok.mjs', 'a/missing.mjs', 'a/err.mjs', 'a/dir', 'a/boom.mjs', 'a/sp ace.mjs'], 'abc');
  assert.equal(m.get('a/ok.mjs'), 'x = 1');
  assert.equal(m.get('a/missing.mjs'), null);
  for (const f of ['a/err.mjs', 'a/dir', 'a/boom.mjs']) assert.ok(m.get(f) instanceof Error, f);
  assert.ok(calls.every(([method]) => method === 'GET'));
  assert.ok(calls.some(([, p]) => p === '/contents/a/sp%20ace.mjs?ref=abc'));
  const noRef = await loadContents(client, ['a/ok.mjs'], '');
  assert.ok(noRef.get('a/ok.mjs') instanceof Error);
});

test('readerOf: nenačtený soubor nebo uložená chyba = výjimka; null projde', () => {
  const read = readerOf(new Map([['a', 'A'], ['n', null], ['e', new Error('x')]]));
  assert.equal(read('a'), 'A');
  assert.equal(read('n'), null);
  assert.throws(() => read('e'), /x/);
  assert.throws(() => read('z'), /nebyl načten/);
});

test('queue-commands.mjs and bin/prompt-queue.mjs re-export the same functions; gh-contents.mjs has no relative imports', () => {
  assert.equal(pq.loadContents, loadContents);
  assert.equal(pq.readerOf, readerOf);
  assert.equal(commands.loadContents, loadContents);
  const src = readFileSync(new URL('../gh-contents.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^\s*(?:import|export)\b[^;]*\bfrom\s*['"]\./m);
});
