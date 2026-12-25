// HTTP check selection - node --test. Ported from the upstream test; the checks are project data (files.publicEndpoints).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadHttpChecks, selectHttpChecks } from '../lib/http-checks.mjs';
import { resolveOptions } from '../lib/options.mjs';
import { PUBLIC_ENDPOINTS, CONFIG } from './fixture.mjs';

const opts = resolveOptions({ config: CONFIG });
const CHECKS = [...loadHttpChecks(PUBLIC_ENDPOINTS, opts), ['ping', 'https://acme.example/ping', 200, 'pong']];

test('selectHttpChecks: funkce z only bez záznamu jsou v `unchecked`', () => {
  const r = selectHttpChecks({ only: new Set(['ping', 'neniVSeznamu', 'aTaky']), checks: CHECKS });
  assert.deepEqual(r.checks.map(([fn]) => fn), ['ping']);
  assert.deepEqual(r.unchecked, ['aTaky', 'neniVSeznamu']);
});

test('selectHttpChecks: bez only = kontroly exportovaných funkcí, `unchecked` prázdné; --no-http = nic', () => {
  const r = selectHttpChecks({ exported: new Set(['ping', 'fnPublic']), checks: CHECKS });
  assert.deepEqual(r.checks.map(([fn]) => fn).sort(), ['fnPublic', 'ping']);
  assert.deepEqual(r.unchecked, []);
  assert.deepEqual(selectHttpChecks({ only: new Set(['x']), noHttp: true, checks: CHECKS }), { checks: [], unchecked: [] });
});

test('HTTP_CHECKS: každý záznam má [funkce, https URL, stav]', () => {
  for (const [fn, url, code] of CHECKS) {
    assert.match(fn, /^[A-Za-z0-9_]+$/);
    assert.match(url, /^https:\/\//);
    assert.ok(Number.isInteger(code));
  }
});

test('callable funkce má HTTP kontrolu callable → 401 (URL z šablony options)', () => {
  const r = selectHttpChecks({ only: new Set(['fnCallable']), checks: CHECKS });
  assert.deepEqual(r.unchecked, []);
  assert.deepEqual(r.checks.map(([fn, , code, kind]) => [fn, code, kind]), [['fnCallable', 401, 'callable']]);
  assert.equal(r.checks[0][1], 'https://europe-west3-acme-demo.cloudfunctions.net/fnCallable');
});

test('chybný soubor kontrol = chyba (fail closed): bez pole checks, ne-https URL, jméno mimo identifikátor, stav není číslo', () => {
  assert.throws(() => loadHttpChecks({}, opts), /checks array is missing/);
  assert.throws(() => loadHttpChecks({ checks: [{ function: 'a', url: 'http://x', expectStatus: 200 }] }, opts), /url must be https/);
  assert.throws(() => loadHttpChecks({ checks: [{ function: 'a b', expectStatus: 200 }] }, opts), /identifier/);
  assert.throws(() => loadHttpChecks({ checks: [{ function: 'a', expectStatus: '200' }] }, opts), /expectStatus/);
});
