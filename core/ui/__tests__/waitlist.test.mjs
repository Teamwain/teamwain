// T27 (#461): the waitlist counts (public, per branch) and their check in the pulpit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { waitlistBranch, waitlistLine, waitlistStats, WAITLIST_REPO } from '../waitlist.mjs';

const body = (choice) => `### Which branch are you interested in?\n\n${choice}\n\n### What would you use it for? (optional)\n\n_No response_\n`;

test('the branch is read from the dropdown of the form; an unknown value is not counted', () => {
  assert.equal(waitlistBranch(body('Hosted / Team')), 'hosted-team');
  assert.equal(waitlistBranch(body('Existing app')), 'existing-app');
  assert.equal(waitlistBranch(body('Something else')), null);
  assert.equal(waitlistBranch(''), null);
});

test('stars and open waitlist issues are counted per branch; pull requests and unknown values are skipped', async () => {
  const calls = [];
  const api = async (method, path) => {
    calls.push(path);
    if (path === `/repos/${WAITLIST_REPO}`) return { stargazers_count: 42 };
    if (path.includes('page=1')) {
      return [
        { body: body('Hosted / Team') },
        { body: body('Hosted / Team') },
        { body: body('Existing app') },
        { body: body('Nonsense') },
        { body: body('Team'), pull_request: {} },
      ];
    }
    return [];
  };
  const s = await waitlistStats({ api });
  assert.deepEqual(s, { stars: 42, branches: { 'hosted-team': 2, 'existing-app': 1 }, total: 3 });
  assert.ok(calls.every((p) => p.startsWith(`/repos/${WAITLIST_REPO}`)));
});

test('a GitHub failure gives null, never a made-up count', async () => {
  assert.equal(await waitlistStats({ api: async () => { throw new Error('down'); } }), null);
});

test('the weekly line names both branches and the stars in every language; no stats = no line', () => {
  const stats = { stars: 7, branches: { 'hosted-team': 2, 'existing-app': 1 }, total: 3 };
  for (const lang of LANGUAGES) {
    const line = waitlistLine(stats, lang);
    assert.ok(line.includes('2') && line.includes('1') && line.includes('7'), `${lang}: ${line}`);
    assert.ok(!line.includes('{') && !line.startsWith('ui.'), line);
  }
  assert.equal(waitlistLine(null, 'en'), null);
  assert.match(waitlistLine({ ...stats, stars: null }, 'en'), /\?/);
});
