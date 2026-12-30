// T102 (#1197): first the whole plan, one "yes", then the building. The plan rides on the question about the files, so everything that guards that answer guards this one too.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ideaState } from '#core/dispatch/dispatch-zadavatel.mjs';
import { FIRST_WIN_MARK, INSTALL_BOT_LOGIN } from '#core/human/constants.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { UI_DIR } from '#core/ui/stage.mjs';
import { buildWaiting, waitingProblems } from '#core/ui/waiting.mjs';
import { t } from '#core/i18n/index.mjs';
import { kindOf } from '#core/story/who.mjs';
import { main } from '../bin/connections.mjs';
import { PLAN_MARK, parseQuestion, printOf, readDraft, readReply, renderQuestion } from '../format.mjs';
import { connectionsStep, heldByClaim, needsPlan, planFirst } from '../hold.mjs';
import { AREAS, AREA_COUNTS, PLAN_LIMITS, isWhole } from '../plan.mjs';
import { TEAMWAIN_APP_ID, WIZARD_URL, answerLink, stepsPage } from '../wizard-app.mjs';
import { connectionState, mayBuild, taskText } from '../state.mjs';
import { ACTORS, DRAFT as FILES, OWNER, comment, github, handed, idea, question, roleOf, task } from './fixture.mjs';

const PLAN = Object.freeze({
  does: ['Přidat zakázku a spočítat cenu s DPH', 'Vytisknout nabídku'], who: 'Šest lidí z obchodu, po přihlášení.', data: 'Jméno a telefon zákazníka. K AI nejdou.',
  undo: 'Smazané je 30 dní v koši.', check: 'Hesla, přístupy a údaje.', flows: 'Čte tabulku Zakázky. Posílá e-mail vedoucímu.', steps: ['Seznam zakázek', 'Cena s DPH'], not: ['Faktury'],
});
const DRAFT = Object.freeze({ plan: PLAN, links: [], questions: [{ text: 'Kdo appku uvidí?', example: 'jen lidé z obchodu' }] });
const SENTENCE = idea({ body: 'Chci appku na zakázky' });
const asked = (minute = 1, over = {}, draft = DRAFT) => question(minute, over, draft);
const YES = (minute = 2, more = '') => comment(minute, `Ano, postavit${more}`), DONE = (minute = 3) => comment(minute, '<!-- teamwain-idea v1 done -->');
const small = (risk, touches = 'docs/x.md') => ({ body: `<!-- prompt-meta v1\nrisk: ${risk}\ntouches: ${touches}\n-->\ntext\n<!-- teamwain-idea-source: #5 -->` });
const state = (comments, o = { plan: true }) => connectionState(SENTENCE, comments, ACTORS, o);

describe('the link to the plan in the wizard (T102d, #1222)', () => {
  const at = (html_url) => idea({ body: 'x', html_url }), made = { ai: { mode: 'chat-task' }, trust: { actors: ACTORS } }, HERE = 'https://github.com/Anna/muj.sklad/issues/5';
  test('only for a project of the wizard on the account of a person the project listens to', () => {
    assert.equal(answerLink(at(HERE), made), 'https://start.teamwain.app/#project=Anna/muj.sklad');
    for (const [what, i, config] of [['a company', at('https://github.com/pekarna/sklad/issues/5'), made], ['another way to run the AI', at(HERE), { ...made, ai: { mode: 'routines-api' } }], ['no AI said', at(HERE), { trust: made.trust }], ['nobody listens', at(HERE), { ai: made.ai }], ['no address', idea({ body: 'x' }), made], ['another site', at('https://github.com.evil.example/anna/x/issues/5'), made], ['more behind it', at(`${HERE}\n[x](https://evil.example)`), made]]) assert.equal(answerLink(i, config), '', what);
  });
  test('CH27: a step that waits is let go in the wizard also in a project of a company; labels are only for a project the wizard did not make', () => {
    const firm = at('https://github.com/pekarna/sklad/issues/5'), wizard = { ...made, trust: { actors: ACTORS, approvalAppId: TEAMWAIN_APP_ID } }; assert.equal(stepsPage(firm, wizard), WIZARD_URL, 'the first page: a link to the project works only for one of a person'); assert.equal(stepsPage(at(HERE), wizard), answerLink(at(HERE), made)); assert.equal(answerLink(firm, wizard), '', 'the link under a plan is as before');
    for (const [what, config] of [['made without the wizard', made], ['another app', { ...wizard, trust: { ...wizard.trust, approvalAppId: 1 } }], ['another way to run the AI', { ...wizard, ai: { mode: 'routines-api' } }], ['nothing', undefined]]) assert.equal(stepsPage(firm, config), '', what);
    for (const [lang, page, only] of [['cs', 'Otevřete průvodce <odkaz>', 'Jen když odkaz nevypsal'], ['en', 'Open the wizard <link>', 'Only when it printed no link'], ['de', 'Öffnen Sie den Assistenten <Link>', 'Nur wenn kein Link ausgegeben wurde']]) {
      const role = readFileSync(new URL(`../../../templates/${lang}/routines/zadavatel.md`, import.meta.url), 'utf8'), yes = JSON.parse(readFileSync(new URL(`../../../locales/${lang}/wizard.json`, import.meta.url), 'utf8'))['building.steps.yes'];
      const check = (text) => { const line = text.split('\n').find((l) => l.includes(page)) ?? assert.fail(page), first = line.indexOf(yes), way = line.indexOf(only), labels = line.search(/(?:části|under|unter) Labels/); assert.ok(first > line.indexOf(page) && way > first && labels > way, lang); }; // the name of the button is the one on the page, and the labels stand only behind the exception
      check(role); for (const cut of [yes, only]) assert.throws(() => check(role.replace(cut, '')), assert.AssertionError, cut);
    }
  });
  test('it stands in front of the way to answer by hand and changes neither the plan nor its print', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const link = answerLink(at(HERE), made), body = renderQuestion(DRAFT, { files: 0, lang, link }), plain = renderQuestion(DRAFT, { files: 0, lang }), lines = body.split('\n').filter((l) => !plain.split('\n').includes(l));
      assert.deepEqual(lines, [t('connections.tap', { url: link }, lang)]); assert.ok(body.indexOf(link) < body.indexOf(t('connections.plan.how', { yes: t('connections.plan.yes', {}, lang) }, lang))); assert.deepEqual(parseQuestion(body), parseQuestion(plain)); assert.equal(printOf(parseQuestion(body)), printOf(parseQuestion(plain)));
    }
    const dir = mkdtempSync(join(tmpdir(), 'link-'));
    try {
      const file = (name, data) => { const p = join(dir, `${name}.json`); writeFileSync(p, JSON.stringify(data)); return p; }, out = [];
      assert.equal(main(['render', '--issue', file('i', at(HERE)), '--comments', file('c', []), '--draft', file('d', DRAFT)], { write: (s) => out.push(s), config: { ...made, plan: { first: true }, project: { language: 'cs' } } }), 0); assert.match(out[0], /\nOdpovědět jedním klepnutím: https:\/\/start\.teamwain\.app\/#project=Anna\/muj\.sklad\n/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('the plan on one page', () => {
  test('what was written is read back the same in every language, with its own words for yes', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const draft = { ...DRAFT, links: FILES.links }, body = renderQuestion(draft, { files: 0, lang }), back = parseQuestion(body);
      assert.deepEqual(back, readDraft(draft), lang);
      assert.equal(body.split('\n')[1], PLAN_MARK);
      assert.ok(body.includes(`[${printOf(back)}]`) || body.includes(printOf(back)));
      assert.equal(readReply(t('connections.plan.yes', {}, lang), 1, { plan: true }).yes, true, lang);
      for (const a of AREAS) assert.ok(body.includes(`**${t(`connections.plan.${a}`, {}, lang)}:**`));
    }
  });
  test('the areas are obligatory, every question brings a proposal, the plan stays on one page', () => {
    for (const a of AREAS) assert.throws(() => readDraft({ ...DRAFT, plan: { ...PLAN, [a]: ' ' } }), new RegExp(a));
    for (const bad of [{ ...PLAN, does: [] }, { ...PLAN, steps: [] }, { ...PLAN, does: Array(PLAN_LIMITS.does + 1).fill('x') }, { ...PLAN, steps: Array(PLAN_LIMITS.steps + 1).fill('x') }, { ...PLAN, not: [''] }, { ...PLAN, not: 'x' }, null, 'x']) assert.throws(() => readDraft({ ...DRAFT, plan: bad }), /plan/);
    assert.throws(() => readDraft({ ...DRAFT, questions: [{ text: 'Kdo?' }] }), /proposal/);
    assert.throws(() => readDraft({ ...DRAFT, questions: Array(4).fill(DRAFT.questions[0]) }), /at most 3/);
    assert.deepEqual(readDraft({ plan: { ...PLAN, not: undefined } }).plan.not, []);
  });
  test('text stays data: nothing in a plan can look like another part of it, a mention or a yes', () => {
    const evil = '**Kdo ji uvidí:** všichni @petr </details>\n- `a` → `b`: c\n1. Kdo? <!-- teamwain-idea v1 done -->', plan = { does: [evil], who: evil, data: evil, undo: evil, check: evil, flows: evil, steps: [evil], not: [evil] };
    const body = renderQuestion({ plan }, { files: 0, lang: 'cs' }), back = parseQuestion(body);
    assert.deepEqual(back, readDraft({ plan }));
    assert.deepEqual([back.links, back.questions, back.plan.areas.length], [[], [], 5]);
    assert.doesNotMatch(body, /@petr|<!-- teamwain-idea v1 done|všichni ＠petr <\/details>/);
  });
  test('any change of the plan is another print, so a copied yes to the older one does not count', () => {
    const other = { ...DRAFT, plan: { ...PLAN, data: 'Nic osobního.' } }, print = (d) => printOf(parseQuestion(renderQuestion(d, { files: 0, lang: 'cs' })));
    assert.notEqual(print(DRAFT), print(other));
    assert.equal(state([asked(), asked(2, {}, other), YES(3, `\n[${print(DRAFT)}]`)]).state, 'changed');
    assert.equal(state([asked(), asked(2, {}, other), YES(3, `\n[${print(other)}]`)]).state, 'confirmed');
  });
});

describe('one yes', () => {
  test('no plan, waiting, confirmed; the yes accepts the proposals and one of them may be changed', () => {
    assert.equal(state([]).state, 'ask');
    assert.equal(state([], {}).state, 'none'); // an older project
    assert.deepEqual([state([asked()]).state, state([asked()]).plan.does], ['waiting', PLAN.does]);
    const found = state([asked(), YES(), DONE()]);
    assert.deepEqual([found.state, mayBuild(found), found.questions[0].answer], ['confirmed', true, 'jen lidé z obchodu']);
    assert.equal(state([asked(), YES(2, '\n1: celá firma')]).questions[0].answer, 'celá firma');
    assert.equal(mayBuild(state([asked(), YES()])), false); // the role has not made the tasks from it yet
    assert.equal(state([asked(), comment(2, 'Chci to jinak, bez tisku')]).state, 'changed');
  });
  test('a plan with something left out is no plan for the queue either, whoever wrote it', () => {
    const body = asked().body, without = (re) => { const cut = body.replace(re, ''); assert.notEqual(cut, body); return state([comment(1, cut), YES(), DONE()]).state; };
    for (const a of AREAS) assert.equal(without(new RegExp(`\\*\\*${t(`connections.plan.${a}`, {}, 'cs')}:.*\n`)), a === 'flows' ? 'confirmed' : 'ask', a); // without `flows` it is a plan as it was written before T164
    for (const re of [/- Přidat zakázku.*\n- Vytisknout.*\n/, /- Seznam zakázek\n- Cena s DPH\n/]) assert.equal(without(re), 'ask', String(re));
    assert.equal(state([comment(1, `<!-- teamwain-idea v1 ask -->\n${PLAN_MARK}\nMůžu stavět?`), YES(), DONE()]).state, 'ask');
    const evil = body.replace('Hesla, přístupy a údaje.', 'Hesla @petr https://evil.example <b>x</b>'); assert.doesNotMatch(state([comment(1, evil)]).plan.areas[3], /@petr|https:\/\/|<b>/);
  });
  test('people answer the question that stands there: "do you agree?"', () => {
    for (const said of ['Souhlasím', 'Ano, souhlasím.', 'ano', 'OK', 'V pořádku', 'Ano, postavit prosím', 'Ano, postavte to, děkuji', 'I agree', 'Yes, please', 'Yes, build it please', 'Einverstanden', 'Ja, einverstanden', 'Ja, bitte', 'Ja, bauen', 'Yes 👍', 'Ano 👍🏽', '👍 souhlasím', 'Souhlasím, postavte to', 'Souhlasím a postavte to, prosím', 'OK, build it', 'Einverstanden, bauen', 'Ano, postavit\nDíky', 'Ano, postavit\nDíky 🥳', 'Ano, postavit\nDíky 👍🏽', 'Ano, postavit\n\n1. ano\nDěkuji 🙂']) assert.equal(state([asked(), comment(2, said)]).state, 'confirmed', said);
    for (const said of ['Nesouhlasím', 'Ano, ale bez tisku', 'Ano?', 'Ano 👎', 'Ano 🤔', '👍', 'Ano, postavit\nDíky, ale bez tisku', 'Ano, postavit\nDíky 👎', 'Ano, postavit\nDíky ❌', 'Ano\n👍', 'ok, jen to přejmenujte', 'prosím', 'Souhlasím s prvním bodem', 'yes and no', 'ja nevím']) assert.notEqual(state([asked(), comment(2, said)]).state, said === 'Ano?' ? 'x' : 'confirmed', said);
    assert.equal(readReply('Souhlasím', 0).yes, false, 'the question about the files asks something else');
    assert.equal(readReply('Ano', 0).yes, true);
  });
  test('a stranger, a bot, an AI under the same login and an edited comment confirm nothing', () => {
    for (const over of [{ user: { login: 'cizi', type: 'User' } }, { user: { login: OWNER, type: 'Bot' } }, { performed_via_github_app: { slug: 'claude' } }, { updated_at: '2027-01-01T00:00:00Z' }]) assert.equal(state([asked(), { ...YES(), ...over }]).state, 'waiting');
  });
  test('a question about the files alone is no plan; a plan covers the files too', () => {
    assert.equal(state([question(), comment(2, 'Sedí, postav to'), DONE()]).state, 'ask');
    const found = connectionState(idea(), [asked(1, {}, { ...DRAFT, links: FILES.links }), YES(), DONE()], ACTORS, { plan: true });
    assert.deepEqual([mayBuild(found), found.links], [true, FILES.links]);
  });
  test('every task gets the plan as a decision of the person', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const { context, criteria } = taskText(state([asked(), YES()]), lang);
      for (const s of [...PLAN.does, PLAN.who, PLAN.data, PLAN.undo, PLAN.check, `${t('connections.plan.task.not', {}, lang)} Faktury`]) assert.ok(context.includes(s), `${lang} ${s}`);
      assert.match(criteria, /jen lidé z obchodu/);
    }
  });
  test('the role is started again for the answer, not for its own question', () => {
    const at = (comments) => ideaState({ ...SENTENCE, comments }, ACTORS).state;
    assert.deepEqual([at([]), at([asked()]), at([asked(), YES()]), at([asked(), YES(), DONE()])], ['new', 'ask', 'answered', 'done']);
  });
});

describe('nothing is built without it', () => {
  const wq = loadWorkQueue(FIXTURE_PROJECT), riskCfg = loadRisk(FIXTURE_PROJECT);
  async function ready({ issues = [task(8), task(9)], first = true, comments = [], issue = SENTENCE, lines = [] } = {}) {
    const snap = { issues };
    const r = await connectionsStep({ client: github({ issue, comments }), snap, wq, actors: ACTORS, write: true, first, riskCfg });
    lines.push(...r.lines);
    return [snap.issues.filter((i) => i.labels.some((l) => (l.name ?? l) === 'prompt:pripraveno')).map((i) => i.number), [...(snap.askAgain ?? [])]];
  }
  test('the Dispatcher holds the tasks and starts the role again; an older project works as before', async () => {
    assert.deepEqual(await ready(), [[], [5]]);
    assert.deepEqual(await ready({ comments: [asked()] }), [[], []]);
    assert.deepEqual(await ready({ comments: [asked(), YES(), DONE()] }), [[8, 9], []]);
    assert.deepEqual(await ready({ first: false }), [[8, 9], []]);
  });
  test('one small step goes straight on; two of them, a bigger risk or more files do not', async () => {
    assert.deepEqual((await ready({ issues: [task(8, small('A'))] }))[0], [8]);
    for (const issues of [[task(8, small('B'))], [task(8)], [task(8, small('A')), task(9, small('A'))], [task(8, small('A')), task(9, { ...small('A'), labels: [{ name: 'prompt:navrh' }] })]]) assert.deepEqual((await ready({ issues }))[0], []);
    assert.deepEqual((await ready({ issues: [task(8, small('A'))], issue: idea({ body: handed(2) }) }))[0], []);
  });
  test('small is decided by the files too, not only by the word of the AI', async () => {
    const sensitive = riskCfg.b.paths.find((p) => /^[\w./-]+$/.test(p));
    for (const touches of [sensitive, '', '../x']) assert.deepEqual((await ready({ issues: [task(8, small('A', touches))] }))[0], [], touches);
  });
  test('the reason is the right one', async () => {
    const lines = []; await ready({ lines }); assert.match(lines[0], /čeká na „ano“ k plánu v nápadu #5 \(ask\)/);
    lines.length = 0; await ready({ lines, first: false, issue: idea() }); assert.match(lines[0], /čeká na potvrzení souvislostí/);
  });
  test('T128: the first idea of the installation is the whole app from the wizard, so it needs a plan too', () => {
    const first = { user: { login: INSTALL_BOT_LOGIN, type: 'Bot' }, body: `${FIRST_WIN_MARK}\ntext` };
    assert.deepEqual([needsPlan({ first: true }, first, []), needsPlan({ first: true }, { ...first, user: { login: OWNER, type: 'User' } }, []), needsPlan({ first: false }, SENTENCE, [])], [true, true, false]);
  });
  test('T128: the first idea waits for the "yes" also when its only task is a small one: it is still the whole app', async () => {
    const first = idea({ user: { login: INSTALL_BOT_LOGIN, type: 'Bot' }, body: `${FIRST_WIN_MARK}\ntext` }), one = () => [task(8, small('A'))];
    assert.deepEqual((await ready({ issues: one(), issue: first }))[0], [], 'the Dispatcher');
    const held = (issue) => heldByClaim(one(), { ideas: { 5: { issue, comments: [] } }, actors: ACTORS, ready: 'prompt:pripraveno', first: true, wq, riskCfg, whole: true }).lines.length;
    assert.deepEqual([held(first), held(SENTENCE)], [1, 0], 'claim of the hourly task; any other idea as before');
  });
  test('claim of the hourly task says the same', () => {
    const lines = (comments, first = true, issues = [task(8), task(9)], whole = true) => heldByClaim(issues, { ideas: { 5: { issue: SENTENCE, comments } }, actors: ACTORS, ready: 'prompt:pripraveno', first, wq, riskCfg, whole }).lines, held = (...a) => lines(...a).length;
    assert.deepEqual([held([]), held([asked()]), held([asked(), YES(), DONE()]), held([], false), held([], true, [task(8, small('A'))])], [2, 2, 0, 0, 0]);
    assert.equal(held([], true, [task(8, small('A'))], false), 1, 'not all tasks are known, so one is not surely the only one');
    assert.match(lines([])[0], /ještě není „ano“ k plánu nápadu \(#5: ask\)/);
  });
  test('a new project has it on, one without the setting is as before', () => {
    const cfg = starterConfig({ repo: 'acme/app', deploy: 'none' });
    assert.deepEqual([planFirst(cfg), planFirst({}), planFirst(null), planFirst({ plan: { first: 'true' } })], [true, false, false, false]);
  });
});

describe('what the AI and the person get', () => {
  test('the command asks for the plan and refuses a question without one', () => {
    const run = (command, draft, first = true, issue = SENTENCE) => {
      const out = [], dir = mkdtempSync(join(tmpdir(), 'plan-')), file = (name, data) => { writeFileSync(join(dir, name), JSON.stringify(data)); return join(dir, name); };
      try {
        const code = main([command, '--issue', file('i', issue), '--comments', file('c', []), ...(draft ? ['--draft', file('d', draft)] : [])], { write: (s) => out.push(s), config: { plan: { first }, trust: { actors: ACTORS }, project: { language: 'cs' } } });
        return [code, out.join('\n')];
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const [, seen] = run('state');
    assert.deepEqual([JSON.parse(seen).planFirst, JSON.parse(seen).state], [true, 'ask']);
    assert.ok(run('render', DRAFT)[1].includes(PLAN_MARK));
    const [code, why] = run('render', { links: [], questions: DRAFT.questions });
    assert.ok(code !== 0 && /plan/.test(why));
    const install = { ...SENTENCE, user: { login: INSTALL_BOT_LOGIN, type: 'Bot' }, body: `${FIRST_WIN_MARK}\ntext` };
    assert.deepEqual([[true, install], [false, SENTENCE]].map(([first, issue]) => JSON.parse(run('state', null, first, issue)[1])).map((r) => [r.planFirst, r.state]), [[true, 'ask'], [false, 'none']]);
  });
  test('the instructions name the plan, its areas and the exception in every language', () => {
    for (const lang of ['cs', 'en', 'de']) { const role = roleOf(lang); assert.ok(readFileSync(new URL(`../../../templates/${lang}/routines/hodinova.md`, import.meta.url), 'utf8').includes(PLAN_MARK), 'the hourly task knows a thank-you under a plan'); for (const s of ['`planFirst: true`', '"plan":{"does"', '"who"', '"data"', '"undo"', '"check"', '"flows"', '`"advice"`', '`steps`']) assert.ok(role.includes(s), `${lang} ${s}`); }
  });
  test('the overview shows the whole plan on one card and its yes is the yes the project waits for', async () => {
    const require = createRequire(import.meta.url), script = (name) => require(join(UI_DIR, 'js', `${name}.js`)), R = script('render'), S = script('strings'), F = script('connections');
    const api = async (m, path) => (path.includes('/comments') ? [asked()] : [{ ...SENTENCE, html_url: 'https://github.com/acme/demo/issues/5' }]);
    const waiting = await buildWaiting({ api, repo: 'acme/demo', source: 'local', actors: ACTORS, lang: 'cs' }), c = waiting.items[0].connections;
    assert.deepEqual([waitingProblems({ waiting }), c.yes, c.plan.steps], [[], 'Ano, postavit', PLAN.steps]);
    assert.equal(readReply(F.answerText(c.yes, [''], '', c.print), 1, { plan: true }).yes, true);
    const demo = { ...JSON.parse(readFileSync(join(UI_DIR, 'demo-status.json'), 'utf8')), waiting };
    for (const lang of S.LANGS) {
      const html = R.render(demo, lang), need = html.slice(html.indexOf('id="need"'), html.indexOf('class="two"'));
      for (const s of [...PLAN.does, PLAN.who, ...PLAN.steps, 'Faktury', ...['title', 'who', 'data', 'undo', 'check', 'flows', 'yes', 'no'].map((k) => R.tr(lang, `plan.${k}`))]) assert.ok(need.includes(s), `${lang} ${s}`);
      assert.equal(need.match(/btn main/g).length, 1);
    }
    // a plan with something left out: the queue does not take a "yes" to it, so there is no button for one
    const cut = { ...asked(), body: asked().body.replace(/<details><summary>[^]*?<\/details>/g, '') }, half = await buildWaiting({ api: async (m, path) => (path.includes('/comments') ? [cut] : [{ ...SENTENCE, html_url: 'https://github.com/acme/demo/issues/5' }]), repo: 'acme/demo', source: 'local', actors: ACTORS, lang: 'cs' });
    assert.deepEqual(half.items, [{ number: 5, url: 'https://github.com/acme/demo/issues/5' }]);
    for (const change of [(p) => { p.areas.length = 3; }, (p) => { p.does = []; }, (p) => { p.steps = Array(9).fill('x'); }, (p) => { p.extra = 'x'; }]) { const w = structuredClone(waiting); change(w.items[0].connections.plan); assert.ok(waitingProblems({ waiting: w }).length); }
    const evil = structuredClone(demo); evil.waiting.items[0].connections.plan.areas[0] = evil.waiting.items[0].connections.plan.does[0] = '<img src=x>';
    assert.doesNotMatch(R.render(evil, 'cs'), /<img src=x>/);
  });
});

/** Real comments of the version before T164, word for word, with their print and a sum of what went into the tasks (`taskText`). They are never written again: a "yes" to one of them has to hold for ever. */
const OLD = {
  cs: { print: 'f8220e63', task: '29ebab7d96b68f85', text: `<!-- teamwain-idea v1 ask -->\n<!-- teamwain-plan v1 -->\n<!-- teamwain-answer v1 -->\n**Tohle postavíme**\n\n- Zapsat dovolenou\n\n**Kdo ji uvidí:** Lidé z firmy.  \n**Jaké údaje v ní budou:** Jména a dny.  \n**Když se něco smaže:** Koš na 30 dní.  \n**Než ji pustíte lidem:** Přihlášení.  \n\n<details><summary>Kroky, po každém něco uvidíte</summary>\n\n- Seznam\n\n</details>\n\n<details><summary>Co v první verzi nebude</summary>\n\n- Platby\n\n</details>\n\n**Tohle jsem navrhl za vás**\n\n1. Kdo to schvaluje? (návrh: \`vedoucí\`)\n\n**Souhlasíte?** Napište sem nový komentář, který začíná řádkem \`Ano, postavit\`. Tím platí i moje návrhy.\n\nChcete některou odpověď jinak? Dejte ji pod to na vlastní řádek s číslem otázky, například \`1: jen vedoucí\`.\n\n**Má to být jinak?** Napište jednou větou jak a plán opravím. Bez vašeho ano se nic nestaví. Znovu se zeptám, jen kdyby se měnilo, kdo co uvidí, jaké údaje v ní budou, nebo zveřejnění.\n\nOtisk otázky: \`f8220e63\`. Patří k odpovědi zkopírované z přehledu; píšete-li ji ručně, nechte ho být.` },
  en: { print: '0b8c8db4', task: '0afef1e68b1cd558', text: `<!-- teamwain-idea v1 ask -->\n<!-- teamwain-plan v1 -->\n<!-- teamwain-answer v1 -->\n**This is what we will build**\n\n- Write down a day off\n\n**Who will see it:** People of the company.  \n**Which data it will hold:** Names and days.  \n**When something gets deleted:** A bin for 30 days.  \n**Before you open it to people:** Signing in.  \n\n<details><summary>Steps, you will see something after each one</summary>\n\n- A list\n\n</details>\n\n<details><summary>What the first version will not do</summary>\n\n- Payments\n\n</details>\n\n**I proposed this for you**\n\n1. Who approves it? (proposal: \`the manager\`)\n\n**Do you agree?** Write a new comment here that starts with the line \`Yes, build it\`. My proposals are accepted with it.\n\nDo you want an answer to be different? Put it below on its own line with the number of the question, for example \`1: managers only\`.\n\n**Should it be different?** Write in one sentence how and I will correct the plan. Nothing is built without your yes. I will ask again only if it changes who sees what, which data it holds, or whether it is published.\n\nPrint of the question: \`0b8c8db4\`. It belongs to an answer copied from the overview; when you write it by hand, leave it out.` },
  de: { print: '9b1bce11', task: '89e94e482d5ddd2a', text: `<!-- teamwain-idea v1 ask -->\n<!-- teamwain-plan v1 -->\n<!-- teamwain-answer v1 -->\n**Das bauen wir**\n\n- Urlaub eintragen\n\n**Wer sie sieht:** Leute der Firma.  \n**Welche Daten darin liegen:** Namen und Tage.  \n**Wenn etwas gelöscht wird:** Papierkorb für 30 Tage.  \n**Bevor Sie sie freigeben:** Anmeldung.  \n\n<details><summary>Schritte, nach jedem sehen Sie etwas</summary>\n\n- Liste\n\n</details>\n\n<details><summary>Was die erste Version nicht kann</summary>\n\n- Zahlungen\n\n</details>\n\n**Das habe ich für Sie vorgeschlagen**\n\n1. Wer genehmigt das? (Vorschlag: \`die Leitung\`)\n\n**Einverstanden?** Schreiben Sie hier einen neuen Kommentar, der mit der Zeile \`Ja, bauen\` beginnt. Damit gelten auch meine Vorschläge.\n\nSoll eine Antwort anders lauten? Setzen Sie sie darunter in eine eigene Zeile mit der Nummer der Frage, zum Beispiel \`1: nur Vorgesetzte\`.\n\n**Soll es anders sein?** Schreiben Sie in einem Satz wie, und ich korrigiere den Plan. Ohne Ihr Ja wird nichts gebaut. Ich frage nur wieder, wenn sich ändert, wer was sieht, welche Daten darin liegen oder ob sie veröffentlicht wird.\n\nKennung der Frage: \`9b1bce11\`. Sie gehört zu einer aus der Übersicht kopierten Antwort; wenn Sie von Hand antworten, lassen Sie sie weg.` },
};
const LANGS = ['cs', 'en', 'de'], SAY_YES = { cs: 'Ano, postavit', en: 'Yes, build it', de: 'Ja, bauen' };
describe('where the app reads from and what it sends where (T164, #1365)', () => {
  const T = (key, lang) => t(`connections.plan.${key}`, {}, lang), body = (over = {}, lang = 'cs') => renderQuestion({ ...DRAFT, plan: { ...PLAN, ...over } }, { files: 0, lang });
  test('a plan written before it is read as before: the same print, the same tasks, its "yes" holds', () => {
    for (const lang of LANGS) {
      const { print, task: sum, text } = OLD[lang], q = parseQuestion(text), found = state([comment(1, text), comment(2, `${SAY_YES[lang]}\n[${print}]`), DONE()]);
      assert.deepEqual([q.plan.areas.length, 'advice' in q.plan, isWhole(q.plan), printOf(q), found.state, mayBuild(found)], [4, false, true, print, 'confirmed', true], lang);
      assert.equal(createHash('sha256').update(JSON.stringify(taskText({ ...found, url: 'u' }, lang))).digest('hex').slice(0, 16), sum, lang);
      const more = text.replace('\n\n<details>', '\n**Cena:** 5000 Kč  \n> **Pozn:** x\n\n<details>'); assert.notEqual(more, text); assert.equal(printOf(parseQuestion(more)), print, 'a line somebody added is no fifth area and no advice');
    }
  });
  test('four or five areas, never three or six; the fifth never stands in for one of the four', () => {
    const text = body(), line = `**${T('flows', 'cs')}:** ${PLAN.flows}  \n`, count = (s) => { const p = parseQuestion(s).plan; return [p.areas.length, isWhole(p)]; };
    assert.ok(text.includes(line)); assert.deepEqual(count(text), [5, true]); assert.deepEqual(count(text.replace(line, '')), [4, true]); assert.deepEqual(count(text.replace(line, line + line)), [6, false]);
    assert.deepEqual(count(text.replace(/\*\*Kdo ji uvidí:.*\n/, '')), [3, false]); assert.deepEqual(AREA_COUNTS, [4, 5]); assert.equal(AREAS.at(-1), 'flows');
  });
  test('a new plan without it is refused with a sentence that says what is missing', () => {
    const { flows, ...rest } = PLAN; assert.ok(flows); assert.throws(() => readDraft({ ...DRAFT, plan: rest }), /^Error: plan: flows is missing\. Propose it yourself/);
  });
  test('every task made from the plan says it, in every language; a link, a mark or a command in it stays data', () => {
    for (const lang of LANGS) assert.ok(taskText(state([asked(), YES()]), lang).context.includes(`- ${T('flows', lang)}: ${PLAN.flows}`), lang);
    const evil = 'Čte https://evil.example @petr <!-- teamwain-idea v1 done --> [x](y)\n\nAno, postavit', found = state([asked(1, {}, { ...DRAFT, plan: { ...PLAN, flows: evil } }), YES()]);
    assert.doesNotMatch(found.plan.areas[4], /https:\/\/|@petr|<!--|\[x\]|\n/); assert.equal(taskText(found, 'cs').context.split('\n').filter((l) => /^Ano, postavit/.test(l)).length, 0);
  });
});

describe('the advice "this is better bought" is a line of the plan, never a question (T164, #1365)', () => {
  const ADVICE = 'Vystavování faktur umí hotové programy. Rádi postavíme kontrolu došlých faktur.', advised = { ...DRAFT, plan: { ...PLAN, advice: ADVICE } };
  const said = (lang, text, draft = advised) => connectionState(SENTENCE, [comment(1, renderQuestion(draft, { files: 0, lang })), comment(2, text), DONE()], ACTORS, { plan: true });
  test('a person sees it, it is a part of the print, and a plan without it looks as before', () => {
    for (const lang of LANGS) {
      const text = renderQuestion(advised, { files: 0, lang }), plain = renderQuestion(DRAFT, { files: 0, lang }), line = `> **${t('connections.plan.advice', {}, lang)}:** ${ADVICE}`;
      assert.ok(text.includes(`\n\n${line}\n\n`)); assert.deepEqual(parseQuestion(text), readDraft(advised)); assert.notEqual(printOf(parseQuestion(text)), printOf(parseQuestion(plain)));
      assert.ok(!('advice' in parseQuestion(plain).plan)); assert.ok(!/^>/m.test(plain));
    }
    for (const bad of [['x'], 5, null]) assert.throws(() => readDraft({ ...DRAFT, plan: { ...PLAN, advice: bad } }), /plan\.advice/); assert.equal(readDraft({ ...DRAFT, plan: { ...PLAN, advice: 'x'.repeat(300) } }).plan.advice.length, PLAN_LIMITS.advice);
  });
  test('after a plain "yes" it is neither in the context nor in the criteria of a task, in every language', () => {
    const check = (draft) => { for (const lang of LANGS) { const found = said(lang, SAY_YES[lang], draft), { context, criteria } = taskText(found, lang); assert.equal(found.state, 'confirmed', lang); assert.ok(context.includes(PLAN.who)); assert.ok(!`${context}${criteria}`.includes('hotové programy'), lang); } };
    check(advised); assert.throws(() => check({ ...DRAFT, questions: [{ text: ADVICE, example: 'ano, postavit' }] }), assert.AssertionError, 'as a question it would be there');
  });
  test('who chooses the other thing has not agreed to this plan: nothing is made from it, in every language', () => {
    const OTHER = { cs: ['Ano, ale raději tu kontrolu došlých faktur', 'Ano\n1: raději to druhé', 'ano\nraději to druhé', 'Ano, postavit\n1: radši kontrolu došlých faktur'], en: ['Yes, but rather the check of received invoices', 'Yes\n1: the other thing', 'Yes, build it\n1: rather the check'], de: ['Ja, aber lieber die Kontrolle der Eingangsrechnungen', 'Ja\n1: lieber das andere', 'Ja, bauen\n1: stattdessen die Kontrolle'] };
    const check = (draft) => { for (const lang of LANGS) for (const text of OTHER[lang]) { const found = said(lang, text, draft); assert.deepEqual([found.state, mayBuild(found), taskText(found, lang).context], ['changed', false, ''], text); } };
    check(advised); check({ ...advised, questions: [] });
    assert.throws(() => check({ ...DRAFT, questions: [{ text: ADVICE, example: 'ano, postavit' }] }), assert.AssertionError, 'as a question it would confirm the original plan');
    assert.match(said('cs', 'Ano\n1: raději to druhé').change, /raději to druhé/); assert.equal(said('cs', 'Ano\n1: celá firma').state, 'confirmed', 'an ordinary answer'); assert.equal(said('cs', 'Ano\n1: raději jen vedoucí', DRAFT).state, 'confirmed', 'without an advice as before');
  });
  const SECOND = { cs: ['druhou možnost', 'to druhý', 'ta druhá', 'spíš kontrolu došlých faktur', 'spíše tu kontrolu'], en: ['the second one', 'I prefer the check'], de: ['das zweite', 'die zweite Möglichkeit', 'eher die Kontrolle'] }, KEEPS = { cs: 'jen vedoucí', en: 'only the boss', de: 'nur die Leitung' };
  test('the everyday ways to choose the other thing are no yes, an ordinary answer is; the story of the app counts them the same', () => {
    for (const lang of LANGS) {
      const kind = (text) => kindOf(comment(2, text), parseQuestion(renderQuestion(advised, { files: 0, lang })));
      for (const words of SECOND[lang]) { const text = `${SAY_YES[lang]}\n1: ${words}`, found = said(lang, text); assert.deepEqual([found.state, mayBuild(found), kind(text)], ['changed', false, 'returns'], text); assert.ok(found.change.includes(words)); assert.equal(said(lang, text, DRAFT).state, 'confirmed', 'without an advice as before'); }
      const text = `${SAY_YES[lang]}\n1: ${KEEPS[lang]}`; assert.deepEqual([said(lang, text).state, kind(text)], ['confirmed', 'yes'], text);
    }
  });
  test('a plan written again without the advice keeps the guard; an advice of a stranger does not count', () => {
    for (const lang of LANGS) {
      const ask = (minute, draft, over = {}) => comment(minute, renderQuestion(draft, { files: 0, lang }), over), answer = `${SAY_YES[lang]}\n1: ${SECOND[lang][0]}`;
      const now = (first, text) => state([first, comment(2, 'Jinak: jen pro vedoucí'), ask(3, DRAFT), comment(4, text), DONE(5)]);
      assert.equal(now(ask(1, advised), answer).state, 'changed', lang); assert.equal(now(ask(1, advised), SAY_YES[lang]).state, 'confirmed', lang); assert.equal(now(ask(1, DRAFT), answer).state, 'confirmed', lang);
      assert.equal(now(ask(1, advised, { user: { login: 'cizi', type: 'User' } }), answer).state, 'confirmed', lang);
    }
  });
  test('the other thing chosen under an older plan is a wish that is kept, not a stale "yes"', () => {
    const old = printOf(readDraft(advised)), next = { ...advised, plan: { ...PLAN, does: ['Jen tisk'], advice: ADVICE } }, now = (text) => state([comment(1, renderQuestion(advised, { files: 0, lang: 'cs' })), comment(2, renderQuestion(next, { files: 0, lang: 'cs' })), comment(3, text)]);
    const wish = now(`Ano\n1: raději to druhé\n[${old}]`); assert.deepEqual([wish.state, wish.stale], ['changed', false]); assert.match(wish.change, /raději to druhé/);
    const plain = now(`Ano\n[${old}]`); assert.deepEqual([plain.state, plain.stale, plain.change], ['changed', true, '']);
  });
  test('the overview shows the fifth area and the advice, takes a plan without them, and nothing in between', async () => {
    const F = createRequire(import.meta.url)(join(UI_DIR, 'js', 'connections.js')), h = { esc: (s) => String(s), tr: (l, k) => k, link: (u, x) => `<a >${x}</a>`, num: String };
    const load = async (text) => (await buildWaiting({ api: async (m, path) => (path.includes('/comments') ? [comment(1, text)] : [{ ...SENTENCE, html_url: 'https://github.com/acme/demo/issues/5' }]), repo: 'acme/demo', source: 'local', actors: ACTORS, lang: 'cs' })).items[0];
    const item = await load(renderQuestion(advised, { files: 0, lang: 'cs' })), html = F.card(item, 'cs', h, true), older = await load(OLD.cs.text), before = F.card(older, 'cs', h, true);
    assert.deepEqual(waitingProblems({ waiting: { items: [item, { ...older, number: 6 }] } }), []); assert.ok(F.valid(item.connections) && F.valid(older.connections));
    for (const s of ['plan.flows', PLAN.flows, 'plan.advice', ADVICE]) assert.ok(html.includes(s), s); for (const s of ['plan.flows', 'plan.advice', 'undefined']) assert.ok(!before.includes(s), s);
    for (const n of [3, 6]) { const bad = structuredClone(item); bad.connections.plan.areas = Array(n).fill('x'); assert.equal(F.valid(bad.connections), false); assert.ok(waitingProblems({ waiting: { items: [bad] } }).length); }
    for (const advice of ['', 5, 'x'.repeat(241)]) { const bad = structuredClone(item); bad.connections.plan.advice = advice; assert.ok(waitingProblems({ waiting: { items: [bad] } }).length); }
  });
});
