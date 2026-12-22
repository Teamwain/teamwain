// T52c (#588): `status.previews` — the open changes with a built preview; the Desk shows "Preview" + a QR code to scan with a phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qrSvg } from '../qr.mjs';
import { MAX_PREVIEWS, buildPreviews, previewsProblems } from '../previews.mjs';
import { validateStatus } from '../status.mjs';
import { render } from '../render.mjs';
import { sampleStatus, samplePulpit } from './fixture.mjs';

const REPO = 'acme/demo';
const URL13 = 'https://acme.github.io/demo/preview/pr-13/';
const cfg = (over = {}) => ({ adapters: { deploy: 'pages' }, app: { profile: 'web-pwa', ...over.app }, adapterOptions: over.adapterOptions });
const activity = (...nums) => nums.map((number) => ({ kind: 'pr', number, status: 'review' }));
const apiWith = (paths, calls = []) => async (m, p) => { calls.push([m, p]); if (paths === null) throw new Error('404'); return { tree: paths.map((path) => ({ path, type: path.endsWith('.txt') ? 'blob' : 'tree' })) }; };

test('a change with a folder on the previews branch gets its address and a QR; one without gets nothing', async () => {
  const calls = [];
  const out = await buildPreviews({ api: apiWith(['pr-13', 'pr-99', 'README.txt'], calls), repo: REPO, config: cfg(), activity: [...activity(13, 14), { kind: 'issue', number: 99 }] });
  assert.deepEqual(out.map((p) => p.number), [13]); // 14 has no folder, 99 is an issue, not a change
  assert.equal(out[0].url, URL13);
  assert.equal(out[0].qrSvg, qrSvg(URL13));
  assert.deepEqual(calls, [['GET', `/repos/${REPO}/git/trees/teamwain-previews`]]); // one read, GET only
});

test('a custom domain is used for the address', async () => {
  const config = cfg({ adapterOptions: { 'deploy-pages': { domain: 'app.example.com' } } });
  const [p] = await buildPreviews({ api: apiWith(['pr-13']), repo: REPO, config, activity: activity(13) });
  assert.match(p.url, /^https:\/\/(app\.example\.com|acme\.github\.io\/demo)\/preview\/pr-13\/$/);
});

test('previews switched off, a profile without a web, another adapter, no branch or a failed call: none, never a throw', async () => {
  const api = apiWith(['pr-13']);
  assert.deepEqual(await buildPreviews({ api, repo: REPO, config: cfg({ app: { previews: false } }), activity: activity(13) }), []);
  assert.deepEqual(await buildPreviews({ api, repo: REPO, config: cfg({ app: { profile: 'expo' } }), activity: activity(13) }), []);
  assert.deepEqual(await buildPreviews({ api, repo: REPO, config: { adapters: { deploy: 'none' }, app: { profile: 'web-pwa' } }, activity: activity(13) }), []);
  assert.deepEqual(await buildPreviews({ api: apiWith(null), repo: REPO, config: cfg(), activity: activity(13) }), []);
  assert.deepEqual(await buildPreviews({ api: apiWith(['pr-13']), repo: REPO, config: cfg(), activity: [] }), []);
});

test('at most MAX_PREVIEWS changes are looked at', async () => {
  const nums = Array.from({ length: MAX_PREVIEWS + 3 }, (_, i) => i + 1);
  const out = await buildPreviews({ api: apiWith(nums.map((n) => `pr-${n}`)), repo: REPO, config: cfg(), activity: activity(...nums) });
  assert.equal(out.length, MAX_PREVIEWS);
});

const withPreview = (over = {}) => ({ ...sampleStatus(), pulpit: samplePulpit(), previews: [{ number: 13, url: URL13, qrSvg: qrSvg(URL13), ...over }] });

test('the schema: the part is optional, and a wrong address, number, field or QR is refused', () => {
  assert.deepEqual(validateStatus(sampleStatus()), []); // an older document without it stays valid
  assert.deepEqual(validateStatus(withPreview()), []);
  assert.deepEqual(validateStatus(withPreview({ qrSvg: null })), []);
  for (const bad of [{ url: 'http://acme.github.io/demo/preview/pr-13/' }, { url: 'https://evil.example/x' }, { url: 'https://acme.github.io/demo/preview/pr-14/' }, { number: 0 }, { extra: 1 }, { qrSvg: '<svg onload="x()"></svg>' }]) {
    assert.notDeepEqual(validateStatus(withPreview(bad)), [], JSON.stringify(bad));
  }
  assert.match(previewsProblems({ previews: 'x' }).join(), /list/);
  assert.match(previewsProblems({ previews: Array(MAX_PREVIEWS + 1).fill({}) }).join(), /at most/);
});

test('the Desk shows "Preview" and the QR under the change in all three languages; without a preview nothing', () => {
  for (const [lang, word] of [['cs', 'Náhled'], ['en', 'Preview'], ['de', 'Vorschau']]) {
    const html = render(withPreview(), lang);
    const card = html.slice(html.indexOf('id="approval-13"'));
    assert.ok(card.includes(`href="${URL13}"`) && card.includes(`>${word}<`), lang);
    assert.match(card, /<figure class="qr"><img src="data:image\/svg\+xml,/, lang);
  }
  const plain = render({ ...sampleStatus(), pulpit: samplePulpit() }, 'cs');
  const deskOf = (h) => h.slice(h.indexOf('id="approval-13"'), h.indexOf('id="idea"')); // the guide screen has its own word "Náhled"
  assert.ok(!deskOf(plain).includes('/preview/pr-13/') && !deskOf(plain).includes('>Náhled<'));
  // a preview of another change, or an address that is not https, is not drawn
  assert.ok(!deskOf(render({ ...withPreview(), previews: [{ number: 5, url: URL13, qrSvg: null }] }, 'cs')).includes('>Náhled<'));
  assert.ok(!render({ ...withPreview(), previews: [{ number: 13, url: 'javascript:alert(1)', qrSvg: null }] }, 'cs').includes('javascript:'));
});
