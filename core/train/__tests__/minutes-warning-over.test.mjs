// T287 (#1652): the warning after 100 % — the open issue of the month follows the state once, a written `plan: free` reads what holds without a card, a paid account below 100 % is neither calmed nor scared. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runMinutesWatch } from '#core/train/minutes-watch-run.mjs';
import { warningIssue } from '#core/train/minutes-warning.mjs';
import { warningMark } from '#core/train/minutes-watch.mjs';

const NOW = new Date('2026-12-19T05:00:00Z');
const LANGS = ['cs', 'en', 'de'];
const BOT = { login: 'github-actions[bot]', type: 'Bot' };

/** A repository with issues that remembers what was written to it. */
function repo(issues = []) {
  const writes = [];
  const client = {
    call: async (method, path, body) => {
      if (method === 'GET') return { private: true };
      writes.push({ method, path, body });
      if (method === 'POST' && path === '/issues') issues.push({ number: issues.length + 1, state: 'open', user: BOT, ...body });
      if (method === 'PATCH') Object.assign(issues.find((i) => path === `/issues/${i.number}`), body);
      return {};
    },
    paginate: async () => structuredClone(issues),
  };
  const watch = (minutes, { cfg = {}, now = NOW, dryRun = false } = {}) => runMinutesWatch({ client, cfg, project: { project: { language: 'en' } }, now, dryRun, send: async () => {}, log: () => {}, estimate: async () => ({ minutes, incomplete: false }) });
  return { issues, writes, watch };
}
const early = (extra = {}) => ({ number: 1, state: 'open', user: BOT, ...warningIssue({ used: 1700, included: 2000, now: NOW, lang: 'en' }), ...extra });

test('the issue opened at 85 % gets the text for 100 % and more, once a month; no second issue is opened', async () => {
  const r = repo();
  await r.watch(1700);
  assert.match(r.issues[0].title, /is running out/);
  await r.watch(1900);
  assert.equal(r.writes.length, 1, 'below 100 % nothing is rewritten');
  const over = await r.watch(2100);
  assert.equal(over.warned, false, 'no new issue');
  assert.equal(r.issues.length, 1); assert.deepEqual(r.writes[1].path, '/issues/1');
  assert.match(r.issues[0].title, /probably used up/); assert.match(r.issues[0].body, /about 105 %/); assert.ok(r.issues[0].body.startsWith(warningMark(NOW)));
  assert.deepEqual(Object.keys(r.writes[1].body).toSorted(), ['body', 'title'], 'state and labels stay as they are');
  await r.watch(2600);
  assert.equal(r.writes.length, 2, 'once a month');
});

test('an issue opened above 100 % is not rewritten', async () => {
  const r = repo();
  await r.watch(2100); await r.watch(2600);
  assert.deepEqual(r.writes.map((w) => w.method), ['POST']);
});

test('a closed issue stays closed and untouched, somebody else\'s issue with the mark is not rewritten, a dry run writes nothing', async () => {
  const cases = { closed: { state: 'closed' }, person: { user: { login: 'someone', type: 'User' } }, quoted: { body: `My notes\n${warningMark(NOW)}` } };
  for (const [name, extra] of Object.entries(cases)) {
    const r = repo([early(extra)]);
    await r.watch(2100);
    assert.deepEqual(r.writes, [], name);
  }
  const dry = repo([early()]);
  await dry.watch(2100, { dryRun: true });
  assert.deepEqual(dry.writes, []);
});

const textOf = (o) => { const i = warningIssue({ now: NOW, ...o }); return `${i.title}\n${i.body}`; };

test('plan: free from 100 % up: the checks wait for the first day of the month, nothing is charged, the card is a choice with a limit', () => {
  const must = {
    cs: [/počkají do prvního dne příštího měsíce a nic se neúčtuje/, /\*\*Počkat\.\*\* Když na GitHubu nemáte uloženou kartu, nemusíte dělat nic/, /karta a strop najednou/, /\*\*Zapsat tarif/],
    en: [/wait until the first day of next month and you are not charged/, /\*\*Wait\.\*\* With no card saved on GitHub you do not have to do anything/, /a card and a limit together/, /\*\*Write down the plan/],
    de: [/bis zum ersten Tag des nächsten Monats und es wird nichts abgerechnet/, /\*\*Warten\.\*\* Wenn auf GitHub keine Karte gespeichert ist, müssen Sie nichts tun/, /Karte und Obergrenze zusammen/, /\*\*Den Tarif eintragen/],
  };
  const guess = /nejspíš o placený účet|most likely a paid account|Wahrscheinlich ist es deshalb ein bezahltes Konto/;
  for (const lang of LANGS) for (const used of [2000, 2500]) {
    const free = textOf({ used, included: 2000, account: 'free', lang });
    const at = must[lang].map((w) => free.search(w));
    assert.ok(at.every((n) => n >= 0), `${lang}: ${at}`); assert.deepEqual(at, at.toSorted((a, b) => a - b), `${lang}: order`);
    assert.doesNotMatch(free, guess, lang); assert.doesNotMatch(free, /\{[a-z]+\}|minutesWarning/i);
    assert.match(textOf({ used, included: 2000, account: 'assumed', lang }), guess, 'without a written plan the guess stays');
  }
});

test('a paid account at 80-99 %: not told that waiting is free of cost, nor that it is being charged already', () => {
  const calm = { cs: /[Nn]emusíte dělat nic|nic se neúčtuje|nestrhne/, en: /do not have to do anything|nothing is charged|not charged/, de: /müssen (Sie )?nichts tun|nichts ab(gebucht|gerechnet)/ };
  const already = { cs: /účtuje dál|účtovat dál/, en: /goes on charging|still be charged/, de: /rechnet weiter ab|weiter abgerechnet/ };
  const may = { cs: /může.{0,40}účtovat/, en: /may charge/, de: /kann.{0,40}abrechnen/ };
  for (const lang of LANGS) for (const used of [2400, 2970]) {
    const paid = textOf({ used, included: 3000, account: 'paid', lang });
    assert.doesNotMatch(paid, calm[lang], lang); assert.doesNotMatch(paid, already[lang], lang); assert.match(paid, may[lang], lang);
  }
});
