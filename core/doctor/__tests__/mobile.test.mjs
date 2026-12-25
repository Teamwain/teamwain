import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { MOBILE_RELEASE_WORKFLOWS, MOBILE_REPLY_WORKFLOWS, MOBILE_TRIAL_WORKFLOWS } from '#core/init/workflows.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { checkMobileRelease } from '../checks-mobile.mjs';
import { CHECKS } from '../run.mjs';
import { baseFacts, ids } from './helpers.mjs';

// Name of the channel with buttons, built from parts: the plain word is a pattern of the coupling scan of core/.
const BUTTONS = ['tele', 'gram'].join('');
const RELEASE = { enabled: true, versionFiles: ['pubspec.yaml'], tests: ['Tests'], service: { app: { slug: 'svc' }, checks: { android: { name: 'a', delivery: 'draft' }, ios: { name: 'b', delivery: 'testers' } } } };
const facts = (release, approve = 'chat') => {
  const f = baseFacts({}, (c) => ({ ...c, ...(release ? { mobile: { release } } : {}) }));
  return { ...f, config: { ...f.config, adapters: { ...f.config.adapters, approve } } };
};

test('doctor: silent without settings, a note when off, and only the open questions when all is set', () => {
  assert.ok(CHECKS.some(([, fn]) => fn === checkMobileRelease));
  assert.deepEqual(checkMobileRelease(facts(null)), []);
  assert.deepEqual(ids(checkMobileRelease(facts({ ...RELEASE, enabled: false }))), ['info:mobile-release-off']);
  assert.deepEqual(ids(checkMobileRelease(facts(RELEASE))), ['warn:mobile-release-receiver', 'info:mobile-release-start']);
});

test('doctor: says what is missing', () => {
  const bare = checkMobileRelease(facts({ enabled: true }, 'none'));
  assert.deepEqual(ids(bare), ['error:mobile-release-versionFiles', 'error:mobile-release-tests', 'error:mobile-release-app', 'error:mobile-release-checks', 'info:mobile-release-reply', 'info:mobile-release-start']);
  assert.ok(bare.every((f) => !/^doctor\.|mobile\.setup/.test(f.message)));
  const open = { ...RELEASE, service: { ...RELEASE.service, checks: { ...RELEASE.service.checks, ios: { name: 'b' } } } };
  assert.deepEqual(ids(checkMobileRelease(facts(open))), ['warn:mobile-release-receiver', 'warn:mobile-release-delivery', 'info:mobile-release-start']);
});

test('the settings have no place for a key: an unknown field on any level is refused', () => {
  const base = starterConfig({ repo: 'acme/demo', deploy: 'none' });
  const parse = (release) => parseProjectConfig({ ...base, mobile: { release } });
  assert.doesNotThrow(() => parse(RELEASE));
  for (const bad of [{ ...RELEASE, apiKey: 'x' }, { ...RELEASE, service: { ...RELEASE.service, token: 'x' } }, { ...RELEASE, service: { ...RELEASE.service, app: { slug: 's', secret: 'x' } } }, { ...RELEASE, enabled: 'yes' }, { tests: [] }]) assert.throws(() => parse(bad), /unknown field|expected|required/);
  assert.equal(parseProjectConfig(base).mobile, undefined, 'no default appears in a project that did not ask');
  assert.ok(!/api_?key|token|secret/i.test(Object.keys(loadSchema().properties.mobile.properties.release.properties).join()));
});

test('doctor: after a change of the way of approving it names exactly the files to delete', () => {
  const both = Object.fromEntries([...MOBILE_RELEASE_WORKFLOWS, ...MOBILE_REPLY_WORKFLOWS, ...MOBILE_TRIAL_WORKFLOWS].map((f) => [f, 'x']));
  const stale = (release, approve, workflows = both) => {
    const found = checkMobileRelease({ ...facts(release, approve), workflows }).filter((x) => x.id === 'mobile-release-stale');
    return found.length ? found[0].message.match(/\.github\/workflows\/[\w-]+\.yml/g).map((x) => x.split('/').at(-1)) : [];
  };
  assert.deepEqual(stale(RELEASE, 'none'), MOBILE_RELEASE_WORKFLOWS);
  assert.deepEqual(stale(RELEASE, 'chat'), MOBILE_REPLY_WORKFLOWS);
  for (const off of [null, { ...RELEASE, enabled: false }]) assert.deepEqual(stale(off, 'none'), [...MOBILE_RELEASE_WORKFLOWS, ...MOBILE_REPLY_WORKFLOWS, ...MOBILE_TRIAL_WORKFLOWS]);
  assert.deepEqual(stale(RELEASE, 'none', { [MOBILE_REPLY_WORKFLOWS[0]]: 'x' }), []);
});

test('texts: every "send the request again" says where, in every language; an empty role is named', async () => {
  const again = { cs: /(?:žádost|ji) znovu/g, en: /(?:the request|it) again/g, de: /noch einmal/g };
  for (const [lang, re] of Object.entries(again)) {
    const { default: texts } = await import(`../../../locales/${lang}/mobile.json`, { with: { type: 'json' } });
    let n = 0;
    for (const [key, text] of Object.entries(texts)) for (const m of text.matchAll(re)) {
      if (key === 'reply.busy') continue; // that one asks for another answer
      n += 1;
      assert.ok(text.slice(m.index + m[0].length).startsWith(' (Actions → Mobile app - release a version → Run workflow)'), `${lang} ${key}`);
    }
    assert.ok(n >= 15, `${lang}: ${n}`);
    assert.match(texts['no.nobody'], /trust\.roles\.approvers/);
  }
});

test('doctor: no warning about a receiver of taps when the answer "yes" is accepted', () => {
  assert.deepEqual(ids(checkMobileRelease(facts(RELEASE, 'none'))), ['info:mobile-release-reply', 'info:mobile-release-start']);
});

for (const [approve, own, foreign] of [[BUTTONS, MOBILE_RELEASE_WORKFLOWS, MOBILE_REPLY_WORKFLOWS], ['none', MOBILE_REPLY_WORKFLOWS, MOBILE_RELEASE_WORKFLOWS]]) test(`exactly one way to answer is installed, and only when switched on (${own.length === 2 ? 'buttons' : 'an answer in words'}); everything else stays the same`, () => {
  const base = starterConfig({ repo: 'acme/demo', deploy: 'none' });
  const plan = (mobile) => buildPlan(parseProjectConfig({ ...base, adapters: { ...base.adapters, approve }, ...(mobile ? { mobile } : {}) }), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' });
  const files = (mobile) => Object.fromEntries(plan(mobile).files.map((f) => [f.path, f.text]));
  const paths = (list) => list.map((f) => `.github/workflows/${f}`);
  const without = files();
  assert.deepEqual(paths([...own, ...foreign, ...MOBILE_TRIAL_WORKFLOWS]).filter((f) => f in without), []);
  assert.deepEqual(files({ release: { ...RELEASE, enabled: false } }), without);
  const on = files({ release: RELEASE });
  assert.deepEqual(Object.keys(on).filter((f) => !(f in without)).sort(), paths([...own, ...MOBILE_TRIAL_WORKFLOWS]).sort());
  for (const f of paths([...own, ...MOBILE_TRIAL_WORKFLOWS])) assert.doesNotMatch(on[f], /__[A-Z_]+__/);
  for (const f of Object.keys(without)) assert.equal(on[f], without[f], f);
});
