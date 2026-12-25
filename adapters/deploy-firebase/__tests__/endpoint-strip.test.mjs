// Ported from <upstream> scripts/security/__tests__/strip.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// SEC-GATE-1: stripCode (komentáře a řetězce pryč, délka a řádky zůstávají) — základ skenu endpointů.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { stripCode, lineOf } from '../lib/endpoint-strip.mjs';

describe('stripCode', () => {
  test('zachová délku i čísla řádků', () => {
    const src = "const a = 1; // komentář\n/* blok\nna dva řádky */\nconst b = 'text';\n";
    const out = stripCode(src);
    assert.equal(out.length, src.length);
    assert.equal(out.split('\n').length, src.split('\n').length);
  });
  test('volání v komentáři a v řetězci zmizí, volání v kódu zůstane', () => {
    const out = stripCode("// gate(request)\nconst s = 'requireAuth(req)'; /* validateAuth(request) */\nawait gate(request, 'x', 1);");
    assert.equal((out.match(/gate\(/g) ?? []).length, 1);
    assert.equal(/requireAuth|validateAuth/.test(out), false);
  });
  test('regulární výraz s uvozovkou nepohltí zbytek souboru', () => {
    const out = stripCode("const r = /['\"]x/; onCall(a)");
    assert.match(out, /onCall\(a\)/);
  });
  test('dělení není regulární výraz; adresa v řetězci není komentář', () => {
    const out = stripCode("const a = b / 2; const u = 'https://x.cz/a'; onRequest(h)");
    assert.match(out, /onRequest\(h\)/);
  });
  test('šablonový řetězec s výrazem: výraz zůstane, text pryč', () => {
    const out = stripCode('const t = `text onCall( ${ foo(1) } další onRequest(`; gate(x)');
    assert.match(out, /foo\(1\)/);
    assert.equal(/onCall|onRequest/.test(out), false);
    assert.match(out, /gate\(x\)/);
  });
  test('lineOf', () => {
    assert.equal(lineOf('a\nb\nc', 0), 1);
    assert.equal(lineOf('a\nb\nc', 4), 3);
  });
});
