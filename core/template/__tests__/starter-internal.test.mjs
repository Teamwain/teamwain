// T84b (#811): the lock of the internal app and the company's list of people (templates/starter-app/web-internal, web-internal-people). OFFLINE, invented data.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CHOICES } from '#core/office/actions.mjs';
import { TRIAL_BRANCH } from '#core/security/internal-guard.mjs';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP, APP2, JANA, OWNER, SIGNERS, STARTERS, connection, createWorld } from './internal-helpers.mjs';
import { change } from './office-base.mjs';
import { allow } from './office-links.mjs';
import { withQuestions } from './internal-ask.mjs';
import { SCENARIOS } from './internal-scenarios.mjs';

const read = (rel) => readFileSync(join(STARTERS, rel), 'utf8');
const code = (toml) => toml.split('\n').map((l) => l.replace(/\s*#.*$/, '')).filter(Boolean).join('\n');

describe('internal app: behaviour', () => {
  for (const [name, scenario] of Object.entries(SCENARIOS)) test(name, async () => scenario(await (await createWorld()).seed()));
});

describe('internal app: files', () => {
  test('the lock runs before every file, previews are off, only public/ is served', () => {
    const app = code(read('web-internal/wrangler.toml'));
    assert.match(app, /^run_worker_first = true$/m);
    assert.match(app, /^directory = "\.\/public"$/m);
    assert.match(app, /^entrypoint = "PeopleList"$/m);
    for (const file of ['web-internal/wrangler.toml', 'web-internal-people/wrangler.gate.toml', 'web-internal-people/wrangler.admin.toml']) assert.match(code(read(file)), /^preview_urls = false$/m, file);
  });

  test('the app has no way to change the list, the public Worker has no code that does', () => {
    assert.doesNotMatch(code(read('web-internal/wrangler.toml')), /d1_databases/);
    assert.match(read('web-internal-people/src/gate.mjs'), /^import \{ closedFor, mayAsk, mayEnter, stoppedFor \} from '\.\/people\.mjs';$/m);
    assert.deepEqual(read('web-internal-people/src/proof.mjs').match(/(INSERT INTO|UPDATE|DELETE FROM) (?!SET)\w+/g), ['INSERT INTO gate_proof'], 'the proof is the only thing it writes');
    assert.doesNotMatch(read('web-internal-people/src/admin.mjs'), /signing/);
  });

  test('shared files are the same in both folders; every language has the same texts', async () => {
    for (const file of ['access-jwt.mjs', 'body.mjs', 'locked.mjs']) assert.equal(read(`web-internal/src/${file}`), read(`web-internal-people/src/${file}`), file);
    const { TEXTS } = await import(pathToFileURL(join(STARTERS, 'web-internal-people/src/texts.mjs')).href);
    assert.deepEqual(Object.keys(TEXTS), ['cs', 'en', 'de']);
    for (const lang of ['en', 'de']) assert.deepEqual(Object.keys(TEXTS[lang]), Object.keys(TEXTS.cs), lang);
    for (const dir of ['web-internal', 'web-internal-people']) assert.deepEqual(readdirSync(join(STARTERS, dir)).filter((f) => f.endsWith('.md')), ['README.cs.md', 'README.de.md', 'README.en.md']);
    assert.ok(read('web-internal-people/README.cs.md').includes('Nepřišel kód? Požádejte správce o přidání.'));
  });

  test('jobs: the limits are those the guides name, and the example in every guide is one the lock takes', async () => {
    const lock = read('web-internal/src/index.mjs');
    for (const line of ['JOBS_MAX = 5;', 'JOB_TIMEOUT_MS = 20_000;', 'LINE_MAX = 120;', 'TEXT_MAX = 10_000;']) assert.ok(lock.includes(`const ${line}`), line);
    for (const lang of ['cs', 'en', 'de']) {
      const guide = read(`web-internal/README.${lang}.md`);
      for (const word of ['`failed`', '`too-late`', '`bad-result`', '`bad-jobs`']) assert.ok(guide.includes(word) && lock.includes(word.replaceAll('`', "'")), `${lang} ${word}`);
      const { jobs: [job] } = await import(`data:text/javascript,${encodeURIComponent(/```js\n([^]+?)```/.exec(guide)[1])}`);
      const made = (n) => job.run({ DB: { prepare: () => ({ first: async () => ({ n }) }) } });
      assert.deepEqual([job.id, await made(0), Object.keys(await made(3))], ['weekly-overview', null, ['subject', 'text']], lang);
      assert.ok(job.title.length <= 120);
    }
  });

  test('questions: the limits are those the guides name, and the example in every guide is one the lock takes', async () => {
    const lock = read('web-internal/src/ask.mjs');
    for (const line of ['QUESTIONS_MAX = 20;', 'ANSWER_MAX = 50_000;', 'ASK_TIMEOUT_MS = 10_000;', 'ASKS_PER_HOUR = 60;', 'INPUTS_MAX = 10;']) assert.ok(lock.includes(`const ${line}`), line);
    for (const lang of ['cs', 'en', 'de']) {
      const guide = read(`web-internal/README.${lang}.md`), code = [...guide.matchAll(/```js\n([^]+?)```/g)].map((m) => m[1]).find((c) => c.includes('questions'));
      const world = await (await createWorld()).seed(), ask = await withQuestions(world, code), [question] = (await import(`data:text/javascript,${encodeURIComponent(code)}`)).questions;
      world.appEnv.DB.sqlite.exec("DROP TABLE orders; CREATE TABLE orders (name TEXT, due TEXT, owner TEXT, state TEXT); INSERT INTO orders VALUES ('Chairs', '2999-01-01', 'jana@ucetni.example', 'open'), ('Lamps', '2999-01-01', 'jan@ucetni.example', 'open')");
      const { result } = (await ask({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: question.id, arguments: { state: 'open' } } })).json();
      assert.match(result.content[0].text, /\n\[\{"name":"Chairs","due":"2999-01-01"\}\]\n/, lang);
      assert.ok(guide.includes('`/__teamwain/ask`'), lang);
    }
  });

  test('the look of the locked page is let in by its policy, and nothing else is', async () => {
    const { lockedResponse } = await import(pathToFileURL(join(STARTERS, 'web-internal/src/locked.mjs')).href);
    const quiet = console.log; console.log = () => {};
    const res = lockedResponse(new Request('https://x.example/'), 'not-on-the-list'); console.log = quiet;
    const styles = [...(await res.text()).matchAll(/<style>([^<]*)<\/style>/g)].map((m) => m[1]);
    assert.equal(styles.length, 1);
    assert.equal(res.headers.get('Content-Security-Policy'), `default-src 'none'; style-src 'sha256-${createHash('sha256').update(styles[0]).digest('base64')}'; frame-ancestors 'none'`);
    assert.doesNotMatch(styles[0], /url\(|@import/);
    assert.match(styles[0], /:root\{color-scheme:light dark\}/, 'dark where the person has it dark');
  });

  test('T245: the guide of a trial and of an older app says the same in every language, with the words of the form', () => {
    const said = ['cs', 'en', 'de'].map((lang) => {
      const guide = read(`web-internal-people/README.${lang}.md`), part = (from, to) => { const at = guide.indexOf(from); assert.ok(at >= 0, `${lang} ${from}`); return guide.slice(at, guide.indexOf(to, at)); };
      const trial = part({ cs: '**Místo na zkoušku**', en: '**A trial**', de: '**Ein Test**' }[lang], '\n**'), older = part({ cs: '**Starší appka', en: '**An older app', de: '**Eine ältere App' }[lang], '\n## ');
      for (const [what, does] of Object.entries(CHOICES)) if (/trial/.test(does)) assert.ok(trial.includes(`\`${what}\``), `${lang} ${what}`); else if (does === 'ask') assert.ok([what, 'switch', 'on', 'off'].every((w) => guide.includes(`\`${w}\``)), `${lang} ${what}`);
      assert.ok(trial.includes({ cs: '**Data firmy v něm nejsou**', en: '**It holds no data of the company**', de: '**Firmendaten sind nicht darin**' }[lang]), lang); assert.ok(trial.includes(`\`${TRIAL_BRANCH}\``));
      const words = (text) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/sklad|lager/g, 'stock')).sort(); // the order of a sentence may differ
      return [words(trial), words(older), trial.split('\n').length, older.split('\n').length];
    });
    assert.ok(said[0][1].includes('ask.mjs')); assert.deepEqual(said[1], said[0]); assert.deepEqual(said[2], said[0]);
  });

  test('the guides start the version they come with, not the one before', () => {
    const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
    for (const dir of ['web-internal', 'web-internal-people']) for (const lang of ['cs', 'en', 'de']) {
      const named = [...read(`${dir}/README.${lang}.md`).matchAll(/teamwain#v([\w.-]+)/g)].map((m) => m[1]);
      assert.ok(named.length, `${dir} ${lang}`);
      assert.deepEqual([...new Set(named)], [version], `${dir} ${lang}`);
    }
  });
});

describe('internal app: everybody only their own rows (T190, #1396)', () => {
  const PETR = 'petr@ucetni.example', LANGS = ['cs', 'en', 'de'];
  const example = (lang) => /```js\n([^`]*)```/.exec(read(`web-internal/README.${lang}.md`))?.[1] ?? '';

  for (const lang of LANGS) test(`${lang}: the example of the guide runs as src/app.mjs and gives two people only their own rows`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'own-rows-')), dir = join(root, 'templates', 'starter-app'); t.after(() => rmSync(root, { recursive: true, force: true }));
    symlinkSync(join(STARTERS, '..', '..', 'core'), join(root, 'core')); // the office reads workbooks with the code in core/
    for (const part of ['web-internal', 'web-internal-people']) cpSync(join(STARTERS, part), join(dir, part), { recursive: true });
    writeFileSync(join(dir, 'web-internal/src/app.mjs'), example(lang));
    const [, app, table] = /'read', '([^:']+): ([^']+)'/.exec(example(lang)), [, path] = /'(\/api\/[a-z]+)'/.exec(example(lang));
    const w = await (await createWorld(dir)).seed();
    w.db.sqlite.prepare('UPDATE apps SET name = ? WHERE aud = ?').run(app, APP2);
    await w.admin({ action: 'add', email: PETR, role: 'user' }); await w.admin({ action: 'allow', email: PETR, aud: APP });
    const data = { columns: ['Email', 'Days'], rows: [[JANA, 5], [PETR, 7]] }, publish = () => w.call(APP2, 'publish', table, data);
    await publish(); await w.call(APP, 'ask', '1', { columns: ['Days'] }); await allow(w, ['Days']); await publish();
    w.appEnv.COMPANY = connection({ call: (...args) => w.call(APP, ...args) });
    const open = async (email, more = '') => (await w.openApp(await SIGNERS.ours.sign(w.appClaims({ email })), path + more)).json(), rows = async (...args) => (await open(...args)).rows;
    assert.deepEqual(await rows(JANA), [[5], [7]], 'before the administrator switches it on');
    const choose = async (seers, was) => assert.equal((await change(w, '/links', { action: 'link-rows', aud: APP, set: 1, own: '=Email', seers, 'rows-was': JSON.stringify(was) })).status, 303);
    await choose('', ['', []]);
    assert.deepEqual([await rows(JANA), await rows(PETR), await rows(JANA, `?email=${PETR}`)], [[[5]], [[7]], [[5]]]);
    await choose(PETR, ['Email', []]);
    assert.deepEqual([await rows(JANA), await rows(PETR)], [[[5]], [[5], [7]]], 'the manager sees everything');
    // The same app that forgets to pass the sign-in on: the reason why the guide has the example.
    assert.deepEqual(await w.call(APP, 'read', `${app}: ${table}`), { error: 'sign-in' });
    assert.equal((await w.openApp(await SIGNERS.ours.sign(w.appClaims({ email: OWNER })), path)).status, 403);
    delete w.appEnv.COMPANY; assert.deepEqual(await open(JANA), { error: 'failed' }, 'the app works without the company');
  });

  const SAFE = { // the sentences that keep the rows of one person from another; without them an app built by the guide leaks
    cs: ['i když to správce zatím nezapnul', 'neukazujte řádky uložené dřív ani řádky někoho jiného', 'nikdy podle toho, co poslal prohlížeč', 'nikdy jen skrytím na obrazovce', 'Přihlášení nikam neukládejte', 'patří jen jemu: neukládejte to (ani do proměnné modulu, ani do databáze appky), nesdílejte mezi požadavky a nenabízejte dál přes `publish`'],
    en: ['even if the administrator has not switched this on yet', 'never show rows stored earlier or rows of somebody else', 'never by what the browser sent', 'never only by hiding it on the screen', 'Never store the sign-in', 'belongs only to them: do not store it (neither in a variable of the module nor in the database of the app), do not share it between requests and do not offer it on through `publish`'],
    de: ['auch wenn der Administrator das noch nicht eingeschaltet hat', 'zeigen Sie stattdessen nie früher gespeicherte Zeilen oder Zeilen von jemand anderem', 'nie nach dem, was der Browser geschickt hat', 'nie nur durch Ausblenden auf dem Bildschirm', 'Speichern Sie die Anmeldung nirgends', 'gehört nur ihr: Speichern Sie es nicht (weder in einer Variablen des Moduls noch in der Datenbank der App), teilen Sie es nicht zwischen Anfragen und bieten Sie es nicht über `publish` weiter an'],
  };
  test('the three languages say the same: one example, the error, the sign-in kept nowhere, the own database', () => {
    const bare = (lang) => example(lang).replace(/'read', '[^']+'/, "'read', T").replace(/'\/api\/[a-z]+'/, 'P');
    for (const lang of LANGS) {
      assert.equal(bare(lang), bare('cs'), lang);
      const guide = read(`web-internal/README.${lang}.md`), part = guide.split('\n## ').find((s) => s.includes('signIn: signInToken')) ?? '';
      for (const word of ["{ error: 'sign-in' }", '`open`', '`text`', '`person.email`', '`WHERE email = ?`']) assert.ok(part.includes(word), `${lang}: ${word}`);
      assert.match(guide, /^\| `read`, [^|`]+, `\{ signIn \}` \|/m, lang);
      for (const said of SAFE[lang]) assert.ok(part.includes(said), `${lang}: ${said}`);
    }
  });
});
