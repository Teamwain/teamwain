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
const APP = [{ path: 'index.html', type: 'blob' }, { path: 'pictures', type: 'tree' }];
/** The branch (folders `paths`) and the content of each folder: the built app, or what `inside` says (null = the call fails). */
const apiWith = (paths, calls = [], inside = {}) => async (m, p) => {
  calls.push([m, p]);
  if (paths === null) throw new Error('404');
  const ref = p.split('/').at(-1);
  if (ref === 'teamwain-previews') return { tree: paths.map((path) => ({ path, sha: `sha-${path}`, type: path.endsWith('.txt') ? 'blob' : 'tree' })) };
  const tree = ref.slice(4) in inside ? inside[ref.slice(4)] : APP;
  if (tree === null) throw new Error('502');
  return { tree };
};

test('a change with a folder on the previews branch gets its address and a QR; one without gets nothing', async () => {
  const calls = [];
  const out = await buildPreviews({ api: apiWith(['pr-13', 'pr-99', 'README.txt'], calls), repo: REPO, config: cfg(), activity: [...activity(13, 14), { kind: 'issue', number: 99 }] });
  assert.deepEqual(out.map((p) => p.number), [13]); // 14 has no folder, 99 is an issue, not a change
  assert.equal(out[0].url, URL13);
  assert.equal(out[0].qrSvg, qrSvg(URL13));
  // the branch and the one wanted folder, GET only
  assert.deepEqual(calls, [['GET', `/repos/${REPO}/git/trees/teamwain-previews`], ['GET', `/repos/${REPO}/git/trees/sha-pr-13`]]);
});

test('T183 (#1389): a folder with pictures only (a private project without Pages) is not a preview; a folder that cannot be read hides only itself', async () => {
  const inside = { 'pr-13': [{ path: 'pictures', type: 'tree' }], 'pr-14': [{ path: 'index.html', type: 'tree' }], 'pr-15': null };
  const out = await buildPreviews({ api: apiWith(['pr-13', 'pr-14', 'pr-15', 'pr-16'], [], inside), repo: REPO, config: cfg(), activity: activity(13, 14, 15, 16) });
  assert.deepEqual(out.map((p) => p.number), [16]);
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

test('T263 (#1597): next to the button it says what the preview works with, in every language', () => {
  for (const [lang, says] of [['cs', 'pracuje se skutečnými daty'], ['en', 'it works with real data'], ['de', 'arbeitet sie mit echten Daten']]) assert.ok(render(withPreview(), lang).includes(says), lang);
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
