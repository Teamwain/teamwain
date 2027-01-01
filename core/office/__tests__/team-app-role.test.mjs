// CH19: the role that splits an idea into steps does not send a team app to an outside database when the project can give it shared data by itself. The conditions in its instructions are the ones the code really has. Every check is also run against broken instructions.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PLAN_LIMITS } from '#core/connections/plan.mjs';
import { OFFICE_WORKFLOWS } from '#core/init/workflows.mjs';
import { mayConvert } from '../convert.mjs';

const LANGS = ['cs', 'en', 'de'], role = (lang) => readFileSync(new URL(`../../../templates/${lang}/routines/zadavatel.md`, import.meta.url), 'utf8');
const part = (text) => { const found = text.split('\n').filter((l) => l.includes('(CH19):**')); assert.equal(found.length, 1); return found[0]; };
const OTHERWISE = { cs: '**Neplatí-li něco z toho nebo to nejde zjistit**, nástěnku nezmiňuj', en: '**When any of it does not hold or cannot be found out**, do not mention the desk', de: '**Trifft etwas davon nicht zu oder lässt es sich nicht feststellen**, erwähne die Startseite nicht' };
const ASKED = { cs: 'žádá-li si člověk cizí službu', en: 'when the person asks for an outside service', de: 'verlangt der Mensch selbst einen fremden Dienst' };
const NO_PROMISE = { cs: 'Kdy a kde se nástěnka zapíná, neslibuj.', en: 'Do not promise when and where the desk is switched on.', de: 'Versprich nicht, wann und wo die Startseite eingeschaltet wird.' };

function check(text, lang) {
  const p = part(text);
  for (const word of ['`audience: team`', `\`.github/workflows/${OFFICE_WORKFLOWS[0]}\``, '`office.actions`', '`project.private`', '`false`', 'Supabase', OTHERWISE[lang], ASKED[lang], NO_PROMISE[lang]]) assert.ok(p.includes(word), `${lang}: ${word}`);
  const profile = /`app\.profile`[^`]*`([a-z-]+)`/.exec(p)?.[1]; assert.equal(mayConvert({ app: { profile } }), true, 'the desk can get ready only this kind of app');
  assert.ok(p.indexOf(OTHERWISE[lang]) > p.indexOf('Supabase'), 'the way out comes last');
  const [who, not] = [/`who` [„"]([^“"]+)[“"]/, /`not` [„"]([^“"]+)[“"]|"([^"]+)" into `not`/].map((re) => re.exec(p)?.slice(1).find(Boolean) ?? /"([^"]+)" into `who`/.exec(p)?.[1]);
  assert.ok(who.length > 20 && who.length <= PLAN_LIMITS.area, `${lang}: ${who}`); assert.ok(not.length > 20 && not.length <= PLAN_LIMITS.item, `${lang}: ${not} (${not.length})`);
}

describe('an app for a team in the instructions of the role', () => {
  for (const lang of LANGS) test(`${lang}: when the desk is there, what the plan says, and what to do without it`, () => {
    const text = role(lang), p = part(text); check(text, lang);
    for (const [a, b] of [['`web-pwa`', '`web-auth`'], ['`office.actions`', '`office`'], ['`audience: team`', ''], [OTHERWISE[lang], ''], [ASKED[lang], ''], [NO_PROMISE[lang], '']]) { assert.ok(p.includes(a)); assert.throws(() => check(text.replace(p, p.replace(a, b)), lang), assert.AssertionError, a); }
    assert.throws(() => check(text.replace(p, ''), lang), assert.AssertionError);
  });
});
