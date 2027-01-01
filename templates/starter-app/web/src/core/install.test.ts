import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DISMISS_KEY, installHint, onInstallOffer, phonePlatform, rememberDismissed, wasDismissed } from './install.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1';
const IPHONE_OTHERS = ['EdgiOS/140.0', 'OPT/5.1', 'Ddg/18.6'].map((x) => IPHONE.replace('Mobile/', `${x} Mobile/`));
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const shown = (userAgent: string, o = {}) => installHint({ userAgent, standalone: false, dismissed: false, canPrompt: true, ...o });

test('only phones: never a computer, a tablet or another iPhone browser', () => {
  assert.equal(phonePlatform(IPHONE), 'ios');
  assert.equal(phonePlatform(IPHONE_CHROME), 'ios-chrome');
  assert.equal(phonePlatform(ANDROID), 'android');
  for (const ua of [DESKTOP, ...IPHONE_OTHERS, ANDROID.replace('Mobile ', ''), '']) assert.equal(shown(ua), null, ua);
});

test('not in the app started from the home screen, not after closing, on Android only with an install offer', () => {
  for (const ua of [IPHONE, ANDROID]) {
    assert.equal(shown(ua, { standalone: true }), null);
    assert.equal(shown(ua, { dismissed: true }), null);
  }
  assert.equal(shown(ANDROID, { canPrompt: false }), null);
  assert.equal(shown(IPHONE, { canPrompt: false }), 'ios');
});

test("the browser's install offer is taken over only where the hint shows its button", () => {
  const offer = (userAgent: string, o = {}) => {
    let prevented = false;
    const held = onInstallOffer({ preventDefault: () => { prevented = true; } }, { userAgent, standalone: false, dismissed: false, ...o });
    assert.equal(held, prevented);
    return prevented;
  };
  assert.equal(offer(ANDROID), true);
  for (const ua of [DESKTOP, ANDROID.replace('Mobile ', ''), IPHONE]) assert.equal(offer(ua), false, ua);
  assert.equal(offer(ANDROID, { dismissed: true }), false);
  assert.equal(offer(ANDROID, { standalone: true }), false);
});

test('closing is remembered; a store that throws breaks nothing', () => {
  const map = new Map<string, string>();
  const store = () => ({ getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) });
  assert.equal(wasDismissed(store), false);
  rememberDismissed(store);
  assert.equal(map.get(DISMISS_KEY), '1');
  assert.equal(wasDismissed(store), true);
  const broken = () => { throw new Error('SecurityError'); };
  assert.equal(wasDismissed(broken), false);
  assert.doesNotThrow(() => rememberDismissed(broken));
});
