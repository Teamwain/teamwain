// The signed-in overview (deploy/start/prehled/, T86b5 #978) without a browser, on the Worker of desk-harness.mjs: used by prehled.test.mjs and prehled-says.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { returnDesk, setup } from './desk-harness.mjs';
import { ROOT, wiz } from './helpers.mjs';
import { codeOf, ORIGIN } from './worker-harness.mjs';

const require = createRequire(import.meta.url);
export const JS = join(ROOT, 'deploy', 'start', 'prehled', 'js');
export const A = require(join(JS, 'api.js')), F = require(join(JS, 'flow.js')), P = require(join(JS, 'render.js')), S = require(join(JS, 'strings.js'));
export const LANGS = ['en', 'cs', 'de'];
/** One file with a protection switched off. */
export function mutant(name, from, to) {
  const src = readFileSync(join(JS, `${name}.js`), 'utf8');
  assert.equal(src.split(from).length, 2, `anchor in ${name}.js: ${from}`);
  const mod = { exports: {} };
  new Function('module', 'require', src.replace(from, to))(mod, (id) => require(join(JS, id)));
  return mod.exports;
}
export const memory = (init = {}) => { const m = new Map(Object.entries(init)); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

/** The page without a browser. `h` = the Worker of desk-harness; `net.down` = the network is gone, `net.full` = the path the server refuses with 429, `net.hold` = `{ path, until }`: the answer of that path waits for the promise, `net.lost` = the answer to a write gets lost on the way back. */
export function page(h, { area = memory(), flow = F, lang = 'cs', visits, now } = {}) {
  const net = { down: false, lost: false, full: '', asked: [] };
  const fetch = async (url, init) => {
    if (net.down) throw new TypeError('fetch failed');
    net.asked.push({ path: new URL(url).pathname, auth: init.headers.Authorization, method: init.method });
    if (net.full && url.endsWith(net.full)) return new Response('{"error":"rate-limited"}', { status: 429 });
    const res = await h.app(new Request(url, { method: init.method, headers: { ...init.headers, Origin: ORIGIN }, body: init.body }), h.env);
    if (net.hold && url.endsWith(net.hold.path)) await net.hold.until;
    if (net.lost && init.method === 'POST') throw new TypeError('connection lost');
    return res;
  };
  const views = [];
  const make = (f) => f.createFlow({ api: A.createApi({ base: 'https://api.example.test', fetch, area, wizard: wiz('api') }), kept: A.tabValue(area, A.KEEP_KEY), visits, now, lang, paint: (s) => views.push(P.render(s)) });
  const f = make(flow);
  return { f, s: f.state, net, area, views, html: () => P.render(f.state), again: () => page(h, { area, flow, lang }) };
}
export const signed = async (h, p) => { await p.f.start({ code: codeOf(await returnDesk(h)), refused: '', repo: 'proj' }); return p; };
export const ready = async (st, o) => { const h = setup(st); return { h, ...(await signed(h, page(h, o))) }; };
export const written = (h) => h.calls.filter((c) => c.method === 'POST' && /\/(comments|issues)$/.test(c.path)).map((c) => JSON.parse(c.body));
export const orange = (html) => (html.match(/class="[^"]*\bbtn main\b(?!-)/g) ?? []).length;
export const cs = (k) => P.esc(P.tr('cs', k));
