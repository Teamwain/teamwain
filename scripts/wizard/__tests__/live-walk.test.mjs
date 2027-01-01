// T149 (#1335): what the first live walk of 0.7.2 stumbled over. Claude stopped and waited for a "yes" nobody knew about, the page of GitHub hid its button, a finished project had no way to a second app, a name ended with a preposition.
// In a real browser: live-walk-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mutant, renderWith, source, wiz, stepsCfg } from './helpers.mjs';

const { LANGS, SMALL_WORDS } = wiz('langs'), M = wiz('model'), R = wiz('render'), P = wiz('project'), D = wiz('draft'), NA = wiz('new-app'), PL = wiz('plan');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...stepsCfg(), loginUrl: '/api/login' };
const steps = (ai) => ({ steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: ai }] });
const at = (o = {}) => ({ ...M.initialState('en'), solo: true, login: 'jana', handover: true, ...o, project: { ...M.initialState('en').project, name: 'stock', ...o.project } });
const html = (s, l = 'en', render = R) => render.render({ ...s, lang: l }, cat[l], cfg);

/** What the person agrees to, in the words of each language: only this one project, the right to write, one hourly task, one run, one comment. */
const CONSENT = {
  cs: ['souhlasím přesně', 'jen tento jeden projekt', 's právem zápisu', 'jednu hodinovou úlohu', 'jednou ji spustit', 'nejvýš jeden komentář'], en: ['exactly what I agree to', 'only this one project', 'with write access', 'one hourly task', 'run it once', 'at most one comment'],
  de: ['genau das erlaube ich', 'nur dieses Projekt', 'mit Schreibzugriff', 'eine stündliche Aufgabe', 'einmal starten', 'höchstens einen Kommentar'], da: ['præcis det her', 'kun dette ene projekt', 'med skriveadgang', 'én sådan opgave', 'køre den én gang', 'højst én kommentar'],
  es: ['exactamente lo que autorizo', 'solo este proyecto', 'con permiso de escritura', 'una tarea de cada hora', 'ejecutarla una vez', 'como máximo un comentario'], fi: ['hyväksyn täsmälleen', 'vain tämä yksi projekti', 'kirjoitusoikeudella', 'yksi tunneittain ajettava tehtävä', 'ajetaan se kerran', 'enintään yksi kommentti'],
  fr: ["exactement ce que j'autorise", 'uniquement ce projet', 'avec accès en écriture', 'une tâche horaire', 'la lancer une fois', 'au plus un commentaire'], it: ['autorizzo esattamente', 'solo questo progetto', 'con accesso in scrittura', "un'attività oraria", 'eseguirla una volta', 'al massimo un commento'],
  ja: ['次のことに限り同意します', 'このプロジェクト一つだけ', '書き込み権限付き', '毎時のタスクを一つ', '一度実行すること', 'コメントを多くても一つ'], ko: ['정확히 다음에만 동의합니다', '이 프로젝트 하나만', '쓰기 권한으로', '매시간 작업 하나', '한 번 실행하기', '댓글을 최대 하나만'],
  nb: ['nøyaktig det jeg godtar', 'bare dette ene prosjektet', 'med skrivetilgang', 'én slik oppgave', 'kjøre den én gang', 'høyst én kommentar'], nl: ['precies hiermee ga ik akkoord', 'alleen dit ene project', 'met schrijftoegang', 'één zo’n taak', 'één keer uitvoeren', 'hooguit één reactie'],
  pl: ['zgadzam się dokładnie', 'tylko ten jeden projekt', 'z prawem zapisu', 'jedno zadanie cogodzinne', 'raz je uruchomić', 'najwyżej jeden komentarz'], 'pt-BR': ['exatamente isto que autorizo', 'só este projeto', 'com acesso de escrita', 'uma tarefa de hora em hora', 'executá-la uma vez', 'no máximo um comentário'],
  sv: ['precis vad jag godkänner', 'bara det här projektet', 'med skrivåtkomst', 'en sådan uppgift', 'köra den en gång', 'högst en kommentar'], 'zh-TW': ['我同意的只有以下事項', '只把這一個專案', '以寫入權限', '一個每小時的任務', '執行它一次', '最多寫一則留言'],
};
/** How the message began before: an order not to ask, and no word that the person allows it. */
const DO_NOT_ASK = { cs: 'Na nic se neptejte', en: 'Do not ask me anything', de: 'Bitte ohne Rückfragen', da: 'Spørg mig ikke', es: 'No me preguntes nada', fi: 'Älä kysy minulta', fr: 'Ne posez aucune question', it: 'Non chiedermi nulla', ja: '何も質問せず', ko: '아무것도 묻지 말고', nb: 'Ikke spør meg', nl: 'Vraag me niets', pl: 'O nic mnie nie pytaj', 'pt-BR': 'Não me pergunte nada', sv: 'Fråga mig ingenting', 'zh-TW': '不要問我任何問題' };

describe('1: Claude may ask, and the person knows', () => {
  const check = (l, text) => {
    const [consent, rest] = text.split(' 1) ').length === 2 ? text.split(' 1) ') : text.split('1) ');
    assert.ok(consent.startsWith('{repo} '), `${l}: it begins with whose project it is`);
    for (const words of CONSENT[l]) assert.ok(consent.includes(words), `${l}: ${words}`);
    assert.ok(!text.includes(DO_NOT_ASK[l]), `${l}: nobody forbids Claude to ask`);
    assert.ok(rest.includes('add_repo') && text.split('add_repo').length === 2 && text.split('push').length === 2, `${l}: one project, the same right as before`);
  };
  test('CH52: no task before Claude sees the project (a task made without it never gets it): first the page where the person allows it, in every language', () => {
    for (const l of LANGS) { const m = cat[l]['ai.claude.message'], at = m.indexOf('github.com/apps/claude/installations/new'); assert.ok(at > m.indexOf('add_repo') && at < m.indexOf('teamwain-{name}'), l); }
  });
  test('the message begins with a real consent, in every language', () => { for (const l of LANGS) check(l, cat[l]['ai.claude.message']); });
  test('mutations: each part of the consent left out, the old beginning, a second project', () => {
    for (const l of LANGS) {
      const text = cat[l]['ai.claude.message'];
      for (const words of CONSENT[l]) assert.throws(() => check(l, text.replaceAll(words, '')), assert.AssertionError, `${l}: ${words}`);
      for (const bad of [`${DO_NOT_ASK[l]}. ${text}`, text.replace('{repo} ', `{repo} ${DO_NOT_ASK[l]} `), `${text} add_repo`]) assert.throws(() => check(l, bad), assert.AssertionError, l);
    }
  });
  const WHERE = [['before Claude is opened', { progress: steps('pending') }], ['while it waits', { progress: steps('pending'), claudeOpened: 'stock' }], ['after the sign-in here ended', { progress: steps('pending'), claudeOpened: 'stock', aiExpired: true }]];
  const said = (render) => { for (const l of LANGS) for (const [where, o] of WHERE) { const out = html(at({ screen: 'building', ...o }), l, render); assert.equal(out.split(R.esc(cat[l]['building.claude.yes'])).length, 2, `${l}: ${where}: said once`); if (!o.aiExpired) for (const k of ['question', 'yes']) assert.ok(out.includes(R.esc(cat[l][`building.claude.demo.${k}`])), `${l}: ${where}: the picture shows it`); } };
  test('one sentence before and while waiting, and the picture shows the question with a "yes"', () => said(R));
  test('mutations: the sentence or the picture gone', () => {
    const finish = (deps, from = "'use strict';", to = from) => renderWith({ finish: mutant('finish', from, to, deps) });
    for (const m of [finish({}, "'' : file) + CS.yes(o) +", "'' : file) +"), finish({}, "'</p>' + CS.yes(o) + '<div", "'</p><div"), finish({ 'claude-steps': mutant('claude-steps', "o.tr('building.claude.demo.question')", "''") })]) assert.throws(() => said(m), assert.AssertionError);
  });
  test('after a minute of silence the page and the help say to look for a question', () => {
    const answer = json('core/support/answers.json').answers.find((a) => a.id === 'claude');
    assert.match(cat.en['building.ai.slow'], /^Look in Claude, it is probably waiting for your “yes”$/); assert.match(cat.cs['building.ai.slow'], /^Podívejte se do Claude, nejspíš čeká na vaše „ano“$/); assert.ok(answer.text.includes(cat.en['building.claude.yes']));
    for (const l of LANGS) {
      const yes = /[„“”«»‘’」「][^„“”«»‘’」「]+[“”»«’」]/.exec(cat[l]['building.claude.yes'])[0];
      for (const key of ['building.ai.slow', 'help.answer.claude']) assert.ok(cat[l][key].includes(yes), `${l}: ${key}: ${yes}`);
      assert.ok(html(at({ screen: 'building', progress: steps('pending'), claudeOpened: 'stock', aiSlow: true }), l).includes(R.esc(cat[l]['building.ai.slow'])), l);
    }
  });
});

describe('2: right to the page with the green button', () => {
  const view = (o, model = M) => { const s = at({ screen: 'project', ...o, project: { lookup: { exists: false, appInstalled: false, make: 'allow', installationId: 7 } } }); return mutantProject(model).render({ ...s }, cat.en, cfg); };
  const mutantProject = (model) => (model === M ? R : renderWith({ project: mutant('project', "'use strict';", "'use strict';", { make: mutant('make', "'use strict';", "'use strict';", { model }) }) }));
  const check = (model) => {
    assert.ok(view({}, model).includes('href="https://github.com/settings/installations/7/permissions/update"'));
    assert.ok(view({ solo: false, companies: true, company: 'acme' }, model).includes('href="https://github.com/organizations/acme/settings/installations/7/permissions/update"'));
  };
  test('for a person and for a company', () => check(M));
  test('mutation: the long page of the settings', () => assert.throws(() => check({ ...M, installSettingsUrl: (id, company) => M.installSettingsUrl(id, company) }), assert.AssertionError));
  test('the name of the button is said, in every language', () => { for (const l of LANGS) assert.ok(cat[l]['project.make.allow'].includes('Accept new permissions'), l); });
});

describe('3: a second app', () => {
  const DONE = { screen: 'building', progress: steps('done') }, VISIT = { ...DONE, visit: true };
  const shown = (render) => { for (const l of LANGS) for (const o of [{ ...DONE, project: { finished: 'stock' } }, VISIT, { ...VISIT, visitOther: true, problem: 'err.linkOther' }, { ...VISIT, plan: { ...PL.fresh('stock'), at: 'waiting' } }]) assert.match(html(at(o), l, render), /class="btn quiet link-like" data-action="new-app" id="new-app"/, l); };
  test('a quiet link on every last page: finished, a visit, a project of somebody else, a plan that waits', () => shown(R));
  test('mutation: the link gone; and it is not there before the end', () => {
    assert.throws(() => shown(renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { 'new-app': { ...NA, card: () => '' } }) })), assert.AssertionError);
    assert.doesNotMatch(html(at({ screen: 'building', progress: steps('pending') })), /new-app/);
  });
  const asks = (mod) => {
    const s = at(DONE), written = { ...PL.fresh('stock'), note: 'red, please' };
    assert.equal(mod.ask(s, false), false); assert.equal(s.newAsk, '');
    assert.equal(mod.ask(s, true), true); assert.match(html(s), /new-app-back[\s\S]*new-app-over/); assert.ok(html(s).includes(cat.en['building.new.ask'])); assert.equal(mod.back(s), true); assert.equal(s.newAsk, '');
    s.plan = written; assert.equal(mod.ask(s, false), true); assert.equal(mod.back(s), false, 'the answer stands on this page');
    assert.equal(mod.ask(s, true), true); assert.equal(mod.back(s), false, 'an idea in another tab as well: the answer lives on this page only, so "back" must not load it again');
  };
  test('an unfinished idea, or an unsent answer to the plan, is asked about first', () => asks(NA));
  test('mutations: nothing is asked', () => { for (const [from, to] of [["begun ? 'idea' :", "false ? 'idea' :"], ["PL.written(state.plan) ? 'answer'", "PL.written(state.plan) ? ''"], ["state.plan && PL.written(state.plan) ? 'answer' : begun ? 'idea' : ''", "begun ? 'idea' : state.plan && PL.written(state.plan) ? 'answer' : ''"]]) assert.throws(() => asks(mutant('new-app', from, to)), assert.AssertionError, from); });

  const KEY = D.KEY, IDEA = { screen: 'build', build: { description: 'Rota' }, at: 1 }, OVER = { projectName: 'stock', done: { login: 'jana' } };
  const win = (session, local) => { const area = (o) => { const m = new Map(Object.entries(o).map(([k, v]) => [k, JSON.stringify(v)])); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; }; return { sessionStorage: area(session), localStorage: area(local), location: { hash: '' } }; };
  const leaves = (mod) => {
    const read = (w, all) => { mod.leave(w, false, all); return mod.read(w, 2, false, false); };
    assert.equal(read(win({ [KEY]: OVER }, {}), true), null, 'a finished project: an empty page');
    assert.equal(read(win({ [KEY]: OVER }, { [KEY]: IDEA }), false).build.description, 'Rota', 'back to the idea of another tab, not to the finished project');
    assert.equal(read(win({ [KEY]: IDEA }, {}), false).build.description, 'Rota', 'the idea of this tab stays');
    assert.equal(read(win({ [KEY]: IDEA }, { [KEY]: IDEA }), true), null, 'the person said to start over');
    const visit = win({ 'teamwain.wizard.visit': 0 }, {}); visit.sessionStorage.setItem('teamwain.wizard.visit', 'eva/rota'); assert.equal(read(visit, true), null, 'a visit ends');
    const demo = win({ [`${KEY}.demo`]: OVER, [KEY]: IDEA }, { [KEY]: IDEA }); mod.leave(demo, true, true); assert.equal(mod.read(demo, 2, false, true), null); assert.ok(demo.localStorage.getItem(KEY) && demo.sessionStorage.getItem(KEY), 'the walk without a network leaves the real draft alone');
  };
  test('what the tab forgets, and what it never does', () => leaves(D));
  test('mutations: the finished project stays, the idea is lost, the visit goes on', () => {
    for (const [from, to] of [['if (all || (mine && mine.done))', 'if (false)'], ['if (all || (mine && mine.done))', 'if (true)'], ["if (all && !demo) store(win, 'localStorage', KEY, null);", "store(win, 'localStorage', KEY, null);"], ['keyOf(demo))); endVisit(win);', 'keyOf(demo)));']]) assert.throws(() => leaves(mutant('draft', from, to)), (e) => e instanceof assert.AssertionError || e instanceof TypeError, `${from} -> ${to}`);
  });
  test('an installation that is running counts as begun, also without a word about the idea; mutation', () => {
    const check = (mod) => { for (const w of [win({ [KEY]: { started: 'stock' } }, {}), win({}, { [KEY]: { started: 'stock', at: 1 } })]) assert.equal(mod.begun(w, 2), true); for (const d of [{ ...OVER, started: 'stock' }, { screen: 'build' }]) assert.equal(mod.begun(win({ [KEY]: d }, {}), 2), false, 'neither a finished one nor an empty page'); };
    check(D); assert.throws(() => check(mutant('draft', '!!str(d.started) || ', '')), assert.AssertionError);
  });
});

describe('4: the name of the project', () => {
  const NAMES = { 'Přehled dovolených pro tým': 'prehled-dovolenych-tym', 'Přehled dovolených pro': 'prehled-dovolenych', 'A list of tools for the workshop and garage': 'list-tools-the', 'Übersicht für Urlaub und Krankheit': 'ubersicht-urlaub-krankheit', 'Lista zadań dla zespołu': 'lista-zadan-zespolu', 'Overzicht van verlof voor team': 'overzicht-verlof-team', 'Suivi des congés pour équipe': 'suivi-conges-equipe', 'Pro': 'pro', 'Mám malé kadeřnictví a objednávky si píšu do sešitu.': 'kadernictvi-objednavky-sesitu', 'Ich habe eine kleine Werkstatt und brauche Termine': 'werkstatt-termine' };
  const check = (mod) => { for (const [idea, name] of Object.entries(NAMES)) { assert.equal(mod.nameFrom(idea), name); assert.ok(mod.isFrom(name, idea) && mod.isFrom(`${name}-2`, idea), idea); } };
  test('without prepositions and conjunctions; an idea of nothing else keeps them', () => check(P));
  test('a name made before is still known', () => { for (const n of ['prehled-dovolenych-pro', 'prehled-dovolenych-pro-3']) assert.ok(P.isFrom(n, 'Přehled dovolených pro tým'), n); assert.ok(!P.isFrom('prehled-dovolenych-prosinec', 'Přehled dovolených pro tým')); });
  test('mutations: the words stay, nothing is left of the name, the older name is not known', () => {
    for (const [from, to] of [['L.SMALL_WORDS.indexOf(w) < 0', 'true'], ['telling.length ? telling : words', 'telling']]) assert.throws(() => check(mutant('project', from, to)), assert.AssertionError, from);
    assert.ok(!mutant('project', '[nameFrom(idea), nameFrom(idea, true)]', '[nameFrom(idea)]').isFrom('prehled-dovolenych-pro', 'Přehled dovolených pro tým'));
  });
  test('the list: words as they get into a name, each once, in one place', () => {
    assert.equal(new Set(SMALL_WORDS).size, SMALL_WORDS.length); for (const w of SMALL_WORDS) assert.match(w, /^[a-z]{3,}$/, w);
    assert.ok(SMALL_WORDS.every((w) => P.nameFrom(`${w} stock`) === 'stock'));
  });
});

test('5: the row with "I have no account" keeps its distance from the sentence above it', () => assert.match(source('app.css'), /\.hint\.after \+ \.row \{ margin-top: var\(--space-4\); \}/));

describe('6, 7 and 8: the last page tells the truth about the plan', () => {
  const last = (plan, o = {}) => at({ screen: 'building', progress: steps('done'), ...o, plan: { ...PL.fresh('stock'), ...plan } });
  const states = (out) => [...out.split('<ol class="progress plan">')[1].split('</ol>')[0].matchAll(/<li class="(\w+)"/g)].map((m) => m[1]);
  const using = (plan) => renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan }) });
  const agreed = (render) => { for (const l of LANGS) {
    assert.deepEqual(states(html(last({ at: 'answered', agreed: true }), l, render)), ['done', 'done', 'running', 'pending'], l);
    assert.deepEqual(states(html(last({ at: 'answered' }), l, render)), ['running', 'pending', 'pending', 'pending'], `${l}: an answer that is no "yes"`);
  } };
  test('6: after "yes, build it" the first two steps are behind; after another answer they are not', () => agreed(R));
  test('6: mutations: only a finished plan counts, any answer counts', () => { for (const to of ["s.at === 'done'", "s.at === 'done' || s.at === 'answered'"]) assert.throws(() => agreed(using(mutant('plan', "s.at === 'done' || (s.at === 'answered' && s.agreed === true)", to))), assert.AssertionError, to); });

  const asked = (o, render, l = 'en') => { const out = html(last({}, o), l, render); assert.ok(out.indexOf('data-action="plan-look"') < out.indexOf('<ol class="progress plan">'), 'the button stands above the steps'); return out.includes(R.esc(cat[l]['building.plan.tap'])); };
  const honest = (render) => { for (const l of LANGS) { assert.ok(asked({ sessionOver: true }, render, l), l); assert.ok(cat[l]['building.plan.tap'].includes(cat[l]['building.plan.look']), `${l}: it names the button`); } assert.ok(asked({ login: null }, render)); assert.ok(!asked({}, render), 'who is signed in: the page looks by itself'); };
  test('7: the installation has ended the sign-in: the page says that the plan needs a press, and the button is above the steps', () => honest(R));
  test('7: mutations: nothing is said, it is said to everybody, the button is under the steps', () => {
    for (const [from, to] of [["? 'building.plan.tap' : (!s.at", "? '' : (!s.at"], ['(!state.login || state.sessionOver) ?', 'true ?']]) assert.throws(() => honest(using(mutant('plan', from, to))), assert.AssertionError, from);
    assert.throws(() => honest(renderWith({ finish: mutant('finish', "PL.card(state, o) + '<ol class=\"progress plan\">' + plan + '</ol>')", "'<ol class=\"progress plan\">' + plan + '</ol>' + PL.card(state, o))") })), assert.AssertionError);
  });
  const loading = (render) => { for (const l of LANGS) for (const o of [{}, { visit: true }]) { const out = html(last({ busy: true }, o), l, render); assert.ok(out.includes(R.esc(cat[l]['building.plan.loading'])) && /data-action="plan-look" disabled/.test(out), l); } };
  test('8: while the plan is on its way it is said; mutation', () => { loading(R); assert.throws(() => loading(using(mutant('plan', "s.busy ? 'building.plan.loading' : ", ''))), assert.AssertionError); });
});
