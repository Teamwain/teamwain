// T156 (#1353): a finished step on the page: what the project knows and what the page copies of it, what each state says, and that nothing is written without a press. The whole way to the merge: scripts/workflows/__tests__/approve-wizard.test.mjs. In a browser: change-browser.test.mjs.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appComment, appMark } from '#adapters/deploy-pages/lib/app-link.mjs';
import { compareMark, compareNote } from '#adapters/deploy-pages/lib/before-after.mjs';
import { COMMENT_MARKER } from '#adapters/deploy-pages/lib/preview-announce.mjs';
import { APPROVES_MARK } from '#core/approval/overview-app.mjs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { opravarCandidates } from '#core/dispatch/dispatch-opravar.mjs';
import { INSTALL_BOT_LOGIN } from '#core/human/constants.mjs';
import { emit, startsWithMark } from '#core/protocol/tokens.mjs';
import { START_TITLE_PREFIX } from '#core/template/profile.mjs';
import { renderProfile } from '#core/template/render.mjs';
import { answerMark } from '../../workflows/approve-pr.mjs';
import * as desk from '../../../worker/src/desk-text.mjs';
import { json, mutant, renderWith, wiz } from './helpers.mjs';

const CH = wiz('change'), ST = wiz('steps'), PL = wiz('plan'), M = wiz('model'), R = wiz('render'), LANGS = wiz('langs').LANGS, SHA = 'a'.repeat(40);
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), backendUrl: 'https://worker.example.test', loginUrl: '/api/login' };
const me = { user: { login: 'jana', type: 'User' }, author_association: 'OWNER' }, bot = { user: { login: 'github-actions[bot]', type: 'Bot' }, author_association: 'NONE' }, NOW = Date.parse('2026-12-28T10:00:00Z'), PULL = 'https://github.com/jana/proj/pull/9';
const say = (id, body, over = {}) => ({ ...me, id, body, created_at: '2026-12-28T09:00:00Z', updated_at: over.created_at ?? '2026-12-28T09:00:00Z', ...over }), REPORT = say(1, '## REPORT pro Chat\n\n### Pro tebe\nNově je **hledání**.\n\n### Testy'), OK = say(2, `## RECENZE — schváleno (riziko A)\n<!-- recenzent:${SHA} -->`), YES = (over) => say(3, desk.approveBody({ number: 9, sha: SHA, lang: 'cs' }), { performed_via_github_app: { id: TEAMWAIN_APP_ID }, created_at: '2026-12-28T09:59:00Z', ...over });
const read = (comments, over = {}, from = CH) => from.read({ issue: { number: 9, html_url: PULL, labels: [] }, comments, head: '', able: true, me: 'jana', theirs: (c) => c.author_association === 'OWNER', plain: ST.plain, now: NOW, ...over });
const noticed = async (check, name, from, to, wrap = (x) => x) => assert.rejects(async () => check(wrap(mutant(name, from, to))), assert.AssertionError, from);

describe('what the page knows about the project', () => {
  test('the same marks and texts as in the project and in the overview', () => {
    const IDS = { review: 'heading.review', approved: 'review.approved', ok: 'review.ok', fix: 'review.fix', person: 'review.riskB', yours: 'review.person', chat: 'review.needsChat', wait: 'review.waitSha', report: 'heading.report' };
    for (const [k, id] of Object.entries(IDS)) assert.deepEqual(CH.HEADS[k], ['cs', 'en'].map((l) => emit(id, l)), k);
    assert.deepEqual([CH.APP_ID, CH.BOT, CH.START, CH.TAKES, CH.PREVIEW], [TEAMWAIN_APP_ID, INSTALL_BOT_LOGIN, START_TITLE_PREFIX, APPROVES_MARK, COMMENT_MARKER]);
    const { labels } = json('templates/starter/pr-repair.json'); assert.deepEqual([...CH.HELP, CH.TRIED], [labels.needsHuman, labels.needsChat, labels.opravarAttempts.at(-1)]);
    for (const [lang, name] of ['cs', 'en'].entries()) { assert.equal(CH.approveBody({ number: 9, sha: SHA, lang }), desk.approveBody({ number: 9, sha: SHA, lang: name })); for (const note of ['Větší písmo', 'a\r\n```\nb <!-- x -->']) assert.equal(CH.returnBody({ sha: SHA, lang }, note), desk.returnBody({ sha: SHA, note, lang: name, heading: name })); }
    for (const text of [REPORT.body, '**For you:** A list.\nTwo lines.\n\nx', '### Für dich\n\n- a\n- b\n---', 'nic', '']) assert.equal(CH.forYouOf(text), desk.forYouOf(text));
    assert.ok(startsWithMark(OK.body, CH.HEADS.approved));
  });
  test('how far a finished step is, from what stands under it', async () => {
    const fix = say(4, `## RECENZE — oprav\n<!-- recenzent:${SHA} -->`), answered = { ...bot, id: 5, body: `${answerMark(3)}\n⏸️ Změnu jsem nezveřejnil. **Testy** neprošly.` }, chat = say(6, `## RECENZE — riziko B, review dělá Chat\n<!-- recenzent:${SHA} -->`);
    const check = (from) => {
      const at = (list, over) => read(list, over, from)?.state ?? null;
      assert.deepEqual([at([]), at([REPORT]), at([REPORT, OK]), at([REPORT, OK, fix]), at([REPORT, chat]), at([REPORT, OK, YES()]), at([REPORT, OK, YES(), answered])], ['checking', 'checking', 'ready', 'fixing', 'sensitive', 'sent', 'ready']);
      assert.equal(at([REPORT, OK], { able: false }), null); assert.deepEqual([at([REPORT, OK, fix], { able: false }), at([REPORT, OK, fix], { able: false, head: 'b'.repeat(40) }), at([REPORT], { able: false })], ['fixing', null, null], 'CH24: returned is said also where the approval is on GitHub'); assert.equal(at([REPORT, OK], { head: 'b'.repeat(40) }), 'checking', 'a newer version nobody has checked'); assert.equal(at([REPORT, OK], { head: SHA }), 'ready');
      for (const l of CH.HELP) assert.equal(at([REPORT, OK], { issue: { number: 9, labels: [{ name: l }] } }), 'help');
      assert.equal(at([REPORT, { ...OK, author_association: 'NONE', user: { login: 'cizi', type: 'User' } }]), 'checking', 'the word of a stranger is no review'); assert.equal(at([REPORT, OK, YES({ performed_via_github_app: { id: 1 } })]), 'ready', 'not our app');
      const late = read([REPORT, OK, YES({ created_at: '2026-12-28T09:30:00Z' })], {}, from); assert.deepEqual([late.state, late.silent], ['ready', true]); assert.equal(at([REPORT, OK, YES(), { ...answered, user: me.user }]), 'sent', 'only the project itself answers');
    };
    check(CH); assert.equal(read([REPORT, OK, YES(), answered]).said, '⏸️ Změnu jsem nezveřejnil. Testy neprošly.');
    for (const [a, b] of [[' || (o.head && o.head !== part.sha)', ''], ['if (!o.able) return fixing ? Object.assign(part, { state: \'fixing\' }) : null;', ''], ['theirs = comments.filter(o.theirs)', 'theirs = comments'], ['byApp(c) && o.theirs(c)', 'o.theirs(c)'], ['comments.find((c) => byBot(c) && lines(c.body).startsWith(`<!-- teamwain-overview-answer', 'comments.find((c) => lines(c.body).startsWith(`<!-- teamwain-overview-answer']]) await noticed(check, 'change', a, b);
  });
  test('CH30: a clean review of a sensitive step asks the person in the words of the review; one with findings is being repaired', async () => {
    const mine = (head, more = '') => say(4, `${head}\n\n### Pro tebe\n\nOvěřil jsem **zápis**. Potvrďte prosím, že stačí jeden sklad.\n\n| Kritéria | ✅ |\n${more}\n<!-- recenzent:${SHA} -->`), check = (from) => {
      for (const head of ['## RECENZE — riziko B, čeká na vás', '## REVIEW — risk B, waits for you']) { const p = read([REPORT, mine(head)], {}, from); assert.deepEqual([p.state, p.text], ['sensitive', ['Ověřil jsem zápis. Potvrďte prosím, že stačí jeden sklad.']]); }
      assert.equal(read([REPORT, mine('## RECENZE — oprav')], {}, from).state, 'fixing');
    };
    check(CH); await noticed(check, 'change', " || begins(review, 'yours')", '');
  });
  test('a verdict that changes nothing for the project changes nothing here; a finished check that wants the person says so', async () => {
    const by = (id, head, sha = SHA, mark = 'recenzent') => say(id, `${head}\n<!-- ${mark}:${sha} -->`), WAIT = '## RECENZE — čeká na review-sha', B = 'b'.repeat(40), check = (from) => {
      const at = (...list) => read([REPORT, ...list], {}, from).state;
      assert.deepEqual([at(OK, by(4, WAIT)), at(OK, by(4, '## REVIEW — waiting for review-sha')), at(by(4, WAIT)), at(OK, by(4, WAIT, B)), at(by(4, '## RECENZE — oprav'), by(5, WAIT))], ['ready', 'ready', 'checking', 'checking', 'fixing'], 'the approval of the same version only');
      assert.deepEqual([at(by(4, '## RECENZE — potřebuje Chat')), at(OK, by(4, '## REVIEW — needs Chat')), at(by(4, '## RECENZE — potřebuje Chat'), OK)], ['help', 'help', 'ready']);
      assert.deepEqual([at(by(4, '## RECENZE — OK')), at(by(4, '## RECENZE — OK', SHA, 'chat-ok')), at(OK, by(4, '## RECENZE — OK'))], ['checking', 'ready', 'ready'], 'an OK without its own mark is none for the project');
    };
    check(CH); assert.deepEqual(read([REPORT, OK, by(4, WAIT)]).text, ['Nově je hledání.']);
    for (const [a, b] of [["begins(c, 'wait') || ", ''], ['shaOf(reviews[reviews.length - 1]) !== part.sha || ', ''], ["if (begins(review, 'chat'))", 'if (false)']]) await noticed(check, 'change', a, b);
  });
  test('T267: an approval that somebody edited is none, a new one repairs it; an edited finding still holds', async () => {
    const later = '2026-12-28T09:20:00Z', ok = say(5, `## RECENZE — OK\n<!-- chat-ok:${SHA} -->`), fix = say(4, `## RECENZE — oprav\n<!-- recenzent:${SHA} -->`), edited = (c) => ({ ...c, updated_at: later });
    const check = (from) => {
      const at = (...list) => read([REPORT, ...list], {}, from).state;
      for (const c of [OK, ok]) assert.deepEqual([at(c), at(edited(c)), at(edited(c), { ...c, id: 9 }), at(fix, edited(c)), at({ ...c, created_at: undefined, updated_at: undefined })], ['ready', 'checking', 'ready', 'fixing', 'checking']);
      assert.equal(at(OK, edited(fix)), 'fixing');
    };
    check(CH); await noticed(check, 'change', "((begins(c, 'approved') || begins(c, 'ok')) && edited(c)) || ", ''); await noticed(check, 'change', "typeof c.created_at !== 'string' || !c.created_at || ", '');
  });
  test('the words belong to the version that was checked; a repair without words of its own keeps the ones before; plain text only', () => {
    const later = say(8, '## REPORT pro Chat\n\n### Pro tebe\nTohle ještě nikdo nekontroloval.'), repair = say(7, '## REPORT pro Chat — Opravář\n- Oprava: x');
    assert.deepEqual(read([REPORT, OK, later]).text, ['Nově je hledání.']); assert.deepEqual(read([REPORT, repair, OK]).text, ['Nově je hledání.']); assert.deepEqual(read([repair, OK]).text, []);
    assert.deepEqual(read([say(1, '## REPORT pro Chat\n### Pro tebe\n[odkaz](https://evil.example) \u202ex'), OK]).text, ['odkaz x']);
  });
  test('the app with this change in it: only the address the project made', () => {
    const at = (body, who = bot) => CH.previewOf([{ ...who, id: 1, body: `${COMMENT_MARKER}\n${body}` }], 9), url = 'https://jana.github.io/proj/preview/pr-9/';
    assert.equal(at(`Náhled: ${url} — otevři`), url); for (const bad of ['https://evil.example/preview/pr-9/', 'https://jana.github.io/proj/preview/pr-8/', 'javascript:alert(1)', 'https://jana.github.io/../preview/pr-9/']) assert.equal(at(bad), '', bad); assert.equal(at(url, me), '');
  });
  test('T185: "before and after": only from the robot of GitHub, only for the version that is approved, only a file saved by a run of this project', async () => {
    const url = 'https://github.com/jana/proj/actions/runs/77/artifacts/5', B = 'b'.repeat(40), text = (to = url, sha = SHA) => `${COMMENT_MARKER}\nNáhled\n\n${compareMark(sha)}\n**[Před a po](${to})**: obrazovky.`;
    const env = { GITHUB_REPOSITORY: 'jana/proj', GITHUB_RUN_ID: '77', COMPARE_URL: url }, real = `${COMMENT_MARKER}\nx${compareNote({ config: {}, env, sha: SHA })}`; assert.ok(compareMark(SHA).startsWith(CH.COMPARE));
    const at = (from, body, who = bot, repo = 'jana/proj') => read([REPORT, OK, { ...who, id: 6, body }], { repo }, from).compare;
    const good = (from) => { for (const body of [real, text(), text().replaceAll('\n', '\r\n')]) assert.equal(at(from, body), url); assert.equal(at(from, text(), bot, 'Jana/Proj'), url, 'GitHub does not care about capitals'); }; good(CH);
    const refused = { author: (from) => assert.equal(at(from, text(), me), ''), version: (from) => assert.equal(at(from, text(url, B)), ''), project: (from) => assert.equal(at(from, text(url.replace('proj', 'other'))), ''),
      address: (from) => { for (const to of ['javascript:alert(1)//github.com/jana/proj/actions/runs/77/artifacts/5', url.replace('github.com', 'evil.example'), `${url}/../../../x`, url.replace('https', 'http'), url.replace('/artifacts/5', ''), `${url}?x=1`]) assert.equal(at(from, text(to)), '', to); }, comment: (from) => assert.equal(at(from, text().replace(COMMENT_MARKER, 'x')), '') };
    for (const check of Object.values(refused)) check(CH);
    const swap = [['author', 'const c = comments.find((x) => byBot(x) && lines(x.body).startsWith(PREVIEW)), all', 'const c = comments.find((x) => lines(x.body).startsWith(PREVIEW)), all'], ['version', 'at = all.indexOf(`${mark}${sha} -->`)', 'at = all.findIndex((l) => l.startsWith(mark))'], ['project', " && url[2].toLowerCase() === String(repo || '').toLowerCase()", ''],
      ['address', '/\\]\\((https:\\/\\/github\\.com\\/([\\w.-]+\\/[\\w.-]+)\\/actions\\/runs\\/\\d{1,20}\\/artifacts\\/\\d{1,20})\\)/', '/\\]\\((.*?github\\.com\\/([\\w.-]+\\/[\\w.-]+)\\/.*?)\\)/'], ['comment', 'const c = comments.find((x) => byBot(x) && lines(x.body).startsWith(PREVIEW)), all', 'const c = comments.find((x) => byBot(x)), all']];
    for (const [name, a, b] of swap) { good(mutant('change', a, b)); await noticed(refused[name], 'change', a, b); }
    assert.equal(read([REPORT, OK, { ...bot, id: 6, body: text() }]).compare, '', 'a project that is not known');
  });
  test('T185: a yes holds only for what stood on the card: a new "not verified", or another version asks again; a link that came for the same version does not', async () => {
    const card = (over = {}) => ({ state: 'ready', number: 9, sha: SHA, text: ['a'], app: '', unproved: ['1 · x'], compare: 'https://github.com/jana/proj/actions/runs/7/artifacts/5', ...over });
    const holds = (from) => { assert.equal(from.same(card(), card()), true); assert.equal(from.same(card({ unproved: [], compare: '' }), card({ unproved: undefined, compare: undefined })), true, 'a card from before this change'); }; holds(CH);
    const other = { unproved: { unproved: ['1 · x', '2 · y'] }, sha: { sha: 'b'.repeat(40) }, text: { text: ['b'] }, state: { state: 'fixing' } };
    const asks = (key) => (from) => assert.equal(from.same(card(other[key]), card()), false, key);
    for (const key of Object.keys(other)) asks(key)(CH);
    await noticed(asks('unproved'), 'change', 'p.text, p.unproved || []', 'p.text'); await noticed(asks('text'), 'change', 'p.text, ', '');
    for (const link of [{ app: 'https://jana.github.io/proj/preview/pr-9/' }, { app: '', compare: undefined }, { compare: 'https://github.com/jana/proj/actions/runs/8/artifacts/6' }]) assert.equal(CH.same(card(link), card({ compare: '' })), true, JSON.stringify(link));
  });
  test('T229: the app of a private project without Pages: the saved file of the version that is approved, under the same conditions; the address of the site goes first', async () => {
    const file = (n, repo = 'jana/proj') => `https://github.com/${repo}/actions/runs/77/artifacts/${n}`, url = file(5), other = file(6), B = 'b'.repeat(40), text = (to = url, sha = SHA) => `${COMMENT_MARKER}\n${appMark(sha)}\n**[Otevřít appku](${to})**: zkouška.`, pair = (a, b) => `${text(url, a)}\n\n${compareMark(b)}\n**[Před a po](${other})**: obrazovky.`;
    const card = (from, body, who = bot, over = {}) => { const p = read([REPORT, OK, { ...who, id: 6, body }], { repo: 'jana/proj', ...over }, from); return [p.app, p.compare]; }, at = (...a) => card(...a)[0]; assert.ok(appMark(SHA).startsWith(CH.APP));
    const env = { GITHUB_REPOSITORY: 'jana/proj', GITHUB_RUN_ID: '77', APP_URL: url }, real = (language, sha = SHA) => `${COMMENT_MARKER}\n${appComment({ config: { project: { language } }, env, preview: true, sha })}`;
    const good = (from) => { for (const body of [...LANGS.map((l) => real(l)), text(), text().replaceAll('\n', '\r\n')]) assert.equal(at(from, body), url); }; good(CH);
    const site = 'https://jana.github.io/proj/preview/pr-9/', refused = { author: (from) => assert.equal(at(from, text(), me), ''), version: (from) => assert.equal(at(from, text(url, B)), ''), project: (from) => assert.equal(at(from, text(file(5, 'jana/other'))), ''),
      address: (from) => { for (const to of ['javascript:alert(1)//github.com/jana/proj/actions/runs/77/artifacts/5', url.replace('github.com', 'evil.example'), url.replace('https', 'http'), `${url}?x=1`]) assert.equal(at(from, text(to)), '', to); },
      description: (from) => assert.deepEqual(read([REPORT, OK], { repo: 'jana/proj', issue: { ...bot, number: 9, html_url: PULL, labels: [], body: text() } }, from).app, ''),
      mixed: (from) => assert.deepEqual([card(from, pair(SHA, SHA)), card(from, pair(B, SHA)), card(from, pair(SHA, B))], [[url, other], ['', other], [url, '']]), first: (from) => assert.equal(at(from, `${text()}\n${site}`), site) };
    for (const check of Object.values(refused)) check(CH);
    const swap = [['author', 'const c = comments.find((x) => byBot(x) && lines(x.body).startsWith(PREVIEW)), all', 'const c = comments.find((x) => lines(x.body).startsWith(PREVIEW)), all'], ['version', 'at = all.indexOf(`${mark}${sha} -->`)', 'at = all.findIndex((l) => l.startsWith(mark))'], ['project', " && url[2].toLowerCase() === String(repo || '').toLowerCase()", ''],
      ['address', '/\\]\\((https:\\/\\/github\\.com\\/([\\w.-]+\\/[\\w.-]+)\\/actions\\/runs\\/\\d{1,20}\\/artifacts\\/\\d{1,20})\\)/', '/\\]\\((.*?github\\.com\\/([\\w.-]+\\/[\\w.-]+)\\/.*?)\\)/'], ['description', 'savedOf(APP, comments,', 'savedOf(APP, [issue, ...comments],'], ['mixed', 'savedOf(APP, comments,', 'savedOf(COMPARE, comments,'], ['first', "part.app || savedOf(APP, comments, part.sha, o.repo)", 'savedOf(APP, comments, part.sha, o.repo) || part.app']];
    assert.deepEqual(swap.map(([name]) => name), Object.keys(refused), 'every case has its mutation');
    for (const [name, a, b] of swap) { if (name !== 'mixed') good(mutant('change', a, b)); await noticed(refused[name], 'change', a, b); }
    assert.equal(real('cs', '').includes(CH.APP), false); assert.equal(at(CH, real('cs', '')), '', 'an older comment without the mark'); assert.equal(at(CH, text(), bot, { repo: '' }), '', 'a project that is not known');
    const older = read([REPORT, OK, { ...bot, id: 6, body: real('cs', '') }], { repo: 'jana/proj' }), none = read([REPORT, OK], { repo: 'jana/proj' }); assert.deepEqual(older, none, 'the card of an older comment is the card without a link');
  });
  test('T185: what the reviewer could not verify: the rows of the table of this very review, in the three languages of a review, as plain text', () => {
    const table = (...rows) => ({ ...OK, body: `${OK.body}\n\nneověřeno mimo tabulku\n| Bod | Výsledek |\n|---|---|\n${rows.join('\n')}` }), of = (...rows) => read([REPORT, table(...rows)]).unproved;
    assert.deepEqual(of('| Hledání | ✅ ověřil jsem |', '| Tisk na **tiskárně** | ⚠️ „neověřeno“: vyzkouší člověk |', '| Print | not verified |', '| Druck | ⚠ nicht geprüft |', '| Slovo „neověřeno“ na stránce | ✅ ověřil jsem |'), ['Tisk na tiskárně', 'Print', 'Druck']);
    assert.deepEqual(of('| a \\| b | neověřeno |'), ['a / b']); assert.equal(of(`| ${'x'.repeat(900)} neověřeno |`.replace('x neověřeno', 'x | neověřeno'))[0].length, 200); assert.deepEqual(read([REPORT, OK]).unproved, []);
    assert.deepEqual(read([REPORT, table('| Staré | neověřeno |'), { ...OK, id: 9 }]).unproved, [], 'an older review says nothing about the newer one');
  });
  test('the person reads a question to try, without the number of the criterion, its mark or the verdict; old reviews too', () => {
    const table = (...rows) => ({ ...OK, body: `${OK.body}\n\n| Bod | Výsledek |\n|---|---|\n${rows.join('\n')}` }), of = (row) => read([REPORT, table(row)]).unproved[0];
    const ASK = 'zůstanou údaje po novém otevření appky?';
    for (const row of [`| 2c Vyplnění a uložení na záložce Nastavení (vyzkouší člověk) | ⚠️ neověřeno | ${ASK} |`, `| 2c Vyplnění a uložení (vyzkouší člověk) · neověřeno · ${ASK} | ⚠️ neověřeno |`, `| 3 | **neověřeno:** ${ASK} |`]) assert.equal(of(row), ASK, row);
    assert.equal(of('| 2c Vyplnění a uložení (vyzkouší člověk) | ⚠️ neověřeno |'), 'Vyplnění a uložení');
    const WHY = 'test chybí a mazání možná smaže i cizí záznamy';
    for (const row of [`| 2c Mazání záznamů | ⚠️ neověřeno: ${WHY} |`, `| Mazání záznamů, neověřeno: ${WHY} | ⚠️ neověřeno |`]) assert.equal(of(row), `Mazání záznamů: ${WHY}`, row);
    const both = 'Otevře se soubor v Excelu?\nexport spadl na snímku.';
    for (const row of ['| Export | ⚠️ neověřeno: export spadl na snímku. Otevře se soubor v Excelu? |', '| Export, neověřeno: export spadl na snímku. Otevře se soubor v Excelu? | ⚠️ neověřeno |']) assert.equal(of(row), both, row);
    const two = show(page(STEPS(PART({ unproved: [both] })))); assert.ok(two.includes('<li>Vyzkoušejte: Otevře se soubor v Excelu?<br><small class="hint">export spadl na snímku.</small></li>')); assert.equal(of('| 7 dní = 630 Kč | ⚠️ neověřeno |'), '7 dní = 630 Kč', 'a number that belongs to the sentence stays');
    const card = show(page(STEPS(PART({ unproved: [ASK] })))); assert.ok(card.includes(`<li>Vyzkoušejte: ${ASK}</li>`)); assert.ok(!card.includes('neověřeno'));
  });
  test('the whole first version of a new app says it is finished, not that a next step begins; a press that was refused is said right above the button', () => {
    const first = PART({ first: true, app: 'https://jana.github.io/proj/preview/pr-9/' });
    for (const l of LANGS) { const out = show(page(STEPS(first)), l); assert.ok(has(out, l, 'building.change.first.title') && has(out, l, 'building.change.first.lead') && !has(out, l, 'building.change.lead'), l); }
    for (const state of ['ready', 'checking', 'sensitive']) { const out = show(page(STEPS(PART({ state }), { note: 'changed' }))), at = out.indexOf(R.esc(cat.cs['building.change.changed'])); assert.ok(at > 0, state); assert.match(out.slice(at), /^[^<]*<\/p>(<p [^>]*id="plan-copy"[^>]*>[^<]*<\/p>)?<div class="row"><(button|a) /, state); }
  });
  test('T185: the mark at the beginning of the result decides, not a mark somewhere in the row; the heading of the table is no finding', async () => {
    const check = (from) => {
      const of = (...rows) => read([REPORT, { ...OK, body: `${OK.body}\n\n${rows.join('\n')}` }], {}, from).unproved, T = ['| Bod | Výsledek |', '|---|---|'];
      assert.deepEqual(of(...T, '| 1 Uložení | ⚠️ neověřeno: ✅ test existuje, ale nikde se nespouští |', '| 2 Tisk | **„neověřeno“**, předtím ❌ |'), ['Uložení: test existuje, ale nikde se nespouští', 'Tisk: předtím']);
      assert.deepEqual(of(...T, '| 1 | neověřeno | ✅ test ve zdroji |', '| 2 ✅ | je to neověřeno |'), ['test ve zdroji', 'je to']);
      assert.deepEqual(of(...T, '| Slovo „neověřeno“ | ✅ ověřil jsem |', '| „Neověřeno“ na stránce | **❌ nesedí** |', '| ✅ | Hledání | dřív neověřeno |'), []);
      for (const line of ['|---|---|', '| :--- | :-: |', '|-|-|']) assert.deepEqual(of('| Bod | Výsledek: ověřeno / neověřeno |', line, '| Tisk | ⚠️ neověřeno |'), ['Tisk'], line);
    };
    check(CH);
    await noticed(check, 'change', '!settled(cellsOf(l))', '!/[✅❌]/u.test(l)'); await noticed(check, 'change', ' && !settled(cellsOf(l))', '');
    await noticed(check, 'change', " && !/^\\s*\\|(?:\\s*:?-+:?\\s*\\|)+\\s*$/.test(all[i + 1] || '')", '');
  });
  test('a return is work for the repairing AI of a wizard project: its hourly task takes it, whatever the switches of the Dispatcher say', () => {
    const files = renderProfile({ repo: 'jana/proj', owner: 'jana', teamwainDir: '/opt/teamwain', language: 'cs', ref: 'v1', aiMode: 'chat-task' }), get = (p) => files.get(p)?.text ?? '';
    const hourly = get('.claude/routines/hodinova.md'), role = get('.claude/routines/opravar.md'), queue = hourly.slice(hourly.indexOf('2. **Opravář**'), hourly.indexOf('3. **Implementátor**')); assert.ok(role.length > 1000);
    for (const need of ['## RECENZE — oprav', 'od `jana`', '<!-- recenzent:<sha> -->']) assert.ok(queue.includes(need), need); assert.doesNotMatch(hourly + role, /opravar-sonnet|"enabled"/); assert.equal(JSON.parse(get('deploy/dispatch.json')).routines['opravar-sonnet'].enabled, false);
    const repair = JSON.parse(get('deploy/pr-repair.json')), back = say(5, CH.returnBody({ sha: SHA, lang: 0 }, 'Větší písmo'), { performed_via_github_app: { id: TEAMWAIN_APP_ID } });
    const { candidates } = opravarCandidates({ repo: 'jana/proj', issues: [], prs: [{ number: 9, head: { sha: SHA, repoFull: 'jana/proj' }, labels: [], body: 'Refs #6', title: 'x', files: ['a.js'], comments: [REPORT, OK, back] }] }, { repair, labels: { blocked: 'ship-blocked', hotfix: 'hotfix' }, wq: JSON.parse(get('deploy/work-queue.json')), actors: ['jana'] }); assert.deepEqual(candidates.map((c) => c.target), [9]);
  });
});

const PART = (over = {}) => ({ state: 'ready', number: 9, step: 6, sha: SHA, lang: 0, url: PULL, text: ['Nově je <b>hledání</b>.'], app: '', said: '', back: true, ...over });
const STEPS = (part, over = {}) => ({ at: 'review', why: '', change: PULL, part, list: [{ number: 6, title: 'Hledání <i>', text: 't', url: '', since: 0, state: 'review' }, { number: 7, title: 'Tisk', text: 't', url: '', since: 0, state: 'ready' }], ...over });
const page = (steps, plan = {}, look = { private: true }) => { const s = { ...M.initialState('cs'), screen: 'building', login: 'jana', handover: true, ai: { choice: 'claude', window: 'always' } }; Object.assign(s.project, { name: 'proj', finished: 'proj', lookup: { exists: true, ...look } }); s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: look.private ? '' : 'https://jana.github.io/proj/teamwain/' }; s.plan = { ...PL.fresh('proj'), at: 'done', number: 5, steps, ...plan }; return s; };
const show = (s, lang = 'cs', render = R) => render.render({ ...s, lang }, cat[lang], cfg), has = (html, lang, key) => html.includes(R.esc(cat[lang][key]));
const withChange = (change) => { const steps = mutant('steps', "'use strict';", "'use strict';", { change }), plan = mutant('plan', "'use strict';", "'use strict';", { steps }); return renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan, steps }) }); };

describe('the page', () => {
  test('a checked step: what is new, one main button, "I want something different" with one field; the words of the project are never markup', async () => {
    const check = (render) => { for (const l of LANGS) for (const look of [{ private: true }, { private: false }]) {
      const out = show(page(STEPS(PART({ app: 'https://jana.github.io/proj/preview/pr-9/' })), {}, look), l, render); for (const k of ['building.steps.ready.title', 'building.change.lead', 'building.change.app', 'building.plan.no', 'building.plan.how']) assert.ok(has(out, l, k), `${l} ${k}`);
      assert.equal(out.split('class="btn main').length, 2, l); assert.ok(out.includes(`data-action="change-yes">${R.esc(cat[l]['building.change.yes'])}<`)); assert.equal(out.split('<textarea').length, 2); assert.ok(out.includes('Nově je &lt;b&gt;hledání&lt;/b&gt;.') && !out.includes('<b>hledání') && out.includes('<h3>Hledání &lt;i&gt;</h3>')); assert.doesNotMatch(out, />building\.[a-z.]+</);
    } };
    check(R); await noticed(check, 'change', '`<p>${esc(l)}</p>`', '`<p>${l}</p>`', withChange);
  });
  test('T185: "before and after" and what was not verified stand above the button, three lines at most and how many there are; without them the card is as it was', async () => {
    const app = 'https://jana.github.io/proj/preview/pr-9/', compare = 'https://github.com/jana/proj/actions/runs/77/artifacts/5', plain = PART({ app }), full = PART({ app, compare, unproved: ['<i>a</i>', 'b', 'c', 'd'] });
    const check = (render) => { for (const l of LANGS) {
      const out = show(page(STEPS(full)), l, render), at = (x) => { const i = out.indexOf(x); assert.ok(i > 0, `${l} ${x}`); return i; }; assert.ok(at(`href="${app}"`) < at(`href="${compare}"`) && at(`href="${compare}"`) < at('id="change-unproved"') && at('id="change-unproved"') < at('data-action="change-yes"'), l);
      assert.ok(has(out, l, 'building.change.compare') && out.includes(R.esc(cat[l]['building.change.unproved'].replace('{count}', '4')))); assert.ok(out.includes(`<ul>${['<i>a</i>', 'b', 'c'].map((what) => `<li>${R.esc(cat[l]['building.change.try'].replace('{what}', () => what))}</li>`).join('')}</ul>`), l); assert.equal(out.split(`href="${app}"`).length, 2);
    } }; check(R); await noticed(check, 'change', "esc(tr('building.change.try', { what }))", "tr('building.change.try', { what })", withChange);
    const before = show(page(STEPS(plain))); assert.equal(show(page(STEPS(PART({ app, compare: '', unproved: [] })))), before); assert.ok(before.indexOf('change-yes') < before.indexOf(app) && !before.includes('change-unproved'));
    assert.ok(!show(page(STEPS(PART({ compare: 'javascript:alert(1)' })))).includes('javascript:')); for (const bad of [{ compare: 1 }, { unproved: 'x' }, { unproved: [1] }]) assert.equal(CH.valid(PART(bad)), false); assert.ok(CH.valid(plain) && CH.valid(full));
  });
  test('every state has its own words and only a checked one can be approved', async () => {
    const check = (render) => { for (const l of LANGS) for (const [state, title] of [['checking', 'building.change.checking'], ['fixing', 'building.change.fixing'], ['sent', 'building.change.sent'], ['sensitive', 'building.steps.ready.title'], ['help', 'building.steps.stuck.title']]) {
      const out = show(page(STEPS(PART({ state }))), l, render); assert.ok(has(out, l, title), `${l} ${state}`); assert.ok(!out.includes('change-yes') && !out.includes('change-send'), state); assert.equal(out.includes(`class="btn main" href="${PULL}"`), ['sensitive', 'help'].includes(state)); assert.equal(out.includes(`class="btn" href="${PULL}"`), ['checking', 'fixing'].includes(state), `${l} ${state}: the way to the change`); assert.doesNotMatch(out, />building\.[a-z.]+</);
    } };
    check(R); await noticed(check, 'change', "if (p.state !== 'ready') return", "if (p.state === 'x') return", withChange);
  });
  test('signed out when the building began (T157): the page offers the sign-in, because the finished step cannot show up by itself; signed in it does not', () => {
    const running = (over) => { const s = page({ ...STEPS(null), at: 'running' }); s.sessionOver = over; return s; };
    for (const l of LANGS) { const out = show(running(true), l); assert.ok(out.includes('class="btn" data-action="plan-look"') && has(out, l, 'project.expired.button'), l); assert.ok(!show(running(false), l).includes('data-action="plan-look"'), l); }
  });
  test('a no of the project, its silence, a version changed meanwhile, both repairs used up, an ended sign-in: said, with the way on', () => {
    for (const l of LANGS) {
      const no = show(page(STEPS(PART({ said: '<u>Testy</u> neprošly.' }))), l); assert.ok(no.includes(R.esc(cat[l]['building.change.no'].replace('{text}', '<u>Testy</u> neprošly.'))) && no.includes(PULL) && no.includes('change-yes'), l);
      assert.ok(has(show(page(STEPS(PART({ silent: true }))), l), l, 'building.change.silent')); assert.ok(has(show(page(STEPS(PART(), { note: 'changed' })), l), l, 'building.change.changed'));
      const used = show(page(STEPS(PART({ back: false }))), l); assert.ok(has(used, l, 'building.change.elsewhere') && !used.includes('<textarea') && used.includes(PULL));
      const out = show(page(STEPS(PART()), { said: 'signin', want: 'Větší písmo' }), l); assert.ok(out.includes('data-action="plan-look"') && !out.includes('change-yes') && has(out, l, 'building.plan.copyFirst') && out.includes('Větší písmo</textarea>'), l);
    }
    assert.ok(!show(page(STEPS(PART({ url: 'javascript:alert(1)', state: 'help' })))).includes('javascript:'));
  });
});

const running = [];
afterEach(() => { for (const p of running.splice(0)) p.stop(); });
function glue(answers, answer = async () => ({ part: PART({ state: 'sent' }) }), { from = PL, everyMs = 1e6 } = {}) {
  const seen = { asked: 0, sent: [], signed: true }, state = page(null), on = {}; state.plan = PL.fresh(); const DONE = (steps) => ({ state: 'done', number: 5, url: '', steps });
  const p = from.create({ state, api: () => ({ plan: async () => { seen.asked += 1; return DONE(structuredClone(answers.length > 1 ? answers.shift() : answers[0])); }, answerChange: async (ref, body) => { seen.sent.push(body); return answer(); } }), ref: () => 'proj', paint: () => {}, signedIn: () => seen.signed, signedOut: () => { seen.signed = false; }, login: () => {}, visible: () => true, everyMs });
  running.push(p); p.attach({ addEventListener: (k, fn) => { on[k] = fn; } }); const type = (value) => on.input({ target: { id: 'change-note', value, getAttribute: () => null } }); return { p, state, seen, type };
}
const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.ok(ok()); };

describe('looking and pressing', () => {
  test('nothing is sent without a press, two taps are one, and exactly what was shown is approved', async () => {
    const g = glue([STEPS(PART())]); await g.p.look(); await g.p.look(); assert.deepEqual(g.seen.sent, []); await Promise.all([g.p.actions['change-yes'](), g.p.answer(true), g.p.answer(true)]); assert.deepEqual(g.seen.sent, [{ shown: PART(), note: '' }]); await until(() => g.state.plan.steps.part.state === 'sent');
    for (const state of ['checking', 'fixing', 'sent', 'help', 'sensitive']) { const h = glue([STEPS(PART({ state }))]); await h.p.look(); await h.p.answer(true); assert.deepEqual(h.seen.sent, [], state); }
  });
  test('after the approval the page looks sooner; "approved" is said only once the project has finished the step', async () => {
    const merged = STEPS(null, { at: 'ready' }); merged.list[0].state = 'done'; const open = STEPS(null, { at: 'ready' }); open.list[0].state = 'running';
    const check = async (from) => { const g = glue([STEPS(PART()), STEPS(PART({ state: 'sent' })), merged, merged], undefined, { from, everyMs: 5 }); await g.p.look(); await g.p.answer(true); assert.ok(!g.state.plan.steps.passed); await until(() => g.state.plan.steps.at === 'ready'); assert.equal(PL.lead(g.state), 'building.change.passed'); await g.p.look(); assert.equal(PL.lead(g.state), 'building.change.passed'); };
    await check(PL); await noticed(check, 'plan', 'if (passed(was, now)) return Object.assign({}, now, { passed: true });', '');
    const never = glue([STEPS(PART()), open]); await never.p.look(); await never.p.answer(true); await never.p.look(); assert.equal(PL.lead(never.state), 'building.steps.queued'); const other = glue([STEPS(PART()), merged]); await other.p.look(); await other.p.look(); assert.equal(PL.lead(other.state), 'building.steps.queued', 'merged elsewhere: not our word');
  });
  test('what should be different: an empty word is not sent, what is written outlives a look and is gone once it was sent', async () => {
    globalThis.document = { getElementById: () => null }; try {
      const g = glue([STEPS(PART()), STEPS(PART({ said: 'Ne.' }))], async () => ({ part: PART({ state: 'fixing' }) })); await g.p.look(); await g.p.answer(false); assert.deepEqual(g.seen.sent, []); g.type('  Větší písmo '); await g.p.look(); assert.equal(g.state.plan.want, '  Větší písmo '); await g.p.answer(false); assert.deepEqual([g.seen.sent[0].note, g.state.plan.want, g.state.plan.steps.part.state], ['Větší písmo', '', 'fixing']);
    } finally { delete globalThis.document; }
  });
  test('it changed meanwhile, it failed, the sign-in ended: the new one is shown or what is written stays', async () => {
    const g = glue([STEPS(PART())], async () => ({ part: PART({ sha: 'b'.repeat(40) }), note: 'changed' })); await g.p.look(); g.type('Něco'); await g.p.answer(false); assert.deepEqual([g.state.plan.steps.note, g.state.plan.steps.part.sha, g.state.plan.want], ['changed', 'b'.repeat(40), 'Něco']);
    for (const [status, said] of [[0, 'failed'], [401, 'signin'], [404, 'gone']]) { const h = glue([STEPS(PART())], async () => { throw Object.assign(new Error('x'), { status }); }); await h.p.look(); h.type('Něco'); await h.p.answer(false); assert.deepEqual([h.state.plan.said, h.state.plan.busy, h.state.plan.want, h.state.plan.steps.part.state], [said, false, 'Něco', 'ready']); }
  });
  test('T215: an approval never throws away what is written: the page says so, and approves once the text is gone', async () => {
    const check = async (from) => { const g = glue([STEPS(PART())], undefined, { from }); await g.p.look(); g.type(' Větší písmo '); await g.p.answer(true); assert.deepEqual([g.seen.sent, g.state.plan.said, g.state.plan.wantOpen, g.state.plan.want, g.state.plan.busy], [[], 'unsent', true, ' Větší písmo ', false]); g.type('  '); await g.p.answer(true); assert.deepEqual([g.seen.sent.length, g.seen.sent[0].note, g.state.plan.said], [1, '', '']); };
    await check(PL); await noticed(check, 'plan', "if (agree && s.want.trim()) { set({ said: 'unsent', wantOpen: true }); return Promise.resolve(); }", '');
    const later = async (from) => { const g = glue([STEPS(PART()), STEPS(PART({ said: 'Ne.' })), STEPS(PART({ back: false }))], undefined, { from }); await g.p.look(); g.type('Něco'); await g.p.answer(true); await g.p.look(); assert.equal(g.state.plan.said, 'unsent'); return g; };
    const g = await later(PL); await noticed(later, 'plan', "was.said === 'unsent' && was.want.trim() && next.steps.part.state === 'ready' ? { said: 'unsent' } : {}", '{}');
    await g.p.look(); assert.equal(g.state.plan.steps.part.back, false); const left = (render) => { const out = show(g.state, 'cs', render); assert.ok(/<textarea id="change-note"[^>]*>Něco</.test(out) && !out.includes('change-send') && out.includes('data-action="change-yes"')); }; left(R); await noticed(left, 'change', "p.back || String(o.want || '').trim() ? `<details", 'p.back ? `<details', withChange); const out = async (render) => assert.ok(has(show(page(STEPS(PART({ back: false })), { said: 'signin', want: 'Něco' }), 'cs', render), 'cs', 'building.plan.copyFirst'), 'T219: also then the sign-in takes the text away'); await out(R); await noticed(out, 'change', "o.again && (p.back || String(o.want || '').trim())", 'o.again && p.back', withChange);
    const elsewhere = async (from) => { const h = glue([STEPS(PART()), STEPS(PART({ state: 'sent' }))], undefined, { from }); await h.p.look(); h.type('Něco'); await h.p.answer(true); await h.p.look(); assert.equal(h.state.plan.said, '', 'T219: approved elsewhere meanwhile: there is no field to send or to clear'); }; await elsewhere(PL); await noticed(elsewhere, 'plan', " && next.steps.part.state === 'ready' ? { said", ' ? { said');
    g.type(''); await g.p.answer(true); assert.equal(g.seen.sent.length, 1, 'no more returns from here: the text can still be deleted, and then the approval goes');
    for (const l of LANGS) { const out = show(page(STEPS(PART()), { said: 'unsent', want: 'x', wantOpen: true }), l); assert.ok(has(out, l, 'building.plan.unsent') && out.includes('data-action="change-yes"') && /id="change-no" open/.test(out), l); }
  });
  test('T215: a look that could not read the step keeps what is written; a change that is really gone, or another one, does not', async () => {
    const blind = [STEPS(null), STEPS(null, { at: 'waiting' }), STEPS(null, { at: 'stuck' }), STEPS(null, { at: 'unsure', list: [] })], keeps = async (from) => { for (const b of blind) { const g = glue([STEPS(PART()), b], undefined, { from }); await g.p.look(); g.type('Něco'); await g.p.look(); assert.deepEqual([g.state.plan.want, g.state.plan.steps.part && g.state.plan.steps.part.number], ['Něco', 9]); await g.p.look(true); assert.deepEqual([g.state.plan.want, g.state.plan.busy, g.state.plan.said], ['Něco', false, 'failed']); } };
    await keeps(PL); await noticed(keeps, 'plan', 'if (unread(was, at, steps))', 'if (false)'); await noticed(keeps, 'plan', ' || noPart(steps, p.step))', " || (steps.at === 'review' && noPart(steps, p.step)))");
    const quiet = glue([STEPS(PART()), STEPS(null)]); await quiet.p.look(); await quiet.p.look(); assert.equal(quiet.state.plan.steps.part, null, 'nothing is written: the page shows what it knows');
    const other = glue([STEPS(PART()), STEPS(PART({ number: 10 }))]); await other.p.look(); other.type('Něco'); await other.p.look(); assert.deepEqual([other.state.plan.want, other.state.plan.steps.part.number], ['', 10]);
    const gone = async (from) => { const g = glue([STEPS(PART()), STEPS(null)], async () => { throw Object.assign(new Error('x'), { code: 'plan-changed' }); }, { from }); await g.p.look(); g.type('Něco'); await g.p.answer(false); await until(() => g.state.plan.steps.part === null); assert.equal(g.state.plan.busy, false); };
    await gone(PL); await noticed(gone, 'plan', '!was.moved && ', '');
  });
  test('T215: merged, and the step not marked yet: the page does not ask for the approval again', async () => {
    const merged = STEPS(null, { at: 'ready' }); merged.list[0].state = 'done';
    const check = async (from) => { const g = glue([STEPS(PART()), STEPS(null), STEPS(null), merged], undefined, { from }); await g.p.look(); await g.p.answer(true); await g.p.look(); await g.p.look(); assert.equal(g.state.plan.steps.part && g.state.plan.steps.part.state, 'sent'); await g.p.look(); assert.equal(PL.lead(g.state), 'building.change.passed'); };
    await check(PL); await noticed(check, 'plan', "if (onItsWay(was, now)) return Object.assign({}, now, { at: 'review', part: was.part });", '');
    const beside = glue([STEPS(PART()), STEPS(null, { at: 'waiting' })]); await beside.p.look(); await beside.p.answer(true); await beside.p.look(); assert.deepEqual([beside.state.plan.steps.at, beside.state.plan.steps.part.state], ['review', 'sent'], 'also when another step waits');
    const ends = async (from) => { const g = glue([STEPS(PART()), STEPS(null)], undefined, { from, everyMs: 5 }); await g.p.look(); await g.p.answer(true); await until(() => g.seen.asked > 60); assert.equal(g.state.plan.steps.part, null); }; // it is not said for ever: when the project does not finish the step, the way to GitHub is back
    await ends(PL); await noticed(ends, 'plan', '&& soons < SOON_LOOKS && noPart', '&& noPart');
    const next = glue([STEPS(PART()), STEPS(PART({ number: 11, step: 7 }))]); await next.p.look(); await next.p.answer(true); await next.p.look(); assert.equal(next.state.plan.steps.part.number, 11, 'another finished step is shown at once');
  });
});
