// T84b (#811): every safeguard of the internal app lock is switched off in a copy of the template and the named scenario must fail. The template itself is never touched.
import { switchedOff } from './internal-mutate.mjs';
import { SCENARIOS as LOCK_SCENARIOS } from './internal-scenarios.mjs';
import { OFFICE_SCENARIOS } from './office-base.mjs';

const SCENARIOS = { ...LOCK_SCENARIOS, ...OFFICE_SCENARIOS };

const APP = 'web-internal/src/';
const PEOPLE = 'web-internal-people/src/';
const SQL = 'web-internal-people/migrations/0005_creator.sql'; // makes `people`, `grants` and the triggers of 0001 again
const JWT = ['web-internal/src/access-jwt.mjs', 'web-internal-people/src/access-jwt.mjs'];
const PEOPLE_JWT = JWT[1];
const DESK = 'desk: only people on the list, only with a sign-in for the desk, never while the apps are closed';
const SIGNATURE = 'cleaning: the e-mail of a removed administrator goes after the period of the history, what they set up stays';
const FOREIGN_APP = 'desk: nothing about a foreign app, nothing from another page, not without an end';
const CHANGES = 'office: changes only by an administrator, from this very page, and read whole first';
/** [safeguard, file(s), original text, broken text, scenario that must fail] */
const MUTATIONS = [
  ['signature', JWT, 'if (!(await crypto.subtle.verify(', 'if (false && !(await crypto.subtle.verify(', 'app: changed content or a foreign key under our key name'],
  ['algorithm', JWT, "header.alg !== 'RS256' || ", '', 'app: no signature'],
  ['issuer', JWT, "claims.iss !== `https://${team}` || claims.type !== 'app') return", "claims.type !== 'app') return", 'app: another team'],
  ['app number', JWT, 'signIn && signIn.aud === aud', 'signIn', 'app: another app or another kind of token'],
  ['kind of token', JWT, " || claims.type !== 'app') return", ') return', 'app: another app or another kind of token'],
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
  ['question to the list', `${APP}index.mjs`, '(await onTheList(env, request)) ?', 'true ?', 'app: a removed person with a valid sign-in is out at once'],
  ['only a plain true', `${APP}index.mjs`, ' === true', '', 'app: the list is down, missing, or answers anything but true'],
  ['closed when the list fails', `${APP}index.mjs`, "catch { return { reason: 'list-unavailable' }; }", 'catch { return { email }; }', 'app: the list is down, missing, or answers anything but true'],
  ['time limit of the list', `${APP}index.mjs`, 'Promise.race([ask(), late])', 'ask()', 'app: the list never answers'],
  ['the list trusts only a signed token', `${PEOPLE}gate.mjs`, 'const signIn = await readSignIn(token, this.env.TEAM_DOMAIN);\n    if (signIn === null) return false;', 'const signIn = arguments.length > 1 ? { aud: arguments[0], email: arguments[1] } : await readSignIn(token, this.env.TEAM_DOMAIN);\n    if (signIn === null) return false;', 'list: an app cannot ask about another app'],
  ['the app number only from the token', `${PEOPLE}gate.mjs`, 'await mayEnter(this.env.DB, signIn.aud, signIn.email)', 'await mayEnter(this.env.DB, arguments[1] ?? signIn.aud, signIn.email)', 'list: an app learns about its own visitor, whatever it adds'],
  ['signature at the list', PEOPLE_JWT, 'if (!(await crypto.subtle.verify(', 'if (false && !(await crypto.subtle.verify(', 'list: an app cannot ask about another app'],
  ['issuer at the list', PEOPLE_JWT, "claims.iss !== `https://${team}` || claims.type !== 'app') return", "claims.type !== 'app') return", 'list: an app cannot ask about another app'],
  ['kind of token at the list', PEOPLE_JWT, " || claims.type !== 'app') return", ') return', 'list: an app cannot ask about another app'],
  ['expiry at the list', PEOPLE_JWT, 'claims.exp <= now', 'false', 'list: an app cannot ask about another app'],
  ['one app per token', PEOPLE_JWT, ' && more.length === 0 && email', ' && email', 'list: an app cannot ask about another app'],
  ['the app is asked with the token', `${APP}index.mjs`, 'mayEnter(signInToken(request))', 'mayEnter(env.ACCESS_AUD, email)', 'app: a person on the list gets in, nothing is cached'],
  ['windows kept from other apps', `${APP}locked.mjs`, "'Cross-Origin-Opener-Policy': 'same-origin'", "'Cross-Origin-Opener-Policy': 'unsafe-none'", 'app: every answer tells the browser to keep it from the pages of other apps'],
  ['files kept from other apps', `${APP}locked.mjs`, "'Cross-Origin-Resource-Policy': 'same-origin'", "'Cross-Origin-Resource-Policy': 'same-site'", 'app: every answer tells the browser to keep it from the pages of other apps'],
  ['the headers of the lock win over the app', `${APP}locked.mjs`, 'out.headers.set(name, value)', 'out.headers.has(name) || out.headers.set(name, value)', 'app: every answer tells the browser to keep it from the pages of other apps'],
  ['headers on every answer of the app', `${APP}index.mjs`, 'return sealed(await answer(request, env));', 'const res = await answer(request, env); return res.ok ? sealed(res) : res;', 'app: every answer tells the browser to keep it from the pages of other apps'],
  ['headers when the app fails', `${APP}index.mjs`, 'return sealed(new Response(null, { status: 500 }));', 'return new Response(null, { status: 500 });', 'app: every answer tells the browser to keep it from the pages of other apps'],
  ['headers on every answer of the management', `${PEOPLE}admin.mjs`, 'return sealed(await handle(request, env));', 'return await handle(request, env);', 'admin: every answer tells the browser to keep it from the pages of other apps'],
  ['headers when the management fails', `${PEOPLE}admin.mjs`, "return sealed(lockedResponse(request, 'list-unavailable'));", "return lockedResponse(request, 'list-unavailable');", 'admin: every answer tells the browser to keep it from the pages of other apps'],
  ['size of a question', `${PEOPLE}gate.mjs`, 'if (size > MAX_BODY) return null;', '', 'gate: an oversized question is refused even when it is genuine'],
  ['first administrator from the settings', `${PEOPLE}admin.mjs`, 'if (email === cleanEmail(env.FIRST_ADMIN_EMAIL))', 'if (true)', 'admin: nobody else can become the first administrator'],
  ['nothing cached', `${APP}locked.mjs`, "  'Cache-Control': 'no-store',", '', 'app: a person on the list gets in, nothing is cached'],
  ['each app on its own', `${PEOPLE}people.mjs`, 'WHERE g.aud = ? AND g.email = ?\';', 'WHERE ? IS NOT NULL AND g.email = ?\';', 'app: signed in but not on the list, or allowed elsewhere only'],
  ['access goes with the person', SQL, 'email TEXT NOT NULL REFERENCES people_new (email) ON DELETE CASCADE', 'email TEXT NOT NULL', 'app: a removed person with a valid sign-in is out at once'],
  ['fixed refusal of the gate', `${PEOPLE}gate.mjs`, "if (!claims) return answer({ error: 'denied' }, 403);", 'if (!claims) return answer({ token: await signJwt(env.DB, { success: false }) });', 'gate: a question Cloudflare did not sign learns nothing'],
  ['issuer of a question', `${PEOPLE}gate.mjs`, 'claims.iss !== undefined && claims.iss !== `https://${env.TEAM_DOMAIN}`', 'false', 'gate: a question Cloudflare did not sign learns nothing'],
  ['sign-in token at the gate', `${PEOPLE}gate.mjs`, " || claims.type === 'app'", '', 'gate: a sign-in token of an employee is not a question'],
  ['question needs a nonce', `${PEOPLE}gate.mjs`, "typeof claims.nonce !== 'string' || !claims.nonce || ", '', 'gate: a sign-in token of an employee is not a question'],
  ['no answer from the future', `${PEOPLE}gate.mjs`, 'iat: now - STAMPED_BACK_SEC', 'iat: now', 'gate: answers by the list, signed, with the nonce'],
  ['nonce returned', `${PEOPLE}gate.mjs`, 'nonce: claims.nonce', "nonce: 'fixed'", 'gate: answers by the list, signed, with the nonce'],
  ['one app per question', `${PEOPLE}gate.mjs`, ' && more.length === 0', '', 'gate: answers by the list, signed, with the nonce'],
  ['gate asks the list', `${PEOPLE}gate.mjs`, 'await mayEnter(env.DB, aud, email);', 'true;', 'gate: answers by the list, signed, with the nonce'],
  ['the first stored key wins', `${PEOPLE}signing-key.mjs`, '    text = await read(db);\n', '    text = JSON.stringify(await newKey());\n', 'gate: one lasting key, also when many first starts meet; the private part never leaves'],
  ['private part stays', `${PEOPLE}signing-key.mjs`, 'n: jwk.n, e: jwk.e });', '...jwk });', 'gate: one lasting key, also when many first starts meet; the private part never leaves'],
  ['administrators only', `${PEOPLE}admin.mjs`, '(await isAdmin(env.DB, email)) ? email : null', 'email', 'admin: only an administrator signed in to this very app'],
  ['administrator, not any person', `${PEOPLE}people.mjs`, "WHERE email = ? AND role = 'admin'\"", 'WHERE email = ?"', 'admin: only an administrator signed in to this very app'],
  ['first administrator once', `${PEOPLE}people.mjs`, 'const NO_ADMIN = "NOT EXISTS (SELECT 1 FROM people WHERE role = \'admin\')";', "const NO_ADMIN = '1';", 'admin: the first administrator comes from the settings, once'],
  ['last administrator: remove', SQL, 'BEFORE DELETE ON people\nWHEN', 'BEFORE DELETE ON people\nWHEN 0 AND', 'admin: the last administrator stays'],
  ['last administrator: demote', SQL, 'BEFORE UPDATE ON people\nWHEN', 'BEFORE UPDATE ON people\nWHEN 0 AND', 'admin: the last administrator stays'],
  ['form from another page', `${PEOPLE}admin.mjs`, "request.headers.get('Origin') !== url.origin", 'false', 'admin: a form from another page changes nothing'],
  ['the form before the rights', `${PEOPLE}admin.mjs`, "const input = request.method === 'POST' && !foreign ? await readWhole(request, list ? FORM_MAX : formMax()) : request;\n  const me = await adminOf(signed, env);", "const me = await adminOf(signed, env);\n  const input = request.method === 'POST' && !foreign ? await readWhole(request, list ? FORM_MAX : formMax()) : request;", 'admin: a removed administrator cannot finish a request already under way'],
  ['the author asked in the transaction', `${PEOPLE}people.mjs`, 'const ACTOR_IS_ADMIN = "EXISTS (SELECT 1 FROM people WHERE email = ? AND role = \'admin\')";', "const ACTOR_IS_ADMIN = '(? IS NOT NULL)';", 'admin: every change asks in its own transaction whether the author is an administrator now'],
  ['size of a form', `${PEOPLE}body.mjs`, 'if (size > max) return null;', '', 'admin: a form that is too big changes nothing'],
  ['the body before the list', `${APP}index.mjs`, 'input = await readWhole(request, byAi ? ASK_BODY_MAX : MAX_BODY);', 'input = request;', 'app: a write of a person removed while it uploads does not arrive'],
  ['size of a write', `${APP}body.mjs`, 'if (size > max) return null;', '', 'app: a write arrives whole, a too big one not at all'],
  ['write from another site', `${APP}index.mjs`, "request.headers.get('Origin') !== new URL(request.url).origin", 'false', 'app: another site cannot write under the sign-in of a person'],
  ['invisible characters in a name', `${PEOPLE}admin.mjs`, ".replace(/\\p{Cf}/gu, '')", '', 'admin: two apps cannot have the same name'],
  ['two ways to write a letter', `${PEOPLE}admin.mjs`, ".normalize('NFC')", '', 'admin: two apps cannot have the same name'],
  ['memory of the public key', `${PEOPLE}gate.mjs`, '!published || ', 'true || ', 'gate: the public key is read from the database once'],
  ['names are only text', `${PEOPLE}page.mjs`, "replace(/[&<>\"']/g, (c) => `&#${c.charCodeAt(0)};`)", 'toString()', 'admin: wrong input is refused, names are only text'],
  // The office (T103a, #1203).
  ['a stopped app is closed', `${PEOPLE}people.mjs`, 'return await ask(`${ENTRY} AND ${RUNS} AND', 'return await ask(`${ENTRY} AND', 'office: a stopped app lets nobody in, the other one works, nothing is lost'],
  ['the desk only for people on the list', `${PEOPLE}people.mjs`, "FROM people p JOIN settings s ON s.key = 'desk_aud' AND json_extract(s.value, '$') = ? WHERE p.email = ?", "FROM settings s WHERE s.key = 'desk_aud' AND json_extract(s.value, '$') = ? AND ? <> ''", DESK],
  ['the desk asks the list', `${PEOPLE}office/desk.mjs`, 'if (await env.PEOPLE.mayEnter(signInToken(request)) !== true)', 'if (false)', DESK],
  ['only their own apps', `${PEOPLE}office/data.mjs`, "WHERE g.email = ? AND COALESCE(c.state, 'running') = 'running'", 'WHERE g.email = ?', 'desk: a colleague sees only their running apps, an administrator also the way to the administration'],
  ['a report only about their own app', `${PEOPLE}office/data.mjs`, 'EXISTS (SELECT 1 FROM grants WHERE aud = ? AND email = ?)', '(? <> ? OR 1)', FOREIGN_APP],
  ['a message that did not go stays written', `${PEOPLE}office/desk.mjs`, 'refill(await write(ctx, kind), kind, [...data])', 'await write(ctx, kind)', FOREIGN_APP],
  ['a report from another page', `${PEOPLE}office/desk.mjs`, "if (request.headers.get('Origin') !== url.origin)", 'if (false)', FOREIGN_APP],
  ['reports have a daily limit', `${PEOPLE}office/data.mjs`, '< ${PER_DAY}`', '< 1000`', FOREIGN_APP],
  ['a change from another page', `${PEOPLE}admin.mjs`, "if (foreign && request.method === 'POST')", 'if (false)', CHANGES],
  ['the right asked inside the change', `${PEOPLE}office/data.mjs`, "const may = actor === null ? ['1', []] : [ACTOR_IS_ADMIN, [actor]];", "const may = ['1', []];", CHANGES],
  ['texts are escaped', `${PEOPLE}office/ui.mjs`, "replace(/[&<>\"']/g, (c) => ENTITIES[c])", 'slice(0)', 'desk: one sentence goes to the administrator, who decides'],
  ['an address of an app is checked', `${PEOPLE}office/pages.mjs`, '(card.url && !safeUrl(card.url)) || ', '', 'office: importance and the card of an app'],
];

const LOCK = 'closed: nobody gets into any app, signed in or not, and it is asked every time';
const GATE = 'closed: the gate answers no';
const ADMIN = 'closed: an administrator still gets to the page and opens the apps again';
const ONLY = 'closed: only an administrator closes or opens, a made-up form does not';
const UNREADABLE = 'closed: a state that cannot be read keeps people out, the administrator gets in and sees it';
const OLDER = 'closed: a database without the migration works as before';
const HISTORY = 'closed: the history and the page say who and when, twice the same is once';
/** T92j (#866): "Close all apps for people". */
MUTATIONS.push(
  ['closed is asked by the lock', `${PEOPLE}gate.mjs`, 'await mayEnter(this.env.DB, signIn.aud, signIn.email)', "(await this.env.DB.prepare('SELECT 1 FROM grants WHERE aud = ? AND email = ?').bind(signIn.aud, signIn.email).first()) !== null", LOCK],
  ['closed is asked by the gate', `${PEOPLE}gate.mjs`, 'await mayEnter(env.DB, aud, email);', "(await env.DB.prepare('SELECT 1 FROM grants WHERE aud = ? AND email = ?').bind(aud, email).first()) !== null;", GATE],
  ['closed in the question: lock', `${PEOPLE}people.mjs`, 'ask(`${ENTRY} AND ${RUNS} AND ${APPS_ARE_OPEN}`)', 'ask(`${ENTRY} AND ${RUNS}`)', LOCK],
  ['closed in the question: gate', `${PEOPLE}people.mjs`, 'ask(`${ENTRY} AND ${RUNS} AND ${APPS_ARE_OPEN}`)', 'ask(`${ENTRY} AND ${RUNS}`)', GATE],
  ['no memory of the answer', `${PEOPLE}people.mjs`, 'export async function mayEnter(db, aud, email) {', 'const known = new Map();\nexport const mayEnter = async (db, ...who) => { const k = who.join(); if (!known.has(k)) known.set(k, await fresh(db, ...who)); return known.get(k); };\nasync function fresh(db, aud, email) {', LOCK],
  ['the management stays open', `${PEOPLE}admin.mjs`, '(await isAdmin(env.DB, email)) ? email : null', "(await isAdmin(env.DB, email)) && !(await env.DB.prepare('SELECT 1 FROM stop WHERE closed = 1').first()) ? email : null", ADMIN],
  ['the management opens with an unreadable state', `${PEOPLE}people.mjs`, "  } catch {\n    try { return { state:", "  } catch (e) { throw e;\n    try { return { state:", UNREADABLE],
  ['only an administrator closes', `${PEOPLE}admin.mjs`, '(await isAdmin(env.DB, email)) ? email : null', 'email', ONLY],
  ['the author is asked in the change itself', `${PEOPLE}people.mjs`, 'SELECT 1, ?, ?, ? WHERE ${ACTOR_IS_ADMIN}', 'SELECT 1, ?, ?, ? WHERE ? IS NOT NULL', ONLY],
  ['a form from another page', `${PEOPLE}admin.mjs`, "request.headers.get('Origin') !== url.origin", 'false', ONLY],
  ['a table that disappeared', `${PEOPLE}people.mjs`, "return !has('d1_migrations') || (await", 'return true || (await', UNREADABLE],
  ['any error is not an older database', `${PEOPLE}people.mjs`, "if (has(table)) return false;", '', UNREADABLE],
  ['an empty table is closed', `${PEOPLE}people.mjs`, 'EXISTS (SELECT 1 FROM stop WHERE closed = 0)', 'NOT EXISTS (SELECT 1 FROM stop WHERE closed = 1)', UNREADABLE],
  ['an older database stays open', `${PEOPLE}people.mjs`, 'if (await olderThanStop(db)) return ask(ENTRY);', '', OLDER],
  ['the first author stays', `${PEOPLE}people.mjs`, ' WHERE stop.closed <> excluded.closed', '', HISTORY],
  ['no line for no change', `${PEOPLE}people.mjs`, 'NOT EXISTS (SELECT 1 FROM stop WHERE closed = ?) AND', '? IS NOT NULL AND', HISTORY],
);

const PROVEN = 'proof: closed is said only after the gate has answered since then';
const OLD_GATE = 'proof: with an older gate the page never says closed';
const AGES = 'proof: it grows old, so a return to an older gate is noticed';
const HARMLESS = 'proof: a write that fails or hangs changes and delays nothing';
const STOPPED = 'office: who may enter reads that the app is stopped, a stranger does not; an older gate says the usual';
const TOLD = 'closed: a person of the company reads that the apps are closed, a stranger does not';
const REPAIR = 'readme: the repair of another shape of the table works as written';
const ADVICE = 'readme: every language says what to do after a closing that is not certain';
const readme = (lang) => `web-internal-people/README.${lang}.md`;
/** T92m (#1012): the page never says "closed" when the gate does not know it. */
MUTATIONS.push(
  ['closed only with a proof', `${PEOPLE}page.mjs`, 'if (!proof) {', 'if (false) {', OLD_GATE],
  ['an unreadable state only with a proof', `${PEOPLE}page.mjs`, 'if (!proof) {', "if (!proof && state === 'closed') {", OLD_GATE],
  ['the version of the gate', `${PEOPLE}proof.mjs`, 'version >= GATE_VERSION && ', '', OLD_GATE],
  ['the proof is younger than the closing', `${PEOPLE}proof.mjs`, ' && (!since || Date.parse(at) >= Date.parse(since))', '', PROVEN],
  ['the gate leaves a proof', `${PEOPLE}gate.mjs`, 'leaveProof(ctx, env.DB, success);', '', PROVEN],
  ['the list leaves a proof', `${PEOPLE}gate.mjs`, 'leaveProof(this.ctx, this.env.DB, success);', '', PROVEN],
  ['the first no is written at once', `${PEOPLE}proof.mjs`, 'written.get(answer)', '[...written.values()].at(-1)', PROVEN],
  ['the proof grows old', `${PEOPLE}proof.mjs`, 'age <= FRESH_MS', 'true', AGES],
  ['a proof from the future', `${PEOPLE}proof.mjs`, 'age >= -SKEW_MS', 'true', AGES],
  ['not a write for every answer', `${PEOPLE}proof.mjs`, '< WRITE_EVERY_MS', '< 0', AGES],
  ['a failed write is caught', `${PEOPLE}proof.mjs`, "catch { console.log(JSON.stringify({ event: 'proof-not-written' })); }", 'finally { /* not caught */ }', HARMLESS],
  ['the gate does not wait for the write', `${PEOPLE}gate.mjs`, 'leaveProof(ctx, env.DB, success);', 'let work; leaveProof({ waitUntil: (p) => { work = p; } }, env.DB, success); await work;', HARMLESS],
  ['the list does not wait for the write', `${PEOPLE}gate.mjs`, 'leaveProof(this.ctx, this.env.DB, success);', 'let work; leaveProof({ waitUntil: (p) => { work = p; } }, this.env.DB, success); await work;', HARMLESS],
  ['the runtime refuses the work', `${PEOPLE}proof.mjs`, 'try { ctx.waitUntil(write(db, now)); } catch { /* the page then says "cannot be confirmed" */ }', 'ctx.waitUntil(write(db, now));', HARMLESS],
  ['the text for closed apps', `${APP}index.mjs`, 'closed ? APPS_CLOSED : ', '', TOLD],
  ['a stranger learns nothing', `${PEOPLE}people.mjs`, 'return await ask(ENTRY) ||', "return (await db.prepare(`SELECT 1 AS yes WHERE NOT ${APPS_ARE_OPEN}`).first())?.yes === 1 ||", TOLD],
  ['the question about closed apps needs a sign-in', `${PEOPLE}gate.mjs`, 'return signIn !== null && closedFor(this.env.DB, signIn.aud, signIn.email);', 'return closedFor(this.env.DB, signIn?.aud ?? arguments[1], signIn?.email ?? arguments[2]);', TOLD],
  ['an older gate does not know the question', `${APP}index.mjs`, '.catch(() => false);', ';', TOLD],
  ['the text for a stopped app', `${APP}index.mjs`, 'stopped ? APP_STOPPED : ', '', STOPPED], ['only a plain true about a stopped app, in time', `${APP}index.mjs`, 'const yes = (question) => saysYes(() => env.PEOPLE[question](signInToken(request))).catch(() => false);', 'const yes = async (question) => { try { return Boolean(await env.PEOPLE[question](signInToken(request))); } catch { return false; } };', STOPPED],
  ['a stranger does not learn that an app is stopped', `${PEOPLE}people.mjs`, "`${ENTRY} AND EXISTS (SELECT 1 FROM cards c WHERE c.aud = a.aud AND c.state = 'stopped')`", "`SELECT 1 AS yes FROM cards c WHERE c.aud = ? AND ? <> '' AND c.state = 'stopped'`", STOPPED],
  ['only a stopped app, not one that waits', `${PEOPLE}people.mjs`, "c.state = 'stopped')", "c.state <> 'running')", STOPPED],
  ['the question about a stopped app needs a sign-in', `${PEOPLE}gate.mjs`, 'return signIn !== null && stoppedFor(this.env.DB, signIn.aud, signIn.email);', 'return stoppedFor(this.env.DB, signIn?.aud ?? arguments[1], signIn?.email ?? arguments[2]);', STOPPED],
  ...['cs', 'en', 'de'].flatMap((lang) => [
    [`readme ${lang}: another shape is deleted first`, readme(lang), ' --command "DROP TABLE stop"', '', REPAIR],
    [`readme ${lang}: closed again after the repair`, readme(lang), { cs: 'hned je znovu zavřete', en: 'close them again at once', de: 'schließen Sie sie sofort wieder' }[lang], '', ADVICE],
    [`readme ${lang}: a database back in time`, readme(lang), '(Time Travel)', '', ADVICE],
    [`readme ${lang}: a stolen notebook`, readme(lang), '**Action → Revoke**', '', ADVICE],
    [`readme ${lang}: the access in Cloudflare`, readme(lang), '**Revoke existing tokens**', '', ADVICE],
  ]),
);

const TAKEN_BACK = 'removed: out at once, only e-mail, role and apps are saved, and it can be taken back';
const AS_USER = 'removed: an administrator comes back as a user';
const ONLY_ADMIN = 'removed: only an administrator brings somebody back';
const TOO_LATE = 'removed: after 30 days it cannot be taken back, also before the cleaning';
const ALWAYS = 'removed: removing works when nothing can be saved';
const STALE = 'removed: an older removal gives nothing back';
const WITHOUT = 'removed: adding and removing on a database without 0004';
const CLEANED = 'cleaning: deletes what is too old, nothing younger, and says so in one line';
const LEAP = 'cleaning: 29 February keeps the whole 12 months, a failure is not hidden';
const PERIODS = 'cleaning: runs once a day, the README and the page name the real periods';
/** T92k (#867): a removed person can be brought back for 30 days, old records are deleted. */
MUTATIONS.push(
  ['an administrator does not come back as one', `${PEOPLE}people.mjs`, "CASE role WHEN 'admin' THEN 'user' ELSE role END", 'role', AS_USER],
  ['the removed person is out', `${PEOPLE}people.mjs`, 'await db.batch([...logged, ...save, gone]);', 'await db.batch([...logged, ...save]);', TAKEN_BACK],
  ['the second removal keeps the saved row', `${PEOPLE}people.mjs`, 'DELETE FROM removed WHERE email = ? AND ${there}', 'DELETE FROM removed WHERE email = ? AND (1 OR ${there})', TAKEN_BACK],
  ['only the administrator brings back', `${PEOPLE}people.mjs`, "${lastRemoval('r.email')}) AND ${ACTOR_IS_ADMIN}`", "${lastRemoval('r.email')}) AND ? IS NOT NULL`", ONLY_ADMIN],
  ['30 days for bringing back', `${PEOPLE}people.mjs`, 'WHERE r.email = ? AND r.at > ?', 'WHERE r.email = ? AND ? IS NOT NULL', TOO_LATE],
  ['removing without saving', `${PEOPLE}people.mjs`, '    await db.batch([...logged, gone]);\n', '    throw e;\n', ALWAYS],
  ['adding forgets the older removal', `${PEOPLE}people.mjs`, '  ]);\n  await forget(db, actor, email);', '  ]);', STALE],
  ['removing without saving forgets the older removal', `${PEOPLE}people.mjs`, '    await forget(db, actor, email); //', '    //', STALE],
  ['only an administrator forgets', `${PEOPLE}people.mjs`, 'WHERE email = ?) AND ${ACTOR_IS_ADMIN}`, email, email, actor).run()', 'WHERE email = ? OR 1) AND ? IS NOT NULL`, email, email, actor).run()', STALE],
  ['an older removal cannot be used', `${PEOPLE}people.mjs`, " AND r.at = ${lastRemoval('r.email')})", ')', STALE],
  ['an older removal is not offered', `${PEOPLE}people.mjs`, " AND at = ${lastRemoval('r.email')}", '', STALE],
  ['forgetting may fail', `${PEOPLE}people.mjs`, 'catch { /* see above */ }', 'catch (e) { throw e; }', WITHOUT],
  ['younger removed people stay', `${PEOPLE}retention.mjs`, "'DELETE FROM removed WHERE at <= ?'", "'DELETE FROM removed WHERE ? IS NOT NULL'", CLEANED],
  ['younger history stays', `${PEOPLE}retention.mjs`, "'DELETE FROM history WHERE at <= ?'", "'DELETE FROM history WHERE ? IS NOT NULL'", CLEANED],
  ['a shorter period', `${PEOPLE}retention.mjs`, 'REMOVED_DAYS * 86_400_000', '(REMOVED_DAYS - 1) * 86_400_000', CLEANED],
  ['old history goes', `${PEOPLE}retention.mjs`, "'DELETE FROM history WHERE at <= ?').bind(history)", "'DELETE FROM history WHERE at <= ?').bind('')", CLEANED],
  ['the proof of the gate stays', `${PEOPLE}retention.mjs`, "    db.prepare('DELETE FROM removed", "    db.prepare('DELETE FROM gate_proof'),\n    db.prepare('DELETE FROM removed", CLEANED],
  ['no line about nothing', `${PEOPLE}retention.mjs`, " AND action <> 'tidy'", '', CLEANED],
  ['the e-mail of a removed administrator goes', `${PEOPLE}retention.mjs`, '.bind(REMOVED_ADMIN, history)', ".bind(REMOVED_ADMIN, '')", SIGNATURE], ['not before the period', `${PEOPLE}retention.mjs`, '.bind(REMOVED_ADMIN, history)', '.bind(REMOVED_ADMIN, removed)', SIGNATURE],
  ['who is in the list stays', `${PEOPLE}retention.mjs`, "actor LIKE '%@%' AND actor NOT IN (SELECT email FROM people)", "actor LIKE '%@%'", SIGNATURE], ['who can be returned too', `${PEOPLE}retention.mjs`, 'actor NOT IN (SELECT email FROM people) AND actor NOT IN (SELECT email FROM removed)', 'actor NOT IN (SELECT email FROM people)', SIGNATURE],
  ['29 February', `${PEOPLE}retention.mjs`, 'if (at.getUTCDate() !== day) at.setUTCDate(0);', '', LEAP],
  ['the daily run', 'web-internal-people/wrangler.admin.toml', 'crons = [', '# crons = [', PERIODS],
  ['how long the confirmation holds', `${PEOPLE}page.mjs`, " ${t['proven-for']}", '', PERIODS],
  ...Object.entries({ cs: 'postupně po procentech', en: 'gradually by percentage', de: 'schrittweise nach Prozent' }).map(([lang, words]) => [`readme ${lang}: no gradual deployment`, readme(lang), words, '', PERIODS]),
);

const MIGRATED = 'creator: an older database keeps people, roles, access, history and the last administrator';
const SAME_AS_USER = 'creator: in the apps a user, in the management nobody';
const GITHUB = 'creator: the page says that GitHub is needed too, a link only from the settings';
const INVITED = 'invitation: after adding, with the exact e-mail, nothing is sent and nothing secret is in it';
const NO_APP = 'invitation: next to a person who may not enter any app it says that no code would come';
const COPIED = 'invitation: the only script is the one that copies';
const FOREIGN = 'foreign: another domain than the administrators is announced before saving, never forbidden';
const LEFTOVER = 'removed: a creator or an administrator must go from other places too';
/** T92l (#868): the role "creator" and the invitation. */
MUTATIONS.push(
  ['migration: last administrator, remove', SQL, 'CREATE TRIGGER last_admin_delete BEFORE DELETE ON people', 'CREATE TRIGGER last_admin_delete BEFORE DELETE ON apps', MIGRATED],
  ['migration: last administrator, demote', SQL, 'BEFORE UPDATE ON people\nWHEN', 'BEFORE UPDATE ON people\nWHEN 0 AND', MIGRATED],
  ['migration: the access is moved before the list is dropped', SQL, 'INSERT INTO grants_new (aud, email) SELECT aud, email FROM grants;\nDROP TABLE grants;\nDROP TABLE people;', 'DROP TABLE people;\nINSERT INTO grants_new (aud, email) SELECT aud, email FROM grants;\nDROP TABLE grants;', MIGRATED],
  ['migration: roles are kept', SQL, 'SELECT email, role, added_at FROM people;', "SELECT email, CASE role WHEN 'admin' THEN role ELSE 'creator' END, added_at FROM people;", MIGRATED],
  ['an older database says what to do', `${PEOPLE}admin.mjs`, '|CHECK constraint', '', MIGRATED],
  ['a creator does not manage people', `${PEOPLE}people.mjs`, "WHERE email = ? AND role = 'admin'\"", "WHERE email = ? AND role <> 'user'\"", SAME_AS_USER],
  ['the text about GitHub', `${PEOPLE}page.mjs`, "role === 'creator' ?", 'false ?', GITHUB],
  ['only https from the settings', `${PEOPLE}admin.mjs`, "url?.protocol === 'https:' ? url.href : null", 'url?.href ?? null', GITHUB],
  ['the invitation after adding', `${PEOPLE}admin.mjs`, "const WITH_NEXT_STEP = ['add', ", 'const WITH_NEXT_STEP = [', INVITED],
  ['the invitation of my own person', `${PEOPLE}page.mjs`, 'h.actor === me && h.person', 'h.person', INVITED],
  ['characters of the e-mail in the link', `${PEOPLE}page.mjs`, "encodeURIComponent(email).replace('%40', '@')", 'email', INVITED],
  ['no code yet, next to the person', `${PEOPLE}page.mjs`, '${invitation(t, email, appsUrl, lonely)}', '${invitation(t, email, appsUrl)}', NO_APP],
  ['no code yet, only without an app', `${PEOPLE}page.mjs`, 'const lonely = !apps.some(', 'const lonely = !apps.every(', NO_APP],
  ['the hash of the script', `${PEOPLE}page.mjs`, "target.closest('[data-copied]')", "target.closest( '[data-copied]')", COPIED],
  ['the warning before saving', `${PEOPLE}admin.mjs`, 'if (foreigner) return', 'if (false) return', FOREIGN],
  ['compared with administrators only', `${PEOPLE}people.mjs`, "WHERE role = 'admin' AND substr", 'WHERE substr', FOREIGN],
  ['the warning does not forbid', `${PEOPLE}page.mjs`, "{ email, role, foreign: 'yes' }", '{ email, role }', FOREIGN],
  ['where else to remove', `${PEOPLE}page.mjs`, "?.role === 'user') return '';", "?.role !== 'x') return '';", LEFTOVER],
  ['nothing about a plain user', `${PEOPLE}page.mjs`, "?.role === 'user') return '';", "?.role === 'x') return '';", LEFTOVER],
);

// The jobs of the app (T170, #1372): every check that stands before them.
const JOBS_LOCK = `${APP}index.mjs`, OWN_JWT = JWT[0];
const [STRANGER, PERSON, OTHER_APP, EXPIRED, NO_WATCH, SITE, ADDRESS, QUESTION, WRONG_LIST, WRONG_RESULT] = ['another machine, another company, nobody', 'a signed-in person gets the app, never the jobs', 'a sign-in for another app', 'an expired sign-in', 'no machine set up', 'a page of another site cannot ask',
  'only this very address, GET starts nothing, other methods are locked', 'an unknown job, a broken question and a big one start nothing', 'a wrong list gives a fixed word and nothing of it runs', 'a crash or a wrong result gives a fixed word, the reason stays in the log'].map((name) => `jobs: ${name}`);
MUTATIONS.push(
  ['jobs: the machine at all', JOBS_LOCK, 'asksForJobs(request, url) && await isWatcher(request, env)', 'asksForJobs(request, url)', STRANGER],
  ['jobs: signed for this app', JOBS_LOCK, 'env.WATCH_ID) === env.ACCESS_AUD;', 'env.WATCH_ID) !== null;', OTHER_APP],
  ['jobs: an app without a number', JOBS_LOCK, 'isAud(env.ACCESS_AUD) && ', '', NO_WATCH],
  ['jobs: a real list', JOBS_LOCK, 'Array.isArray(own.jobs) && ', '', WRONG_LIST],
  ['jobs: no HTML in the subject', JOBS_LOCK, ' && !HTML.test(subject)', '', WRONG_RESULT],
  ['jobs: signature', OWN_JWT, 'if (!(await crypto.subtle.verify(', 'if (false && !(await crypto.subtle.verify(', STRANGER],
  ['jobs: algorithm', OWN_JWT, "header.alg !== 'RS256' || ", '', STRANGER],
  ['jobs: issuer and kind of token', OWN_JWT, "claims.iss !== `https://${team}` || claims.type !== 'app' || claims.email", 'claims.email', STRANGER],
  ['jobs: a person is no machine', OWN_JWT, ' || claims.email || typeof watchId', ' || typeof watchId', PERSON],
  ['jobs: only the machine of this company', OWN_JWT, ' || claims.common_name !== watchId', '', STRANGER],
  ['jobs: a machine has to be set up', OWN_JWT, " || typeof watchId !== 'string' || !watchId", '', NO_WATCH],
  ['jobs: one app per token', OWN_JWT, 'isAud(aud) && more.length === 0 ? aud', 'isAud(aud) ? aud', OTHER_APP],
  ['jobs: expiry', OWN_JWT, 'claims.exp <= now', 'false', EXPIRED],
  ['jobs: from no other site', JOBS_LOCK, "\n  && [null, url.origin].includes(request.headers.get('Origin'))", '', SITE],
  ['jobs: GET and POST only', JOBS_LOCK, " && ['GET', 'POST'].includes(request.method)", '', ADDRESS],
  ['jobs: GET starts nothing', JOBS_LOCK, "if (request.method === 'GET') return Response.json({ jobs:", "if (new URL(request.url).searchParams.has('id')) await jobs[0].run(env);\n  if (request.method === 'GET') return Response.json({ jobs:", ADDRESS],
  ['jobs: the very address', JOBS_LOCK, 'url.pathname === JOBS', 'url.pathname.startsWith(JOBS)', ADDRESS],
  ['jobs: size of the question', JOBS_LOCK, 'readWhole(request, JOB_ASK_MAX)', 'readWhole(request, MAX_BODY)', QUESTION],
  ['jobs: a known job only', JOBS_LOCK, 'jobs.find((j) => j.id === id)', 'jobs.find((j) => j.id === id) ?? jobs[0]', QUESTION],
  ['jobs: an app without them', JOBS_LOCK, ' && own.jobs !== undefined', '', 'jobs: an app without them is as before'],
  ['jobs: how many', JOBS_LOCK, 'jobs.length <= JOBS_MAX && ', '', WRONG_LIST],
  ['jobs: each id once', JOBS_LOCK, 'new Set(jobs.map((j) => j.id)).size === jobs.length', 'true', WRONG_LIST],
  ['jobs: form of the id', JOBS_LOCK, 'JOB_ID.test(j.id)', 'true', WRONG_LIST],
  ['jobs: title', JOBS_LOCK, ' && isLine(j.title)', '', WRONG_LIST], ['jobs: no HTML in a title', JOBS_LOCK, ' && !HTML.test(j.title)', '', WRONG_LIST],
  ['jobs: length of one line', JOBS_LOCK, ' && v.length <= LINE_MAX', '', WRONG_RESULT],
  ['jobs: one line', JOBS_LOCK, ' && !/[\\p{Cc}\\p{Zl}\\p{Zp}]/u.test(v)', '', WRONG_RESULT],
  ['jobs: length of the text', JOBS_LOCK, ' && text.length <= TEXT_MAX', '', WRONG_RESULT],
  ['jobs: no HTML', JOBS_LOCK, ' && !HTML.test(text)', '', WRONG_RESULT],
  ['jobs: the reason stays inside', JOBS_LOCK, "return { error: 'failed' };", 'return { error: e.message };', WRONG_RESULT],
  ['jobs: only what was asked for', JOBS_LOCK, 'return { result: { subject, text } };', 'return { result: made };', 'jobs: the machine of the company sees them and starts one'],
  ['jobs: time limit', JOBS_LOCK, 'Promise.race([(async () => job.run.call(job.job, env))(), late])', 'job.run.call(job.job, env)', 'jobs: one that never ends is given up'],
);

// The questions of the AI of an employee (T209, #1420): every check that stands before them and around them.
const ASK_LOCK = `${APP}ask.mjs`, LISTS = `${PEOPLE}people.mjs`;
const [A_OFF, A_SIGN, A_WHO, A_LIST, A_SITE, A_WHOLE, A_SELECT, A_ENV, A_OWN, A_INPUT, A_WRONG, A_LENGTH, A_HOUR, A_LOG, A_NEW, A_OLD] = ['off until somebody switches it on, and an older database is off', 'only a good sign-in of a person to this very app', 'a person who may not enter, a stopped app and closed apps', 'the list is down, older or answers anything but true', 'a page of another site cannot ask', 'the right is asked after the whole question has arrived',
  'only one SELECT gets to the database', 'no storage, no settings, no other connection', 'everybody only their own rows', 'values that do not fit start nothing', 'a wrong list gives a fixed word and nothing of it runs', 'the length of an answer and its marks', 'sixty questions of one person in an hour', 'the log names the app, the question and the count, nothing else', 'the standard since July 2026', 'the standard before July 2026'].map((name) => `ask: ${name}`);
MUTATIONS.push(
  ['ask: the switch', LISTS, ' AND EXISTS (SELECT 1 FROM asking k WHERE k.aud = a.aud)', '', A_OFF],
  ['ask: the switch of this app', LISTS, 'FROM asking k WHERE k.aud = a.aud', 'FROM asking k', A_OFF],
  ['ask: who may enter, running and open', LISTS, '${ENTRY} AND ${RUNS} AND ${APPS_ARE_OPEN} AND EXISTS (SELECT 1 FROM asking k', '${ENTRY} AND EXISTS (SELECT 1 FROM asking k', A_WHO],
  ['ask: a stopped app', LISTS, '${ENTRY} AND ${RUNS} AND ${APPS_ARE_OPEN} AND EXISTS', '${ENTRY} AND ${APPS_ARE_OPEN} AND EXISTS', A_WHO],
  ['ask: closed apps', LISTS, '${ENTRY} AND ${RUNS} AND ${APPS_ARE_OPEN} AND EXISTS', '${ENTRY} AND ${RUNS} AND EXISTS', A_WHO],
  ['ask: the lock asks the list', JOBS_LOCK, '(await mayAsk(env, request)) ?', 'true ?', A_OFF],
  ['ask: entering is not enough', JOBS_LOCK, 'env.PEOPLE.mayAsk(', 'env.PEOPLE.mayEnter(', A_OFF],
  ['ask: closed when the list fails', JOBS_LOCK, "catch { return { reason: 'may-not-ask' }; }", 'catch { return { email, input }; }', A_LIST],
  ['ask: app number', JWT, 'signIn && signIn.aud === aud', 'signIn', A_SIGN],
  ['ask: one app per token', JWT, 'isAud(aud) && more.length === 0 && email', 'isAud(aud) && email', A_SIGN],
  ['ask: from no other site', JOBS_LOCK, 'if (byAi && ![null, ', 'if (false && ![null, ', A_SITE],
  ['ask: a page without a real address', JOBS_LOCK, 'if (byAi && ![null, ', "if (byAi && ![null, 'null', '', ", A_SITE],
  ['ask: the body before the list', JOBS_LOCK, 'const byAi = url.pathname === ASK && hasQuestions();', 'const byAi = url.pathname === ASK && hasQuestions();\n  if (byAi) { const e = await signedInEmail(request, env.TEAM_DOMAIN, env.ACCESS_AUD); if (e && await mayAsk(env, request)) return answerAsk(request, env, { email: e }, signInToken(request)); }', A_WHOLE],
  ['ask: the very address', JOBS_LOCK, 'url.pathname === ASK', 'url.pathname.startsWith(ASK)', 'ask: only this very address and only POST'],
  ['ask: an app without questions', JOBS_LOCK, ' && hasQuestions()', '', 'ask: an app without questions is as before'],
  ['ask: size of the request', JOBS_LOCK, 'byAi ? ASK_BODY_MAX : MAX_BODY', 'MAX_BODY', A_OLD],
  ['ask: only POST', ASK_LOCK, "request.method !== 'POST'", 'false', 'ask: only this very address and only POST'],
  ['ask: begins with SELECT', ASK_LOCK, '!/^\\s*SELECT\\b/i.test(sql) || ', '', A_SELECT],
  ['ask: no WITH at the beginning', ASK_LOCK, '^\\s*SELECT\\b', '^\\s*(?:SELECT|WITH)\\b', A_SELECT],
  ['ask: one statement', ASK_LOCK, " || sql.includes(';')", '', A_SELECT],
  ['ask: no pragma inside', ASK_LOCK, ' || /pragma_/i.test(sql)', '', A_SELECT],
  ['ask: too big says nothing to a stranger', JOBS_LOCK, 'if (!input && !byAi) return', 'if (!input) return', A_OFF],
  ['ask: text only', ASK_LOCK, "typeof sql !== 'string' || ", '', A_SELECT],
  ['ask: the wrapper', ASK_LOCK, 'out[name] = readOnly(thing)', 'out[name] = thing', A_ENV],
  ['ask: no other connection', ASK_LOCK, " && typeof thing?.prepare === 'function') out", ') out', A_ENV],
  ['ask: only reading in the office', ASK_LOCK, 'Object.hasOwn(OFFICE_READS, name)', 'true', A_ENV],
  ['ask: the person of the request', ASK_LOCK, '...Array.from({ length: OFFICE_READS[name] }, (_, i) => args[i]), { signIn }', '...args, { signIn }', A_OWN],
  ['ask: the sign-in goes along', ASK_LOCK, ', { signIn }) : {', ') : {', A_OWN],
  ['ask: known values only', ASK_LOCK, ' || Object.keys(args).some((name) => !fields.some((f) => f.name === name))', '', A_INPUT],
  ['ask: kind of a value', ASK_LOCK, 'typeof value !== type || ', '', A_INPUT],
  ['ask: a real number', ASK_LOCK, "(type === 'number' && !Number.isFinite(value)) || ", '', A_INPUT],
  ['ask: length of a value', ASK_LOCK, " || (type === 'string' && value.length > VALUE_MAX)", '', A_INPUT],
  ['ask: a value that is missing', ASK_LOCK, 'if (optional) continue; return null;', 'continue;', A_INPUT],
  ['ask: a known question only', ASK_LOCK, 'list.find((x) => x.id === params?.name)', 'list.find((x) => x.id === params?.name) ?? list[0]', A_INPUT],
  ['ask: how many', ASK_LOCK, 'list.length <= QUESTIONS_MAX && ', '', A_WRONG],
  ['ask: each id once', ASK_LOCK, 'new Set(list.map((q) => q.id)).size === list.length', 'true', A_WRONG],
  ['ask: form of the id', ASK_LOCK, 'QUESTION_ID.test(q.id)', 'true', A_WRONG],
  ['ask: title', ASK_LOCK, ' && isLine(q.title)', '', A_WRONG],
  ['ask: input', ASK_LOCK, 'return right ? fields : null;', 'return fields;', A_WRONG],
  ['ask: length of an answer', ASK_LOCK, 'text.length <= ANSWER_MAX ?', 'true ?', A_LENGTH],
  ['ask: the data stay between their marks', ASK_LOCK, ".replaceAll('<', '\\\\u003c')", '', A_LENGTH],
  ['ask: said to be data', ASK_LOCK, '${AS_DATA}\\n<app-data>', '<app-data>', A_LENGTH],
  ['ask: time limit', ASK_LOCK, 'Promise.race([(async () => run.call(question, env, person, args))(), late])', 'run.call(question, env, person, args)', 'ask: one that never ends is given up'],
  ['ask: how many in an hour', ASK_LOCK, 'if (times.length >= ASKS_PER_HOUR) return false;', '', A_HOUR],
  ['ask: each person for themselves', ASK_LOCK, 'mayAskNow(person.email)', "mayAskNow('all')", A_HOUR],
  ['ask: no text of an error in the log', ASK_LOCK, "KINDS.find((name) => name === e?.name) ?? 'Error'", 'e.message', A_LOG],
  ['ask: no values in the log', ASK_LOCK, 'note(env, q.id, kind ?? error);', 'note(env, q.id, kind ?? error); console.log(JSON.stringify(args));', A_LOG],
  ['ask: the headers say what the body does', ASK_LOCK, "if (said === null || said !== version || request.headers.get('Mcp-Method') !== method", "if (false", A_NEW],
  ['ask: a version we know', ASK_LOCK, 'return version === NEW ? null :', 'return version ? null :', A_NEW],
  ['ask: a notification starts nothing', ASK_LOCK, 'if (id === undefined) return new Response(null, { status: 202 });', '', A_OLD],
);

switchedOff(MUTATIONS, SCENARIOS);
