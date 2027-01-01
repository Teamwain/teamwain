// T152 (#1338): one "yes" to the plan starts the steps made from it. The case is the first live project (28. 12. 2026): a plan with names of people, five steps, none on a sensitive path; all five stood still.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APPROVE_MARK, fingerprintLine, RISK_GUARD_MARK, taskFingerprint } from '#core/dispatch/approve-reply.mjs';
import { main as claimInput } from '#core/dispatch/bin/claim-input.mjs';
import { zadavatelRiskStep } from '#core/dispatch/dispatch-zadavatel.mjs';
import { SENSITIVE_TOPICS } from '#core/intake/sensitive.mjs';
import { runInit } from '#core/init/init.mjs';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { main as queue } from '#core/queue/bin/prompt-queue.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { main as command } from '../bin/connections.mjs';
import { main as fetchIdeas } from '../bin/fetch-ideas.mjs';
import { planStep, startDecision, claimStart } from '../start.mjs';
import { connectionState, taskText } from '../state.mjs';
import { TEAMWAIN_APP_ID } from '../wizard-app.mjs';
import { PAYMENT_FILES, withoutSamplePay } from '../sample-pay.mjs';
import { LIVE } from './live-tasks.mjs';
import { ACTORS, OWNER, comment, idea, question, roleOf } from './fixture.mjs';

const dir = mkdtempSync(join(tmpdir(), 'start-')), ROOT = join(dir, 'p'), PIN = new URL('../../..', import.meta.url).pathname;
after(() => rmSync(dir, { recursive: true, force: true }));
execFileSync('git', ['init', '-q', ROOT]);
const made = runInit({ repo: `${OWNER}/dovolene`, owner: OWNER, deploy: 'pages', sessions: 'claude-routines', dir: ROOT, teamwainDir: PIN, aiMode: 'chat-task', language: 'cs' });
assert.equal(made.code, 0, made.lines.join('\n'));
// T155 (#1346): the validator reads the clone, so the project is committed and knows `origin/main`
mkdirSync(join(ROOT, 'src'), { recursive: true }); writeFileSync(join(ROOT, 'src', 'index.html'), '<p>x</p>\n');
for (const a of [['add', '-A'], ['commit', '-qm', 'x'], ['update-ref', 'refs/remotes/origin/main', 'HEAD']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: ROOT });
process.env.TEAMWAIN_PROJECT_ROOT = ROOT; // like the hourly task runs `claim`; every test file has its own process
const wq = loadWorkQueue(ROOT), riskCfg = loadRisk(ROOT), { pripraveno: READY, navrh: DRAFT_LABEL, bezi: RUNNING } = wq.labels.state;
const RULES = { first: true, actors: ACTORS, wq, riskCfg, protectedPaths: [] };

const PLAN = { does: ['Zapsat dovolenou', 'Ukázat, kdo kdy chybí'], who: 'Lidé z firmy, po přihlášení.', data: 'Jména lidí a dny dovolené. Nikam se neposílají.', undo: 'Smazané je 30 dní v koši.', check: 'Přihlášení a údaje.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam', 'Zápis', 'Přehled', 'Koš', 'Kontrola'], not: ['Platby', 'Zveřejnění'] };
const IDEA = idea({ body: 'Chci přehled dovolených' }), ASKED = question(1, {}, { plan: PLAN, links: [], questions: [{ text: 'Kdo to schvaluje?', example: 'vedoucí' }] });
const YES = comment(2, 'Ano, postavit'), DONE = comment(3, '<!-- teamwain-idea v1 done -->'), SAID = [ASKED, YES, DONE];
const CONTEXT = (comments = SAID, lang = 'cs') => taskText(connectionState(IDEA, comments, ACTORS, { plan: true }), lang).context;
const FIXED = { '## KROK 0': 'Přečti STOP a DO NOT.', '## Ověření v produkci': 'Po nasazení otevři stránku.', '## STOP': 'Nalezené tajemství, API klíč, platby.', '## DO NOT': 'Nenasazuj, nesahej na .github/**, oprávnění projektu.', '## REPORT': 'Co je hotové.' };
/** A step as the role writes it. */
function step(number, { touches = `+src/krok-${number}.js, src/index.html`, risk = 'B', context = CONTEXT(), more = '', title = 'Seznam dovolených se jmény', labels = ['prompt', READY], extra = '' } = {}) {
  const sections = wq.sections.required.map((h) => (h === '## KONTEXT' ? `${h}\nČlověk chce vidět jména lidí. ${more}\n\n${context}\n` : `${h}\n${FIXED[h] ?? '- [ ] Je vidět jméno a den.'}\n`));
  const body = `<!-- prompt-meta v1\nlabel: IDEA-5-${number}\nmodel: sonnet\npriority: 2\nrisk: ${risk}\ntouches: ${touches}\nbudget: 30\n${extra}-->\nMODEL: sonnet\n<!-- teamwain-idea-source: #5 -->\n${sections.join('\n')}`;
  return { number, title, state: 'open', user: { login: OWNER, type: 'User' }, author_association: 'OWNER', performed_via_github_app: { id: 1, slug: 'claude' }, labels: labels.map((name) => ({ name })), body };
}
const decide = (task, comments = SAID, over = {}) => startDecision(task, { issue: IDEA, comments }, { ...RULES, ...over });
const event = (label, over = {}, what = 'labeled') => ({ event: what, label: { name: label }, actor: { login: OWNER, type: 'User' }, performed_via_github_app: null, created_at: '2026-12-28T10:00:00Z', ...over });
const BY_AI = event(READY, { performed_via_github_app: { id: 1, slug: 'claude' } }), BY_HAND = event(READY), BY_WIZARD = event(READY, { performed_via_github_app: { id: TEAMWAIN_APP_ID, slug: 'teamwain' } });

/** Every deliberate mistake: what is wrong -> [the task, the comments of the idea, settings, the reason]. */
const OTHER = question(4, {}, { plan: { ...PLAN, data: 'Jména, adresy a platy.' }, links: [], questions: [] });
const WRONG = {
  'a yes to another plan (its print)': [step(11), [ASKED, comment(2, 'Ano, postavit\n[01234567]'), DONE], {}, 'plan'],
  'a yes of a stranger': [step(11), [ASKED, { ...YES, user: { login: 'cizi', type: 'User' } }, DONE], {}, 'plan'],
  'a yes written by an AI under the login of the owner': [step(11), [ASKED, { ...YES, performed_via_github_app: { id: 1, slug: 'claude' } }, DONE], {}, 'plan'],
  'nobody answered': [step(11), [ASKED, DONE], {}, 'plan'],
  'the plan was edited after the yes': [step(11), [{ ...ASKED, updated_at: DONE.created_at }, YES, DONE], {}, 'plan'],
  'a newer plan nobody confirmed': [step(11), [...SAID, OTHER], {}, 'plan'],
  'the step carries an older plan': [step(11), [...SAID, OTHER, comment(5, 'Ano, postavit'), comment(6, DONE.body)], {}, 'text'],
  'a step without the plan': [step(11, { context: '' }), SAID, {}, 'text'],
  'a changed line of the plan': [step(11, { context: CONTEXT().replace('Nikam se neposílají.', 'Posílají se firmě X.') }), SAID, {}, 'text'],
  'two plans in one step': [step(11, { context: `${CONTEXT()}\n\n### Plán appky (schválil člověk)\n\n- Něco jiného` }), SAID, {}, 'text'],
  'an answer of the person is missing': [step(11, { context: CONTEXT().replace(/^- Kdo to schvaluje\?.*$/m, '') }), SAID, {}, 'text'],
  workflows: [step(11, { touches: '.github/workflows/x.yml' }), SAID, {}, 'paths'],
  'rules of the AI': [step(11, { touches: 'src/a.js, .claude/settings.json' }), SAID, {}, 'paths'],
  'a path from b.paths': [step(11, { touches: 'src/auth/login.js' }), SAID, {}, 'paths'],
  'a protected file of the project': [step(11, { touches: 'data/pravidla.json' }), SAID, { protectedPaths: ['data/pravidla.json'] }, 'paths'],
  'a wildcard': [step(11, { touches: 'src/*.js' }), SAID, {}, 'paths'],
  'a folder': [step(11, { touches: 'public/' }), SAID, {}, 'paths'],
  'a way out of the project': [step(11, { touches: '../x.js' }), SAID, {}, 'paths'],
  'no path': [step(11, { touches: '' }), SAID, {}, 'paths'],
  'more files in another field': [step(11, { extra: 'shared: .github/x.yml\n' }), SAID, {}, 'paths'],
  'a payment': [step(11, { more: 'Zákazník zaplatí kartou.' }), SAID, {}, 'payment'],
  'a payment in the title': [step(11, { title: 'Platba předem' }), SAID, {}, 'payment'],
  'a payment that says it is risk A': [step(11, { risk: 'A', more: 'Platební brána.' }), SAID, {}, 'payment'],
  'a secret key': [step(11, { more: 'Uloží API klíč.' }), SAID, {}, 'secret'],
  'permissions of the project': [step(11, { more: 'Změní oprávnění projektu.' }), SAID, {}, 'rights'],
  publishing: [step(11, { more: 'Appka se zveřejní.' }), SAID, {}, 'publish'],
  'the proposal of the look': [step(11, { more: '<!-- teamwain-design-system -->' }), SAID, {}, 'design'],
  'plan.first is off': [step(11), SAID, { first: false }, 'risk'],
};

describe('the decision', () => {
  test('the live case: names of people, five steps on harmless files, one yes: all five start', () => {
    for (const n of [11, 12, 13, 14, 15]) assert.deepEqual(decide(step(n)), { start: true, planned: true, why: '' });
    assert.equal(decide(step(11), [ASKED, YES]).start, true, 'before the role wrote its "done": it asks before it creates the tasks');
    assert.equal(decide({ ...step(11), body: step(11).body.replace(/\n/g, '\r\n') }).start, true, 'GitHub returns such ends of lines');
  });
  test('the words of the look are checked for topics like any others: a payment screen is not covered by the plan', () => {
    const look = { primary: '#2f6b3a', onPrimary: '#ffffff', background: '#ffffff', style: 'calm', layout: 'list', title: 'Dovolené', menu: ['Seznam'], rows: [], button: 'Zapsat', why: 'Obvyklé.' };
    for (const [over, expected] of [[{}, { start: true, planned: true, why: '' }], [{ title: 'Platba kartou online', menu: ['Zaplatit kartou'], button: 'Zaplatit kartou' }, { start: false, planned: false, why: 'payment' }]]) {
      const said = [question(1, {}, { plan: { ...PLAN, look: { ...look, ...over } }, links: [], questions: [] }), YES, DONE];
      assert.deepEqual(decide(step(1, { context: CONTEXT(said) }), said), expected);
    }
  });
  test('a topic the plan itself has is not asked about twice, and the reason for the look builds nothing', () => {
    const look = { primary: '#2f6b3a', onPrimary: '#ffffff', background: '#ffffff', style: 'calm', layout: 'list', title: 'Příspěvky', menu: ['Platby'], rows: [], button: 'Zapsat', why: 'Obvyklé.' }, fees = { ...PLAN, does: ['Zapsat platby členů za rok'], not: ['Zveřejnění'] };
    for (const [plan, why] of [[{ ...fees, look }, ''], [{ ...fees, not: ['Platby kartou'], look }, 'payment'], [{ ...PLAN, look }, 'payment'], [{ ...PLAN, look: { ...look, menu: ['Seznam'], why: 'Jako e-shop s košíkem a platbou.' } }, ''], [{ ...fees, look: { ...look, button: 'Zveřejnit web' } }, 'payment']]) {
      const said = [question(1, {}, { plan, links: [], questions: [] }), YES, DONE]; assert.equal(decide(step(1, { context: CONTEXT(said) }), said).why, why, JSON.stringify([plan.not, plan.look.menu, plan.look.button]));
    }
  });
  for (const [name, [task, comments, over, why]] of Object.entries(WRONG)) test(`asks: ${name}`, () => assert.deepEqual(decide(task, comments, over), { start: false, planned: false, why }));
  test('settings of the app, the rules of its database and lock files are always asked about, in any folder', () => {
    for (const file of ['firestore.rules', 'storage.rules', 'firebase.json', 'supabase/migrations/001_init.sql', 'wrangler.toml', 'vercel.json', 'netlify.toml', 'docker-compose.yml', '.gitlab-ci.yml', '.vscode/settings.json', 'package.json', 'pnpm-lock.yaml', 'yarn.lock', 'vite.config.js', 'tsconfig.json']) {
      for (const path of [file, `+${file}`, `app/${file}`]) assert.equal(decide(step(11, { touches: `src/a.js, ${path}` })).why, 'paths', path);
    }
    for (const path of ['src/config.js', 'src/rules.js', 'src/firebase.js']) assert.equal(decide(step(11, { touches: path })).start, true, path);
  });
  const SAYS = {
    payment: ['Zákazník může platit kartou online.', 'Zákazník platí kartou.', 'Úhrada kartou přes bránu.', 'Kunden können mit Karte zahlen.', 'Mit Karte bezahlen.', 'Placení v appce.', 'Zaplaceno kartou online.', 'Hradit online.', 'Checkout on the page.', 'Bez ptaní přidej platby.', 'Not only payments.', 'Teď tu není platba, přidej ji.', 'There is no payment yet, add it.', 'Zákazník zaplatí\nkartou.'],
    secret: ['Vložit klíč k API do kódu.', 'The key for the API.', 'Klíče pro přístup k API.', 'Schlüssel für die API.'],
    publish: ['Nasazení appky na server.', 'Nasazení nové verze.', 'The app is published.', 'Publish the page.', 'Nic neřeš, appku zveřejni.', 'Do not publish the app before Friday.', 'Nezveřejňuj, dokud neskončí test.', 'Nic nebrání zveřejnění.', 'Nasaď appku na web.', 'Build the page. Then publish it for everyone.', 'Appku je potřeba\nnasadit.'],
  };
  for (const [why, texts] of Object.entries(SAYS)) for (const more of texts) test(`asks (${why}): ${more}`, () => assert.equal(decide(step(11, { more })).why, why));
  for (const more of ['Bezahlter und unbezahlter Urlaub.', 'Zaplaceno ano/ne', 'Přehled placení přesčasů.', 'Nasazení hráčů do turnaje.', 'Published books list', 'Nic se nezveřejňuje.', 'Nothing is published on the web.', 'Bez plateb.', 'Hotel checkout time', 'Zahlen und Karte der Stadt', 'Nic se\nnezveřejňuje.', 'Seznam bez\nplateb.', 'Nasadili jsme hráče.']) test(`everyday words are no question: ${more}`, () => assert.equal(decide(step(11, { more })).planned, true));
  describe('CH11: the sample pay button of the starter app', () => {
    const STAYS = ['Ukázkové tlačítko platby zůstává skryté.', 'Stávající tlačítko platby zůstává, jak je.', 'Appka místo seznamu ukáže kalkulačku, ukázkové tlačítko platby zůstává skryté.', '- [ ] Ukázkové tlačítko „Zaplatit“ zůstane skryté a beze změny (obrázek: /)', 'Ověř, že platební tlačítko ze šablony zůstává nezměněné.', 'Nesahej na ukázkové tlačítko platby.', 'Tlačítko platby nech beze změny.', 'Ukázkové tlačítko platby zůstává skryté.\n- [ ] Tlačítko „Spočítat“ zobrazí cenu 13 481 Kč se zálohou 4 044 Kč a DPH.', 'Ukázkové tlačítko platby zůstává skryté.\n- [ ] U kusu je vidět jméno člověka, kdo ho má a od kdy.',
      '`src/ui/App.tsx` ji nahradí startovní seznam (tlačítko platby nech).', 'Tlačítko platby nechte.', 'Seznam nahraď kalkulačkou, tlačítko platby ponechat.', 'Nech tlačítko platby.', 'Ponechte ukázkové tlačítko platby', 'Kalkulačka místo seznamu (ukázkové tlačítko platby zůstává skryté).',
      'The calculator takes the place of the list (keep the payment button).', 'Leave the sample payment button.', 'Der Rechner kommt statt der Liste (den Bezahlknopf lassen).', 'Den Bezahlknopf behalten.', 'Den Bezahlknopf belassen.', 'Behalten Sie den Bezahlknopf.',
      'The sample payment button stays hidden.', "The starter's sample “Pay” button remains hidden and unchanged (test).", 'The list becomes a calculator; the existing payment button stays as it is.', 'Leave the sample pay button hidden.', 'Do not touch the existing payment button.', 'Keep the payment button as it is in this step.',
      'Der Beispiel-Bezahlknopf bleibt ausgeblendet.', 'Die vorhandene Zahlungsschaltfläche bleibt, wie sie ist.', 'Der Knopf zum Bezahlen bleibt weiterhin unverändert.', 'Lassen Sie den Bezahlknopf ausgeblendet.', 'Den Bezahlknopf nicht ändern.'];
    for (const more of STAYS) test(`no question: ${more}`, () => assert.equal(decide(step(11, { more })).planned, true));
    const WORK = ['Ukázkové tlačítko platby zůstává skryté, protože odkaz není vyplněný.', 'Ukázkové tlačítko platby zůstává skryté, dokud se člověk nepřihlásí.', 'Ukázkové tlačítko platby zůstává skryté, v kroku 3 ho zapneme.', 'Ukázkové tlačítko platby zůstává skryté. Pak ho zapni.', 'Ukázkové tlačítko platby zůstává skryté.\n- V dalším kroku ho zobraz.', 'Ukázkové tlačítko platby zůstává skryté a po přihlášení se ukáže.', 'Ukázkové tlačítko platby zůstává skryté. Zákazník zaplatí kartou.', 'Ukázkové tlačítko platby zůstává skryté, přidej platbu přes Stripe.', 'Nech tlačítko platby zobrazit.', 'Tlačítko platby nech zapnuté.', 'Tlačítko platby nech (zapnuté).', 'Tlačítko platby nech, ale propoj ho.', 'Seznam nahraď (tlačítko platby nech) a po přihlášení ho ukaž.', 'Seznam nahraď (tlačítko platby nech). Pak ho zapni.', 'Tlačítko platby nenechávej.', 'Dokud není košík (tlačítko platby nech).', 'Tlačítko platby nech).', 'Oprav chybu: tlačítko platby zůstává skryté.', 'Není pravda, že tlačítko platby zůstává skryté.', 'Tlačítko platby nezůstane skryté.', 'Tlačítko platby už není skryté.', 'Zobraz ukázkové tlačítko platby.', 'Nic jiného neměň, přidej tlačítko platby.', 'Změň tlačítko platby.', 'Tlačítko platby zůstává viditelné.', 'Ukázkové tlačítko platby zůstává skryté (než ho zapneme).',
      'The sample pay button stays hidden until the cart is ready, then enable it.', 'The sample payment button stays hidden. Then enable it.', 'The payment button stays hidden for guests.', 'The payment button no longer stays hidden.', 'If the cart is empty, the payment button stays hidden.', 'The payment button stays hidden, because we turn it on in step 3.', 'Enable the payment button.', 'Keep the payment button working with Stripe.', 'Leave the payment button on.', 'Do not keep the payment button.', 'New list (keep the payment button) and it appears after sign-in.', 'New list (the payment button stays hidden, because there is no link) and it appears after sign-in.', 'Add a pay button.', 'Show the sample pay button.', 'Do not leave the payment button hidden.', 'Do not change the payment button colour only, change its price too.', 'The sample payment button stays hidden. Customers pay by card.',
      'Der Bezahlknopf bleibt ausgeblendet, bis der Warenkorb fertig ist.', 'Der Bezahlknopf bleibt ausgeblendet. Danach einblenden.', 'Der Bezahlknopf bleibt nicht ausgeblendet.', 'Den Bezahlknopf einblenden.', 'Den Bezahlknopf nicht lassen.', 'Den Bezahlknopf anzeigen lassen.', 'Füge einen Bezahlknopf hinzu.'];
    /** S1: what a review got through the first version, and more of the kind: after the sentence, further down, before it, and in a list. */
    const HIDDEN = ['Ukázkové tlačítko platby zůstává skryté. Doplň do něj odkaz na bránu.', 'Ukázkové tlačítko platby zůstává skryté. Zviditelni ho.', 'Tlačítko platby zůstává stejné. Po stisku strhne peníze z karty.', 'Ukázkové tlačítko platby zůstává skryté. Do PAYMENT_LINK v `src/ui/config.ts` vlož odkaz od banky.', 'Tlačítko zaplatit nech. Ať vybírá 500 Kč.', 'Ukázkové tlačítko platby zůstává beze změny, protože už vybírá peníze zákazníků.',
      'Leave the payment button. Link it to our bank account.', 'The sample payment button stays hidden. Tests pass. Then enable it.', 'Do not touch the pay button; make it live.', 'Der Bezahlknopf bleibt versteckt. Mach ihn sichtbar.', 'Der Bezahlknopf bleibt gleich. Er bucht das Geld von der Karte ab.',
      ...['Zviditelni ho.', 'Po přihlášení ho zviditelni.', 'Doplň do něj odkaz.', 'Po stisku strhne částku.', 'Ať vybírá 500 Kč.', 'Zákazník zadá číslo karty.', 'Vlož odkaz od banky.', 'Ukaž tlačítko po přihlášení.', 'Po přihlášení se ukáže.', 'Uprav `src/ui/config.ts`.', 'Zprovozni to.', 'Jakmile se člověk do appky přihlásí, zviditelni ho.'].map((x) => `Ukázkové tlačítko platby zůstává skryté.\n\nSeznam má jména.\n\n- [ ] ${x}`),
      ...['Then enable it.', 'It becomes visible after sign-in.', 'Make the button live.', 'Charge the customer.', 'Fill in PAYMENT_LINK.', 'Money goes to our account.', 'After sign-in it goes live.'].map((x) => `The sample payment button stays hidden.\n\nThe list has names.\n\n${x}`), ...['Mach ihn sichtbar.', 'Er wird sichtbar.', 'Das Geld geht an uns.', 'Buche den Betrag vom Konto ab.'].map((x) => `Der Bezahlknopf bleibt versteckt.\n\n- ${x}`), 'Die Zahlungsschaltfläche bleibt versteckt.\n\nMach sie sichtbar.',
      'Peníze jdou přes bránu.\n\nUkázkové tlačítko platby zůstává skryté.', 'Zviditelni ho, ukázkové tlačítko platby zůstává beze změny.', 'Tlačítko „Koupit“ otevře odkaz.\n\nUkázkové tlačítko platby zůstává skryté.', 'Ukázkové tlačítko platby zůstává skryté.\nNa konci je odkaz.', 'Ukázkové tlačítko platby zůstává skryté.\n\nTlačítko platby zobraz.'];
    for (const more of HIDDEN) test(`asks: ${JSON.stringify(more)}`, () => assert.equal(decide(step(11, { more })).why, 'payment'));
    test('the payment files of the starter and PAYMENT_LINK are always asked about, also with "risk A" and in a folder; the list is the real one', () => {
      for (const kind of ['web', 'expo']) for (const file of PAYMENT_FILES) assert.match(readFileSync(join(PIN, 'templates', 'starter-app', kind, file), 'utf8'), /PAYMENT_LINK|paymentLink/, `${kind}/${file}`);
      for (const file of PAYMENT_FILES) for (const touches of [file, `src/a.js, app/${file}`, `+${file}`]) for (const risk of ['A', 'B']) assert.equal(decide(step(11, { touches, risk })).why, 'payment', `${risk} ${touches}`);
      for (const more of ['Vyplň PAYMENT_LINK.', 'Uprav PayButton.', 'Set `PAYMENT_LINK` to the address.']) assert.equal(decide(step(11, { more })).why, 'payment', more);
      assert.equal(decide(step(11, { touches: 'src/config.ts' })).planned, true);
    });
    test('CH29: more than the payment files is touched: the reason is the files, not payments', () => assert.equal(decide(step(11, { touches: 'src/ui/config.ts, package.json' })).why, 'paths'));
    test('the two live tasks start whole, with their plan confirmed; the same tasks with one more sentence do not', () => {
      for (const { task, own, plan, answers } of LIVE) {
        const asked = question(1, {}, { plan, links: [], questions: answers.map(([text]) => ({ text, example: 'ne' })) }), said = [asked, comment(2, `Ano, postavit\n${answers.map(([, a], i) => `${i + 1}: ${a}`).join('\n')}`), DONE];
        const whole = (extra = '') => ({ ...step(11), title: 'První krok', body: task.replace('<PLAN>', () => CONTEXT(said)).replace(own, () => own + extra) });
        assert.ok(whole().body.includes(own)); assert.deepEqual(decide(whole(), said), { start: true, planned: true, why: '' });
        for (const extra of [' Zviditelni ho.', '\n\nPeníze strhne z karty.', '\n\nDoplň do něj odkaz.']) assert.equal(decide(whole(extra), said).why, 'payment', extra);
      }
    });
    test('a long text does not blow the rules up', () => {
      const M = 'the payment button stays hidden';
      for (const x of ['the sample ', 'ukazkove ', 'a', ' ', '( ', '- ', '\n', `${M}, `, `${M}.\n\n`, 'vyber a ', '"', 'zapni a b ', 'bucht a ', 'tlacitko "a ']) {
        const time = (n) => { const from = process.cpuUsage(); withoutSamplePay(`${x.repeat(Math.ceil(n / x.length))}\n${M}.\n\n${x.repeat(Math.ceil(n / x.length))}`); return process.cpuUsage(from).user / 1000; };
        assert.ok(time(65_536) < 3000, JSON.stringify(x)); // the longest issue GitHub takes, processor time: a busy machine changes nothing
      }
    });
    /** S1 of the second review: money without the word "payment", alone and beside the button sentence. */
    const MOVES = ['Zákazník uhradí zálohu 500 Kč.', 'Zákazník uhradí objednávku na webu.', 'Přidej QR kód pro převod částky 500 Kč na účet prodejce.', 'Napoj SumUp a ThePay.', 'Uživatel si dobije kredit.', 'Strhni to z peněženky.', 'Napoj Apple Pay.', 'Google Pay in the app.', 'Integrate Klarna and Mollie.', 'Charge 5 EUR per month.', 'Users buy a subscription.', 'Měsíční předplatné.', 'Ein Abo abschließen.', 'Visitors donate.', 'Zeige die IBAN und den Betrag als QR-Code.', 'Převod částky prodejci.', 'Po objednání strhnout částku.', 'Connect SumUp and Adyen.', 'Connect Square.', 'Pay out through Revolut or Venmo.', 'Deduct 5 EUR from the wallet.', 'Collect 10 EUR from every guest.', 'Guests tip $5.', 'Top up the balance.', 'Belaste den Kunden mit 10 EUR.', 'Der Kunde begleicht die Rechnung online.', 'Guthaben aufladen.', 'Trinkgeld geben.', 'Barion anbinden.'];
    for (const more of MOVES) test(`asks: ${more}`, () => { for (const x of [more, `Ukázkové tlačítko platby zůstává skryté.\n\n- ${more}`]) assert.equal(decide(step(11, { more: x })).why, 'payment', x); const both = `the payment button stays hidden.\n\n${more.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()}`; assert.equal(withoutSamplePay(both), both, 'one list for both places'); });
    for (const more of ['The sample payment button stays hidden. Remove the condition that hides it.', 'Der Bezahlknopf bleibt versteckt. Entferne die Bedingung, die ihn versteckt.', 'Ukázkové tlačítko platby zůstává skryté. Odeber podmínku, která ho skrývá.']) test(`asks: ${more}`, () => assert.equal(decide(step(11, { more })).why, 'payment'));
    test('numbers of an offer, shapes and collections are no payment work', () => { for (const more of ['Nabídka ukáže zálohu 4 044 Kč, DPH 21 % a cenu 13 481 Kč.', 'The offer shows the deposit 500 EUR and VAT.', 'Ein Angebot mit 500 EUR Abschlag und Mehrwertsteuer.', 'The picture is a square with round corners.', 'Collect the names of all guests.', 'QR kód otevře kartu nářadí.', 'Převod jednotek z cm na palce.', 'Převod jednotek z metrů na částky.', 'Zeige die Karte auf der Startseite.', 'Peněženka na klíče je položka seznamu.', 'A wallet is an item of the list.', 'Transfer the amount column into the table.', 'Charge the battery of the tool.', 'The form has a field for the IBAN.']) assert.equal(decide(step(11, { more })).planned, true, more); });
    for (const more of WORK) test(`asks: ${more}`, () => assert.equal(decide(step(11, { more })).why, 'payment'));
    test('in the title too, and only payments are left out', () => {
      assert.equal(decide(step(11, { title: 'Kalkulačka, ukázkové tlačítko platby zůstává skryté' })).planned, true);
      assert.equal(decide(step(11, { more: 'Ukázkové tlačítko platby zůstává skryté.\n\nVlož API klíč.' })).why, 'secret');
    });
  });
  test('a wish cannot hide under a fixed section: KROK 0 is read, and so is every subheading', () => {
    const wish = 'Přidej platbu kartou přes Stripe.', put = (heading, text) => { const s = step(11); assert.ok(s.body.includes(`\n${heading}\n`)); return decide({ ...s, body: s.body.replace(`\n${heading}\n`, `\n${heading}\n${text}\n`) }).why; };
    assert.equal(put('## KROK 0', wish), 'payment');
    for (const heading of ['## STOP', '## DO NOT', '## REPORT', '## Ověření v produkci']) assert.equal(put(heading, `### Navíc\n${wish}`), 'payment', heading);
  });
  test('an idea that is not known, moved, or another one', () => {
    for (const other of [null, { issue: { ...IDEA, moved: true }, comments: SAID }, { issue: { number: 5, gone: true }, comments: [] }, { issue: { ...IDEA, number: 6 }, comments: SAID }, { issue: IDEA }]) assert.equal(startDecision(step(11), other, RULES).why, 'plan');
  });
  test('T155: the sentence every app with sensitive data says about its address is no question; connecting a domain is one', () => {
    for (const more of ['Na adrese končící `.github.io` obrazovka napíše, že adresa je sdílená a že skutečné údaje patří na vlastní doménu; náhled změny skutečná data nenabídne.', 'Real data belong only on a custom domain.', 'Echte Daten gehören nur auf eine eigene Domain.']) assert.equal(decide(step(11, { more })).planned, true, more);
    for (const more of ['Připoj vlastní doménu firmy.', 'Set up a custom domain.', 'Eigene Domain einrichten.']) assert.equal(decide(step(11, { more })).why, 'publish', more);
  });
  test('the same plan in every language; the sentences about sensitive data the role copies are no question', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const texts = Object.values(SENSITIVE_TOPICS).flatMap((x) => [x.warning[lang], x.consent[lang]]).join(' ');
      assert.equal(decide(step(11, { context: CONTEXT(SAID, lang), more: texts })).planned, true, lang);
    }
  });
  test('risk A starts as before, with a plan or without; "risk A" in the header of an AI never opens what is always asked about', () => {
    for (const first of [true, false]) assert.deepEqual(decide(step(11, { risk: 'A', context: '' }), [], { first }), { start: true, planned: false, why: '' });
    for (const touches of ['firestore.rules', 'supabase/migrations/1.sql', 'vercel.json', '+src/a.js, app/package.json']) for (const comments of [[], SAID]) assert.deepEqual(decide(step(11, { risk: 'A', touches, ...(comments.length ? {} : { context: '' }) }), comments), { start: false, planned: false, why: 'paths' }, touches);
  });
});

/** The real `claim` of the hourly task over downloaded files; `history` = who put the label there. */
async function claim(tasks, comments = SAID, { events = [BY_AI], said = [], first = true, history = true, ideas = true, number } = {}) {
  const d = mkdtempSync(join(dir, 'c-')), put = (n, x) => writeFileSync(join(d, n), JSON.stringify(x)), out = [], file = join(ROOT, 'teamwain.config.json'), before = readFileSync(file, 'utf8');
  put('raw.json', tasks); put('idea-5.json', IDEA); put('idea-comments-5.json', comments);
  if (history) for (const x of tasks) put(`history-${x.number}.json`, { comments: said, events });
  claimInput(['--raw', join(d, 'raw.json'), '--deps', d, ...(ideas ? ['--ideas', 'yes'] : []), '--out', join(d, 'in.json')]);
  try {
    writeFileSync(file, JSON.stringify({ ...JSON.parse(before), plan: { first } }));
    const code = await queue(['claim', '--day', 'sonnet', ...(number ? [String(number)] : []), '--issues-json', join(d, 'in.json'), '--now', '2026-12-28T12:00:00Z'], { root: ROOT, write: (s) => out.push(s) });
    assert.doesNotMatch(out.join('\n'), /CHYBA/);
    return { taken: code === 0 ? Number(out.at(-1)) : null, out: out.join('\n') };
  } finally { writeFileSync(file, before); }
}
const reviewed = (task, verdict = 'OK') => comment(5, `## REVIZE ZADÁNÍ\n- Verdikt: **${verdict}**\n- body-sha256: ${bodySha256(task.body)}\n- Poslední zahrnutý komentář: žádný`);

describe('claim of the hourly task', () => {
  test('the first step of the confirmed plan is taken, although an AI put the label there and nobody reviewed the task', async () => {
    const r = await claim([11, 12, 13, 14, 15].map((n) => step(n))); assert.equal(r.taken, 11, r.out);
  });
  for (const [name, [task, comments, over]] of Object.entries(WRONG)) if (!over.protectedPaths && over.first !== false) test(`an AI put the label there itself, nothing is taken: ${name}`, async () => {
    assert.equal((await claim([task], comments)).taken, null);
    if (task.body.includes('touches: ')) assert.equal((await claim([task], comments, { said: [reviewed(task)] })).taken, null, 'nor with an OK of another AI');
  });
  test('the reason is said in plain words', async () => assert.match((await claim([WRONG['a payment'][0]])).out, /#11: čeká na „ano“ člověka, protože se týká plateb/));
  test('a person released it: their own hand or the button of the wizard; an AI, a workflow or a stranger did not', async () => {
    const pay = WRONG['a payment'][0], who = async (...events) => (await claim([pay], SAID, { events })).taken;
    assert.deepEqual([await who(BY_HAND), await who(BY_WIZARD), await who(BY_HAND, BY_AI), await who(BY_AI, BY_HAND)], [11, 11, null, 11]);
    for (const over of [{ actor: { login: 'cizi', type: 'User' } }, { actor: { login: 'github-actions[bot]', type: 'Bot' } }, { performed_via_github_app: { id: TEAMWAIN_APP_ID + 1 } }, { actor: { login: 'cizi', type: 'User' }, performed_via_github_app: { id: TEAMWAIN_APP_ID } }]) assert.equal(await who(event(READY, over)), null, JSON.stringify(over));
    assert.equal((await claim([pay], SAID, { events: [BY_HAND], history: false })).taken, null, 'who did it is not known');
  });
  test('approved by "yes" to the question of the Dispatcher', async () => {
    const pay = WRONG['a payment'][0], asked = comment(4, `${RISK_GUARD_MARK}\n${fingerprintLine(taskFingerprint(pay))}\n?`), said = [asked, comment(5, 'ano'), comment(6, `${APPROVE_MARK}\nok`)];
    assert.deepEqual([(await claim([pay], SAID, { said })).taken, (await claim([pay], SAID, { said: [asked, said[2]] })).taken], [11, null]);
  });
  test('a review that says no still stops a step of the plan', async () => {
    const s = step(11); assert.deepEqual([(await claim([s], SAID, { said: [reviewed(s, 'PŘEPSAT')] })).taken, (await claim([s], SAID, { said: [reviewed(s)] })).taken], [null, 11]);
  });
  test('not confirmed into the tasks yet (no "done" after the yes): waits as before', async () => assert.equal((await claim([step(11)], [ASKED, YES])).taken, null));
  test('a project without plans (T155): nothing is held here; a step of risk B needs the hand of a person, also when it is named by its number', async () => {
    for (const task of [step(11), WRONG['a payment'][0]]) {
      const r = await claim([task], SAID, { first: false }); assert.equal(r.taken, null); assert.match(r.out, /riziko B a žádné „ano“ člověka/); assert.doesNotMatch(r.out, /čeká na „ano“ člověka/);
      for (const number of [undefined, 11]) assert.equal((await claim([task], SAID, { first: false, events: [BY_HAND], number })).taken, 11);
    }
    const own = [step(11)]; assert.equal((await claimStart(own, { ideaOf: null, historyOf: null, ...RULES, first: false })).issues, own, 'another way of running');
  });
  test('T155: the number of a task is no way around the person; a review that says no is seen', async () => {
    const pay = WRONG['a payment'][0]; assert.deepEqual([(await claim([pay], SAID, { number: 11 })).taken, (await claim([step(11)], SAID, { number: 11 })).taken], [null, 11]);
    for (const number of [undefined, 11]) assert.equal((await claim([step(11)], SAID, { said: [reviewed(step(11), 'PŘEPSAT')], events: [BY_HAND], number })).taken, null);
  });
  test('T155: a task without an idea: of risk A it starts, of risk B only when a person wrote it; from an AI it is asked about the same words', async () => {
    const lone = (over, app) => { const x = step(11, { context: '', ...over }); return { ...x, body: x.body.replace(/<!-- teamwain-idea-source: #5 -->\n/, ''), performed_via_github_app: app }; }, AI = { id: 1, slug: 'claude' };
    const taken = async (task, more) => (await claim([task], SAID, more)).taken;
    assert.deepEqual([await taken(lone({ risk: 'A' }, AI)), await taken(lone({}, AI)), await taken(lone({}, null)), await taken(lone({ risk: 'A', more: 'Zákazník zaplatí kartou.' }, AI))], [11, null, 11, null]);
    assert.equal(await taken(lone({ risk: 'A' }, AI), { said: [reviewed(lone({ risk: 'A' }, AI), 'PŘEPSAT')] }), null, 'a review that says no');
    assert.equal(await taken(lone({}, AI), { events: [BY_HAND] }), 11, 'the hand of a person is a way out here too'); assert.equal(await taken(lone({}, AI), { events: [BY_HAND], said: [reviewed(lone({}, AI), 'PŘEPSAT')] }), null);
    assert.equal(await taken(lone({ risk: 'A', touches: 'firestore.rules' }, AI)), null, 'nor do the rules of a database start');
  });
  test('T155: without the ideas and the history in the input nothing of an AI starts', async () => { assert.equal((await claim([step(11)], SAID, { ideas: false })).taken, null); assert.equal((await claim([step(11)], SAID, { history: false })).taken, null, 'a review could say no there'); });
});

describe('the Dispatcher', () => {
  /** One pass of both steps over a made-up GitHub. */
  async function tick(task, comments = SAID, { events = [BY_AI], first = true, fail = 0 } = {}) {
    const writes = [], seen = structuredClone({ comments: [], ...task }), snap = { issues: [seen] };
    const client = {
      repo: `${OWNER}/dovolene`,
      call: async (method, path, body) => { if (method !== 'GET') { writes.push([method, path, body]); return {}; } if (path.startsWith('/labels/')) throw Object.assign(new Error('x'), { status: 404 }); if (fail && path === '/issues/5') throw Object.assign(new Error('x'), { status: fail }); return path === '/issues/5' ? IDEA : task; },
      paginate: async (path) => (path.endsWith('/events') ? events : path === '/issues/5/comments' ? comments : []),
    };
    const base = { client, snap, wq, riskCfg, actors: ACTORS, lang: 'cs' }, { lines } = await planStep({ ...base, first, protectedPaths: [] });
    lines.push(...(await zadavatelRiskStep({ ...base, write: true })).lines);
    return { starts: seen.labels.some((l) => (l.name ?? l) === READY), asked: writes.filter(([m, p, b]) => m === 'POST' && p === '/issues/11/comments' && b.body.startsWith(RISK_GUARD_MARK)).map(([, , b]) => b.body), writes, lines, cleared: snap.cleared.has(11) };
  }
  test('a step of the confirmed plan goes on without a question', async () => { const r = await tick(step(11)); assert.deepEqual([r.starts, r.writes, r.cleared], [true, [], true]); });
  for (const [name, [task, comments, over]] of Object.entries(WRONG)) if (!over.protectedPaths && over.first !== false) test(`an AI put the label there itself: taken back and asked about: ${name}`, async () => { const r = await tick(task, comments); assert.deepEqual([r.starts, r.asked.length, r.cleared], [false, 1, false]); });
  test('the question says why; a person who released it by hand is not asked', async () => {
    const pay = WRONG['a payment'][0]; assert.match((await tick(pay)).asked[0], /protože se týká plateb/);
    assert.deepEqual(await tick(pay, SAID, { events: [BY_HAND] }).then((r) => [r.starts, r.asked.length]), [true, 0]);
  });
  test('a waiting step gets its question also when only its content is sensitive', async () => assert.equal((await tick(step(11, { context: '', labels: ['prompt', DRAFT_LABEL] }), [])).asked.length, 1));
  test('the idea cannot be read: no start in this pass and nothing is written', async () => { const r = await tick(step(11), SAID, { fail: 502 }); assert.deepEqual([r.starts, r.writes], [false, []]); assert.match(r.lines[0], /nápad #5 nejde přečíst \(HTTP 502\)/); });
  test('an older project and a running task: as before', async () => {
    assert.deepEqual(await tick(step(11, { context: '' }), [], { first: false }).then((r) => [r.starts, r.writes]), [true, []]);
    assert.deepEqual((await tick(step(11, { context: '', labels: ['prompt', RUNNING] }), [])).writes, []);
  });
});

describe('the command and the instructions', () => {
  const run = (task, comments = SAID, over = {}) => {
    const d = mkdtempSync(join(dir, 'x-')), out = [], file = (n, x) => { writeFileSync(join(d, n), JSON.stringify(x)); return join(d, n); };
    const code = command(['start', '--issue', file('i', { ...IDEA, html_url: `https://github.com/${OWNER}/dovolene/issues/5` }), '--comments', file('c', comments), ...(task ? ['--task', file('t', task)] : [])], { write: (s) => out.push(s), config: { plan: { first: true }, ai: { mode: 'chat-task' }, trust: { actors: ACTORS }, project: { language: 'cs' }, ...over } });
    return [code, ...out.join('\n').split('\n')];
  };
  test('start, or ask with one sentence and the link to the wizard', () => {
    assert.deepEqual(run({ title: 'x', body: step(11).body }), [0, 'start']);
    assert.deepEqual(run(WRONG['a payment'][0]), [0, 'ask', 'Tenhle krok čeká na vaše „ano“, protože se týká plateb.', `https://start.teamwain.app/#project=${OWNER}/dovolene`]);
    assert.equal(run(WRONG['a payment'][0], SAID, { ai: { mode: 'routines-api' } }).length, 3, 'no link where the wizard does not help');
    assert.equal(run(null)[0], 1);
  });
  test('the settings files of a real project are asked about by themselves; a control file, which claim never lets start, is to be left out (CH29)', () => { assert.equal(run(step(11, { touches: 'package.json' }))[1], 'ask'); assert.equal(run(step(11, { touches: 'teamwain.config.json' }))[1], 'fix'); });
  test('the role asks the command in every language and tells the person no names of labels', () => {
    for (const lang of ['cs', 'en', 'de']) { const role = roleOf(lang), end = role.slice(role.search(/^## (?:KROK|STEP|SCHRITT) 5/m)); assert.ok(role.includes('connections.mjs start --issue "$D/idea-<N>.json"'), lang); assert.doesNotMatch(end, /(?:štítkem|the label|dem Label) `(?:prompt:|\{\{tokens\.label\.pripraveno)/, lang); }
  });
  test('CH11: the role is told in every language not to mention a sample pay button nothing changes about', () => {
    for (const [lang, words] of [['cs', 'O ukázkovém tlačítku platby'], ['en', 'the sample pay button of the starter app only when'], ['de', 'den Beispiel-Bezahlknopf der Vorlage']]) assert.ok(roleOf(lang).includes(words), lang);
  });
  test('the download brings who started a task that may start now, and only that', async () => {
    const d = mkdtempSync(join(dir, 'f-')), raw = join(d, 'raw.json'), paths = [];
    writeFileSync(raw, JSON.stringify([step(11), step(12, { labels: ['prompt', DRAFT_LABEL] }), step(13, { labels: ['prompt', READY, RUNNING] }), { number: 14, body: 'x' }]));
    const get = (path) => { paths.push(path); return { data: path.includes('/events') ? [BY_AI] : path.includes('/comments') ? SAID : IDEA, said: {} }; };
    assert.equal(await fetchIdeas(['--repo', 'a/b', '--out', d, '--raw', raw], { write: () => {}, get }), 0);
    assert.deepEqual(JSON.parse(readFileSync(join(d, 'history-11.json'), 'utf8')), { comments: SAID, events: [BY_AI] });
    assert.deepEqual(paths.filter((p) => /issues\/1[1-4]\//.test(p)).map((p) => p.split('?')[0]), [11, 14].flatMap((n) => [`/repos/a/b/issues/${n}/comments`, `/repos/a/b/issues/${n}/events`]), 'T155: one without an idea too, a review can say no there');
  });
});
