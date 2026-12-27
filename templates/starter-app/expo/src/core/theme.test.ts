// Tests of the theme logic (T19c1, issue #412). Run by `npm test`; no Expo, no file, no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FALLBACK, buildTheme, normalizeHex, sizeToNumber } from './theme.ts';

const GOOD = {
  color: { primary: '#6B9080', onPrimary: '#fff', surface: '#F6F4E8', text: '#1a202c', accent: '#2f855a', accentSurface: '#f0fff4', border: '#dddddd', danger: '#c53030', dangerSurface: '#fff5f5' },
  radius: { sm: '10px', md: '12px' },
  space: { xs: '0.5rem', sm: '8px', md: '0.75rem', lg: '1rem' },
  font: { family: 'Inter' },
};

test('a valid file is taken as it is: hex normalised, sizes as numbers (rem = 16), the font name kept', () => {
  const { theme, skipped } = buildTheme(GOOD);
  assert.deepEqual(skipped, []);
  assert.equal(theme.color.primary, '#6b9080');
  assert.equal(theme.color.onPrimary, '#ffffff');
  assert.deepEqual(theme.radius, { sm: 10, md: 12 });
  assert.deepEqual(theme.space, { xs: 8, sm: 8, md: 12, lg: 16 });
  assert.equal(theme.fontFamily, 'Inter');
});

test('no file, a broken file or the wrong type of JSON: the starter look, nothing thrown', () => {
  for (const bad of [undefined, null, 'text', 42, [], [GOOD], {}]) {
    const { theme } = buildTheme(bad);
    assert.deepEqual(theme, FALLBACK);
  }
});

test('the system font is no font name: `system-ui` gives the system font without a warning', () => {
  const { theme, skipped } = buildTheme({ font: { family: 'system-ui' } });
  assert.equal(theme.fontFamily, undefined);
  assert.deepEqual(skipped, []);
});

test('a hostile or wrong value is dropped (never passed on), the starter value is used and the key is named', () => {
  const { theme, skipped } = buildTheme({
    color: { primary: 'red; background:url(//evil)', surface: '#12345', text: 'javascript:alert(1)', accent: 123, border: null },
    radius: { sm: 'calc(100% - 1px)', md: '-4px' },
    space: { xs: '8', sm: '9999px', md: ['1rem'] },
    font: { family: 'Arial", sans-serif; x' },
  });
  assert.equal(theme.color.primary, FALLBACK.color.primary);
  assert.equal(theme.color.surface, FALLBACK.color.surface);
  assert.equal(theme.color.text, FALLBACK.color.text);
  assert.equal(theme.color.accent, FALLBACK.color.accent);
  assert.equal(theme.color.border, FALLBACK.color.border);
  assert.deepEqual(theme.radius, FALLBACK.radius);
  assert.deepEqual(theme.space, FALLBACK.space);
  assert.equal(theme.fontFamily, undefined);
  assert.deepEqual(skipped.sort(), ['color.accent', 'color.border', 'color.primary', 'color.surface', 'color.text', 'font.family', 'radius.md', 'radius.sm', 'space.md', 'space.sm', 'space.xs']);
});

test('a good value next to a bad one still counts, and a key the starter does not know is ignored (and never reaches the theme)', () => {
  const { theme, skipped } = buildTheme({ color: { primary: '#112233', text: 'nope', glitter: '#ff00ff', __proto__: { primary: '#000000' } } });
  assert.equal(theme.color.primary, '#112233');
  assert.equal(theme.color.text, FALLBACK.color.text);
  assert.deepEqual(skipped, ['color.text']);
  assert.ok(!('glitter' in theme.color));
});

test('normalizeHex and sizeToNumber: the rules of the factory (core/design/tokens.mjs)', () => {
  assert.equal(normalizeHex(' #ABC '), '#aabbcc');
  assert.equal(normalizeHex('#aabbcc'), '#aabbcc');
  for (const bad of ['abc', '#abcd', '#gggggg', '', null, 5]) assert.equal(normalizeHex(bad), null, String(bad));
  assert.equal(sizeToNumber('8px'), 8);
  assert.equal(sizeToNumber('0.4rem'), 6.4);
  for (const bad of ['8', 'px', '1em', '-1px', '1000px', null, 8]) assert.equal(sizeToNumber(bad), null, String(bad));
});
