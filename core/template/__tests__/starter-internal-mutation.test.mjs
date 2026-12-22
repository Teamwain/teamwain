// T84b (#811): every safeguard of the internal app lock is switched off in a copy of the template and the named scenario must fail. The template itself is never touched.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STARTERS, createWorld } from './internal-helpers.mjs';
import { SCENARIOS } from './internal-scenarios.mjs';

const APP = 'web-internal/src/';
const PEOPLE = 'web-internal-people/src/';
const SQL = 'web-internal-people/migrations/0001_people.sql';
const JWT = ['web-internal/src/access-jwt.mjs', 'web-internal-people/src/access-jwt.mjs'];
/** [safeguard, file(s), original text, broken text, scenario that must fail] */
const MUTATIONS = [
  ['signature', JWT, 'if (!(await crypto.subtle.verify(', 'if (false && !(await crypto.subtle.verify(', 'app: changed content or a foreign key under our key name'],
  ['algorithm', JWT, "header.alg !== 'RS256' || ", '', 'app: no signature'],
  ['issuer', JWT, 'claims.iss !== `https://${team}` || ', '', 'app: another team'],
  ['app number', JWT, 'if (![claims.aud].flat().includes(aud)) return null;', '', 'app: another app or another kind of token'],
  ['kind of token', JWT, " || claims.type !== 'app'", '', 'app: another app or another kind of token'],
  ['expiry', JWT, 'claims.exp <= now', 'false', 'app: expired or not yet valid'],
  ['expiry to the second', JWT, 'claims.exp <= now', 'claims.exp < now', 'app: expired or not yet valid'],
  ['missing expiry', JWT, '!Number.isFinite(claims.exp) || ', '', 'app: expired or not yet valid'],
  ['issued in the future', JWT, ' || claims.iat > now + SKEW_SEC', '', 'app: expired or not yet valid'],
  ['not before', JWT, '!(claims.nbf <= now + SKEW_SEC)', 'false', 'app: expired or not yet valid'],
  ['age of the keys', JWT, 'return fresh() ? find() : undefined;', 'return find();', 'app: Cloudflare keys unreachable, rotated, or too old'],
  ['limit of key reloads', JWT, '>= FORCE_MIN_MS', '>= 0', 'app: Cloudflare keys unreachable, rotated, or too old'],
  ['form of the team name', JWT, ' || !TEAM_RE.test(team)', '', 'app: default settings without values'],
  ['form of the app number', JWT, "typeof v === 'string' && AUD_RE.test(v)", "typeof v === 'string'", 'app: default settings without values'],
  ['ASCII e-mail only', JWT, '[\\x21-\\x3f\\x41-\\x7e]', '[^@]', 'app: look-alike letters do not become somebody else'],
  ['lock before the app', `${APP}index.mjs`, 'if (!email) return lockedResponse(request, reason);', '', 'app: no signature'],
  ['question to the list', `${APP}index.mjs`, '(await onTheList(env, email)) ?', 'true ?', 'app: a removed person with a valid sign-in is out at once'],
  ['only a plain true', `${APP}index.mjs`, ' === true', '', 'app: the list is down, missing, or answers anything but true'],
  ['closed when the list fails', `${APP}index.mjs`, "catch { return { reason: 'list-unavailable' }; }", 'catch { return { email }; }', 'app: the list is down, missing, or answers anything but true'],
  ['time limit of the list', `${APP}index.mjs`, 'Promise.race([env.PEOPLE.mayEnter(env.ACCESS_AUD, email), late])', 'env.PEOPLE.mayEnter(env.ACCESS_AUD, email)', 'app: the list never answers'],
  ['size of a question', `${PEOPLE}gate.mjs`, 'if (size > MAX_BODY) return null;', '', 'gate: an oversized question is refused even when it is genuine'],
  ['first administrator from the settings', `${PEOPLE}admin.mjs`, 'if (email === cleanEmail(env.FIRST_ADMIN_EMAIL))', 'if (true)', 'admin: nobody else can become the first administrator'],
  ['nothing cached', `${APP}index.mjs`, "'Cache-Control', 'no-store'", "'X-Nothing', 'x'", 'app: a person on the list gets in, nothing is cached'],
  ['each app on its own', `${PEOPLE}people.mjs`, 'WHERE g.aud = ? AND g.email = ?\').bind(aud, email)', 'WHERE g.email = ?\').bind(email)', 'app: signed in but not on the list, or allowed elsewhere only'],
  ['access goes with the person', SQL, 'email TEXT NOT NULL REFERENCES people (email) ON DELETE CASCADE', 'email TEXT NOT NULL', 'app: a removed person with a valid sign-in is out at once'],
  ['fixed refusal of the gate', `${PEOPLE}gate.mjs`, "if (!claims) return answer({ error: 'denied' }, 403);", 'if (!claims) return answer({ token: await signJwt(env.DB, { success: false }) });', 'gate: a question Cloudflare did not sign learns nothing'],
  ['issuer of a question', `${PEOPLE}gate.mjs`, 'claims.iss !== undefined && claims.iss !== `https://${env.TEAM_DOMAIN}`', 'false', 'gate: a question Cloudflare did not sign learns nothing'],
  ['sign-in token at the gate', `${PEOPLE}gate.mjs`, " || claims.type === 'app'", '', 'gate: a sign-in token of an employee is not a question'],
  ['question needs a nonce', `${PEOPLE}gate.mjs`, "typeof claims.nonce !== 'string' || !claims.nonce || ", '', 'gate: a sign-in token of an employee is not a question'],
  ['nonce returned', `${PEOPLE}gate.mjs`, 'nonce: claims.nonce', "nonce: 'fixed'", 'gate: answers by the list, signed, with the nonce'],
  ['one app per question', `${PEOPLE}gate.mjs`, ' && more.length === 0', '', 'gate: answers by the list, signed, with the nonce'],
  ['gate asks the list', `${PEOPLE}gate.mjs`, 'await mayEnter(env.DB, aud, email);', 'true;', 'gate: answers by the list, signed, with the nonce'],
  ['the first stored key wins', `${PEOPLE}signing-key.mjs`, '    text = await read(db);\n', '    text = made;\n', 'gate: one lasting key, also when many first starts meet; the private part never leaves'],
  ['private part stays', `${PEOPLE}signing-key.mjs`, 'n: jwk.n, e: jwk.e }] }', '...jwk }] }', 'gate: one lasting key, also when many first starts meet; the private part never leaves'],
  ['administrators only', `${PEOPLE}admin.mjs`, '(await isAdmin(env.DB, email)) ? email : null', 'email', 'admin: only an administrator signed in to this very app'],
  ['administrator, not any person', `${PEOPLE}people.mjs`, "WHERE email = ? AND role = 'admin'\"", 'WHERE email = ?"', 'admin: only an administrator signed in to this very app'],
  ['first administrator once', `${PEOPLE}people.mjs`, 'const NO_ADMIN = "NOT EXISTS (SELECT 1 FROM people WHERE role = \'admin\')";', "const NO_ADMIN = '1';", 'admin: the first administrator comes from the settings, once'],
  ['last administrator: remove', SQL, 'BEFORE DELETE ON people\nWHEN', 'BEFORE DELETE ON people\nWHEN 0 AND', 'admin: the last administrator stays'],
  ['last administrator: demote', SQL, 'BEFORE UPDATE ON people\nWHEN', 'BEFORE UPDATE ON people\nWHEN 0 AND', 'admin: the last administrator stays'],
  ['form from another page', `${PEOPLE}admin.mjs`, "request.headers.get('Origin') !== url.origin", 'false', 'admin: a form from another page changes nothing'],
  ['the form before the rights', `${PEOPLE}admin.mjs`, "const input = request.method === 'POST' && !foreign ? await readWhole(request, FORM_MAX) : request;\n  const me = await adminOf(signed, env);", "const me = await adminOf(signed, env);\n  const input = request.method === 'POST' && !foreign ? await readWhole(request, FORM_MAX) : request;", 'admin: a removed administrator cannot finish a request already under way'],
  ['the author asked in the transaction', `${PEOPLE}people.mjs`, 'const ACTOR_IS_ADMIN = "EXISTS (SELECT 1 FROM people WHERE email = ? AND role = \'admin\')";', "const ACTOR_IS_ADMIN = '(? IS NOT NULL)';", 'admin: every change asks in its own transaction whether the author is an administrator now'],
  ['size of a form', `${PEOPLE}body.mjs`, 'if (size > max) return null;', '', 'admin: a form that is too big changes nothing'],
  ['the body before the list', `${APP}index.mjs`, 'input = await readWhole(request, MAX_BODY);', 'input = request;', 'app: a write of a person removed while it uploads does not arrive'],
  ['size of a write', `${APP}body.mjs`, 'if (size > max) return null;', '', 'app: a write arrives whole, a too big one not at all'],
  ['write from another site', `${APP}index.mjs`, "request.headers.get('Origin') !== new URL(request.url).origin", 'false', 'app: another site cannot write under the sign-in of a person'],
  ['invisible characters in a name', `${PEOPLE}admin.mjs`, ".replace(/\\p{Cf}/gu, '')", '', 'admin: two apps cannot have the same name'],
  ['two ways to write a letter', `${PEOPLE}admin.mjs`, ".normalize('NFC')", '', 'admin: two apps cannot have the same name'],
  ['memory of the public key', `${PEOPLE}gate.mjs`, '!published || ', 'true || ', 'gate: the public key is read from the database once'],
  ['names are only text', `${PEOPLE}page.mjs`, "replace(/[&<>\"']/g, (c) => `&#${c.charCodeAt(0)};`)", 'toString()', 'admin: wrong input is refused, names are only text'],
];

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function copyOfTemplate() {
  const dir = mkdtempSync(join(tmpdir(), 't84b-'));
  dirs.push(dir);
  for (const d of ['web-internal', 'web-internal-people']) cpSync(join(STARTERS, d), join(dir, d), { recursive: true });
  return dir;
}

test('baseline: an untouched copy passes every scenario a mutation relies on', async () => {
  const dir = copyOfTemplate();
  for (const name of new Set(MUTATIONS.map((m) => m[4]))) await SCENARIOS[name](await (await createWorld(dir)).seed());
});

for (const [safeguard, files, from, to, scenario] of MUTATIONS) {
  test(`switched off: ${safeguard} -> "${scenario}" fails`, async () => {
    const dir = copyOfTemplate();
    for (const file of [files].flat()) {
      const source = readFileSync(join(dir, file), 'utf8');
      assert.equal(source.split(from).length, 2, `${file}: the text to break is there exactly once`);
      writeFileSync(join(dir, file), source.replace(from, () => to));
    }
    const world = await (await createWorld(dir)).seed();
    await assert.rejects(async () => SCENARIOS[scenario](world), (e) => e.code === 'ERR_ASSERTION', 'the scenario must notice');
  });
}
