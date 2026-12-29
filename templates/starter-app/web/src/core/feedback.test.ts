// Tests of the "I want a change" link (T54). Fake secrets are built from pieces so that no secret scanner mistakes this file for a leak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEEDBACK_LIMITS, buildFeedback, feedbackEnabled, ideaUrl } from './feedback.ts';

const mail = ['ann', '@', 'example', '.com'].join('');
const token = ['gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('');
const params = (link: string) => new URL(link).searchParams;

test('the screen description holds the path and the window size, never query, hash or user info', () => {
  const f = buildFeedback({ url: `https://owner.github.io/app/list/?mail=${mail}&t=1#top`, width: 390, height: 844, version: '1.2.3' });
  assert.match(f.screen, /Page: https:\/\/owner\.github\.io\/app\/list\/ \|/);
  assert.match(f.screen, /Window: 390x844/);
  assert.match(f.screen, /Version: 1\.2\.3/);
  for (const bad of [mail, 'mail=', '#top', 't=1']) assert.ok(!f.screen.includes(bad), bad);
});

test('odd inputs give "unknown" instead of an error', () => {
  for (const url of [undefined, null, 42, 'javascript:alert(1)', {}]) {
    const f = buildFeedback({ url, width: Number.NaN, height: -5, version: undefined });
    assert.match(f.screen, /Page: unknown \| Window: unknown \| Version: unknown/);
  }
});

test('a secret in the version or address never reaches the text', () => {
  const f = buildFeedback({ url: `https://a.example/${token}`, version: `v ${token} ${mail}` });
  assert.ok(!f.screen.includes(token) && !f.screen.includes(mail), f.screen);
});

test('the link is a prefilled idea form: template, label, title and the text in the form field and in body, all encoded', () => {
  const link = ideaUrl('owner/my-app', buildFeedback({ url: 'https://owner.github.io/my-app/?x=1', width: 800, height: 600 }));
  assert.match(link, /^https:\/\/github\.com\/owner\/my-app\/issues\/new\?template=new-idea\.yml&labels=teamwain%3Aidea&title=Idea%3A%20&idea=/);
  const p = params(link);
  assert.equal(p.get('template'), 'new-idea.yml');
  assert.equal(p.get('labels'), 'teamwain:idea');
  assert.equal(p.get('title'), 'Idea: ');
  assert.equal(p.get('idea'), p.get('body'));
  assert.match(p.get('idea') ?? '', /^Page: https:\/\/owner\.github\.io\/my-app\/ \| Window: 800x600 \| Version: unknown\n\n$/);
  assert.ok(!/[\s"<>]/.test(link), 'nothing unencoded in the link');
});

test('the link stays below the limit even for a very long address', () => {
  const f = { screen: 'x'.repeat(20000) };
  const link = ideaUrl('owner/my-app', f);
  assert.ok(link.length <= FEEDBACK_LIMITS.urlMax, String(link.length));
  assert.ok(link.length < 8000);
  const real = buildFeedback({ url: `https://a.example/${'p/'.repeat(5000)}`, width: 1, height: 1 });
  assert.ok(ideaUrl('owner/my-app', real).length <= FEEDBACK_LIMITS.urlMax);
});

test('only a valid owner/name gives a link', () => {
  const f = buildFeedback({});
  for (const bad of ['', 'owner', 'a/b/c', 'ow ner/x', 'owner/x?y=1', '../x', 5, null, undefined]) assert.equal(ideaUrl(bad, f), '', String(bad));
});

test('the button is on unless the setting is exactly false', () => {
  assert.equal(feedbackEnabled(true), true);
  assert.equal(feedbackEnabled(false), false);
  for (const v of [undefined, null, 0, '', 'false']) assert.equal(feedbackEnabled(v), true, String(v));
});
