// core/connections/start.mjs — T152 (#1338): the "yes" of a person to the plan of an app starts the steps made from that plan. The ONE decision "may this step start without another question": the role Zadavatel asks it before it creates a task
// (bin/connections.mjs `start`), and both places that take work ask it again: `claim` (claimStart) and the Dispatcher (planStep), so a ready label set by an AI starts nothing by itself. Only for a project that builds from a plan (`plan.first`); any other works as before.
// The "yes" comes only from connectionState (facts of the GitHub API); no text of an AI can stand in for it. Everything not known = ask.
import { approvalOf, queuedLabelOf, releasedByPerson } from '#core/dispatch/approve-reply.mjs';
import { ideaSourceOf, taskRisk } from '#core/dispatch/dispatch-zadavatel.mjs';
import { labelsOf } from '#core/dispatch/work-shared.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { reviewProblems } from '#core/queue/night-claim.mjs';
import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { forbiddenTouches } from '#core/risk/risk.mjs';
import { isMoved } from './closed.mjs';
import { lookContext } from './look.mjs';
import { planContext } from './plan.mjs';
import { PAY_WORK, touchesPayment, withoutSamplePay } from './sample-pay.mjs';
import { connectionState, taskText } from './state.mjs';
import { correctedAt } from './touches-mark.mjs';
import { TEAMWAIN_APP_ID } from './wizard-app.mjs';

/** Always a question, whatever `b.paths` of the project says: control files, and settings of the app wherever they lie (the rules of a database decide who sees the data). `protectedPaths` (its settings files) are added by the caller. */
const ALWAYS_ASK = ['.github/**', '.claude/**', '**/.claude/**', '**/.env*', 'teamwain.config.json', 'deploy/*.json',
  ...['*.rules', 'database.rules.json', 'firebase.json', '.firebaserc', 'supabase/migrations/**', 'supabase/config.toml', 'wrangler.toml', 'wrangler.json', 'wrangler.jsonc', 'vercel.json', 'netlify.toml', 'docker-compose*.yml', 'docker-compose*.yaml',
    '.gitlab-ci.yml', '.vscode/**', 'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', '*.config.js', '*.config.mjs', '*.config.cjs', '*.config.ts', 'tsconfig*.json'].map((p) => `**/${p}`)];
/** Things a "yes" to a plan never covers, by the words of the step itself (lower case, no diacritics). A false hit costs one question. */
const TOPICS = {
  payment: new RegExp(`${/\bpayment_?\w|\bpaybutton|\b(?:plateb|platb|zaplat|zaplaceni\b|platit\b|placeni\b(?! (?:prescas|dovolen|voln|svatk|nemocensk|hodin)))|\b(?:plati|zaplacen|u?hra[dz])\w* [^.!?\n]{0,30}?\b(?:kartou|online|pres branu)\b|\bpayments?\b|\bpay (?:by|with|online|button)\b|(?<!git )\bcheckout\b|credit card|\bpaypal\b|\bstripe\b|\bgopay\b|\bcomgate\b|\b(?:an|voraus|karten|online)?zahlung|bezahl(?:en|ung|[- ]?(?:knopf|button|schaltflache))\b|\bkarte zahlen\b|\bzahlen (?:sie )?(?:mit|per) (?:\w+ )?karte\b|kreditkart/.source}|\\b(?:${PAY_WORK.join('|')})(?![a-z0-9])`, 'g'),
  secret: /\bsecrets?\b|tajemstv|\btajn\w+ klic|\bapi[ -]?(?:key|klic|token|schlussel)|\b(?:klic\w*|keys?|token\w*|schlussel) (?:k|ke|pro|od|for|to|of|fur|zu|zur) (?:\w+ ){0,2}api\b|\b(?:pristupov\w+|access|soukrom\w+|private|zugangs)[ -]?(?:klic|key|token|schlussel)|geheimnis/g,
  rights: /\b(?:opravneni|permissions?|rechte|berechtigung\w*) (?:projektu|repozitare|na githubu|of the (?:project|repository)|on github|des projekts|auf github)|project permissions?|projektberechtigung|trust\.actors|github actions|branch protection/g,
  publish: /\bnasad(?:it|i|te|ime)?\b|\bnasazen\w*|(?:\bne)?zverejn|\bpublikov|\bdeploy|\bpublish (?:it|this|the)\b|\bpublish\w*|veroffentlich|\bapp store\b|\bgoogle play\b|\bvlastni domen|custom domain|eigene domain/g,
};
/** Words with an everyday meaning too ("nasazení hráčů", "published books"): they count only when the same sentence speaks about the app, its page or a place it runs at. */
const EVERYDAY = /^(?:nasazen|publish(?! )|checkout)/;
const APP = /\b(?:app\w*|aplikac\w*|web\w*|strank\w*|sites?|pages?|online|internet\w*|produkc\w*|production|provoz\w*|server\w*|hosting\w*|verz\w*|versions?|vercel|netlify|firebase|cloudflare|github|e-?shop\w*|shop|cart|kosik\w*)\b/;
/** T155: an own domain is asked about only when the step connects one. The block `consent` tells every app with sensitive data to say that such data belong on an own domain (seen live: that sentence stopped a step of a confirmed plan). */
const DOMAIN = /^(?:vlastni domen|custom domain|eigene domain)/;
const CONNECTS = /\b(?:pripoj|napoj|nastav|kup|zarid|(?:za)?registruj|connect|set ?up|configure|buy|register|verbind|einricht|kauf|registrier)/;
/** A denial counts only right before the word ("nothing is published", "bez plateb"); "do not ask, publish it", "not only", "not before Friday" or "there is none, add it" is no denial. */
const DENIED = /\b(?:nic|nikdy|zadn\w+|bez|nebud\w+|neni|nejsou|nesmi|ani|not?|never|nothing|without|nichts?|nie|kein\w*|ohne)(?: (?:se|is|are|be|will be|gets?|wird|werden))? $/;
const LIMITED = /\b(?:pridej\w*|pridat|dopln\w*|add|hinzufug\w*|dokud|driv\w*|nez|pred|jen|pouze|krome|until|before|unless|except|only|bis|bevor|vor|ausser|nur)\b/;
/** Does the text really speak about the topic? */
function speaksOf(pattern, text) {
  return [...text.matchAll(pattern)].some((m) => {
    const before = text.slice(0, m.index).split(/[.!?\n]/).pop(), after = text.slice(m.index + m[0].length).split(/[.!?\n]/, 1)[0];
    if (EVERYDAY.test(m[0]) && !APP.test(`${before} ${after}`)) return false;
    if (DOMAIN.test(m[0]) && !CONNECTS.test(`${before} ${after}`)) return false;
    return !(m[0].startsWith('nezverejn') || DENIED.test(before)) || LIMITED.test(after);
  });
}
/** The proposal of the look (templates/<lang>/routines/zadavatel.md STEP 3): the person chooses it. */
const DESIGN_MARK = '<!-- teamwain-design-system -->';
const linesOf = (text) => String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd());
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Sections every task has, with the same words about secrets and deployment in each: they say what NOT to do. KROK 0 is not one of them: it says what to do. */
const FIXED = ['production', 'stop', 'doNot', 'report'].flatMap((s) => LANGUAGES.map((l) => emit(`section.${s}`, l)));
/** What the step says about itself: without the fixed sections (each ends at the next heading of any level) and the lines the person confirmed in the plan. */
function ownWords(task, confirmed) {
  const known = new Set(confirmed);
  let skip = false;
  const text = plain([task.title ?? '', '', ...linesOf(task.body).filter((l) => { if (/^\s{0,3}#{1,6}\s/.test(l)) skip = FIXED.some((h) => l === h || l.startsWith(`${h} `)); return !skip && !known.has(l); })].join('\n'));
  return text.replace(/^(?!\s*#)(.+)\n(?=[a-z])/gm, '$1 '); // a sentence may be wrapped; a list, a heading and an empty line stay apart
}

/** The words on the proposed main screen are a proposal of the AI: a topic the plan itself never speaks about, or says it will not have, is asked about (a payment button in an app without payments). A topic the person agreed to in the plan is not asked about twice; the reason for the look builds nothing. */
function screenCovered(plan, lang) {
  const screen = plain(lookContext(plan.look, lang).at(-1)), agreed = plain([...plan.does, ...plan.areas, ...plan.steps].join('\n')), refused = plain(plan.not.join('\n'));
  return Object.values(TOPICS).every((topic) => !speaksOf(topic, screen) || (speaksOf(topic, agreed) && !speaksOf(topic, refused)));
}

/** The lines every step of a confirmed plan has to carry, in the language they were written in: the block of the plan in one piece, and the answers of the person. [] = this text does not carry them. */
function planIn(body, found) {
  const text = linesOf(body);
  for (const lang of LANGUAGES) {
    const heading = `### ${t('connections.plan.task.title', {}, lang)}`, block = planContext(found.plan, lang), whole = taskText(found, lang), context = linesOf(whole.context);
    if (text.filter((l) => l === heading).length !== 1 || !text.join('\n').includes(`\n${block.join('\n')}\n`)) continue;
    const held = found.plan.look && !screenCovered(found.plan, lang) ? lookContext(found.plan.look, lang).at(-1) : null;
    if (context.every((l) => text.includes(l) || l === '')) return [...context, ...linesOf(whole.criteria)].filter((l) => l && l !== held);
  }
  return [];
}

/** Do the paths alone let it start? A folder, a wildcard, `shared` / `removes`, a broken header: not known = no. */
function pathsAreClean(body, { wq, riskCfg, protectedPaths = [] }) {
  const { meta, errors } = parseMeta(body, wq);
  if (!meta || errors.length || meta.shared?.length || meta.removes?.length || taskRisk(body, { wq, riskCfg }).level !== 'A') return false;
  return meta.touches.every((p) => !/[*?[\]{}]|\/$/.test(p)) && forbiddenTouches(meta.touches, [...ALWAYS_ASK, ...protectedPaths]).length === 0;
}

/**
 * @param {object} task GitHub issue (or a draft of one: `title`, `body`) @param {{ issue: object, comments: object[] } | null} idea the idea it is made from; null = not known
 * @returns {{ start: boolean, planned: boolean, why: string }} `planned` = the confirmed plan covers it; `start` without it = risk A, as always; `why` = the key of the reason to ask (locales/<lang>/connections.json `start.why.*`)
 */
export function startDecision(task, idea, { first, actors, wq, riskCfg, protectedPaths }) {
  const ask = (why) => ({ start: false, planned: false, why });
  const riskA = parseMeta(task.body, wq).meta?.risk === 'A' && taskRisk(task.body, { wq, riskCfg }).level === 'A';
  if (!first) return riskA ? { start: true, planned: false, why: '' } : ask('risk');
  const found = idea?.issue && !idea.issue.moved && !idea.issue.gone && Array.isArray(idea.comments) && ideaSourceOf(task.body) === idea.issue.number ? connectionState(idea.issue, idea.comments, actors, { plan: true }) : null;
  const confirmed = found?.state === 'confirmed' ? planIn(task.body, found) : [];
  if (task.body.includes(DESIGN_MARK)) return ask('design');
  if (confirmed.length || riskA) { // else it is asked about anyway, and the lines of a plan that does not hold ("do not build: payments") would give a wrong reason
    const words = ownWords(task, confirmed), isPay = touchesPayment(parseMeta(task.body, wq).meta?.touches ?? []), topic = Object.keys(TOPICS).find((k) => speaksOf(TOPICS[k], k === 'payment' ? withoutSamplePay(words) : words));
    if (topic || isPay) return ask(topic ?? (pathsAreClean(task.body, { wq, riskCfg, protectedPaths }) ? 'payment' : 'paths'));
  }
  const clean = pathsAreClean(task.body, { wq, riskCfg, protectedPaths });
  if (clean && confirmed.length) return { start: true, planned: true, why: '' };
  if (riskA && forbiddenTouches(parseMeta(task.body, wq).meta.touches, ALWAYS_ASK).length === 0) return { start: true, planned: false, why: '' }; // the header is written by an AI: "risk A" never opens what is always asked about
  return ask(!clean ? 'paths' : found?.state === 'confirmed' ? 'text' : 'plan');
}
export const whyText = (why, lang) => t(`connections.start.why.${why}`, {}, lang);

/** The setup wizard writes a label only when the signed-in person presses the button there (like the answer to the plan, wizard-app.mjs); GitHub says which app it was. */
const byHand = (e) => (e?.performed_via_github_app?.id === TEAMWAIN_APP_ID ? { ...e, performed_via_github_app: null } : e);
/** Did a person start this very task: a "yes" to the question of the Dispatcher, or the ready label by their own hand? Without its whole history = no. */
async function startedByPerson(task, history, { wq, actors, appId, lang }) {
  if (!Array.isArray(history?.comments) || !Array.isArray(history.events)) return false;
  const issue = { ...task, comments: history.comments }, approval = approvalOf(issue, actors, appId), { pripraveno, navrh } = wq.labels.state;
  return approval === 'approved' || releasedByPerson({ paginate: async () => history.events.map(byHand) }, issue, { pripraveno, navrh, queued: queuedLabelOf(wq, lang) }, actors, approval === 'asked');
}
/** The review of a task by another AI may be missing when the person started it; one that says no, or is about another text, still stops it. */
const reviewAllows = (task, comments, wq, actors) => { const p = Array.isArray(comments) ? reviewProblems({ ...task, comments }, wq, actors) : ['?']; return p.length === 0 || (p.length === 1 && p[0].startsWith('chybí revize')); };

const isReady = (i, wq) => !i.pull_request && (!i.state || i.state === 'open') && labelsOf(i).includes(wq.labels.state.pripraveno) && !labelsOf(i).includes(wq.labels.state.bezi);
/**
 * `claim`: a task made from an idea is taken only when the decision says so, or a person started it. `ideaOf(n)` / `historyOf(task)` = async, null = not known.
 * @returns {{ issues: object[], lines: string[], cleared: Set<number> }} held tasks without the ready label; `cleared` = started by a person (through the plan or by hand), so no review by another AI is needed (day-claim.mjs reviewOrGate)
 */
export async function claimStart(issues, { ideaOf, historyOf, lang = 'cs', ...rules }) {
  const { first, wq, actors } = rules, lines = [], cleared = new Set(), out = [];
  if (!first && !rules.hourly) return { issues, lines, cleared };
  const hold = (i, why) => { lines.push(`  #${i.number}: ${t('connections.start.held', { why: whyText(why, lang) }, lang)}`); out.push({ ...i, labels: labelsOf(i).filter((l) => l !== wq.labels.state.pripraveno) }); };
  for (const i of issues) {
    if (!isReady(i, wq)) { out.push(i); continue; }
    const n = ideaSourceOf(i.body), history = n > 0 || rules.hourly ? await historyOf(i) : null, seen = Array.isArray(history?.comments) ? { ...i, comments: history.comments } : i; // T155: a review that said no has to be seen later
    if (!(n > 0)) {
      if (rules.hourly && await startedByPerson(i, history, { ...rules, lang }) && reviewAllows(i, history?.comments, wq, actors)) cleared.add(i.number); // a task without an idea: the hand of a person is enough here too
      out.push(seen); continue;
    }
    if (!Array.isArray(history?.comments) || !Array.isArray(history.events)) { hold(i, 'unread'); continue; } // N4: nobody can tell whether the header was corrected after the "yes"
    const fixed = correctedAt(history.comments, actors), after = (x) => Date.parse(x.created_at) > fixed; // S2: a header corrected after the "yes": only a new one by a person counts, not even the plan stands in for it
    if (fixed && !(await startedByPerson(i, { comments: history.comments.filter(after), events: history.events.filter(after) }, { ...rules, lang }))) { hold(i, 'touches'); continue; }
    const d = first ? startDecision(i, await ideaOf(n), rules) : null, person = d?.planned || await startedByPerson(i, history, { ...rules, lang });
    if (person && reviewAllows(i, history?.comments, wq, actors)) cleared.add(i.number);
    if (!first || d.start || person) { out.push(seen); continue; } // T155: a project without plans holds nothing here, it only learns what a person started
    hold(i, d.why);
  }
  return { issues: out, lines, cleared };
}

const GONE = [404, 410];
/** One idea with all its comments from GitHub; null = it does not exist (any more). Another failure is thrown. */
async function loadIdea(client, n) {
  try {
    const issue = await client.call('GET', `/issues/${n}`);
    if (await isMoved(issue, client.repo, async () => (await client.call('GET', `/repos/${client.repo}`)).full_name)) return null;
    return { issue, comments: await client.paginate(`/issues/${n}/comments`, { strict: true }) };
  } catch (err) { if (GONE.includes(err?.status)) return null; throw err; }
}
/** The two readers of `claimStart` over GitHub: every idea once, a failure = not known. */
export function readersOf(client) {
  const ideas = new Map(), known = async (read) => { try { return await read(); } catch { return null; } };
  return {
    ideaOf: (n) => { if (!ideas.has(n)) ideas.set(n, known(() => loadIdea(client, n))); return ideas.get(n); },
    historyOf: (i) => known(async () => ({ comments: await client.paginate(`/issues/${i.number}/comments`, { strict: true }), events: await client.paginate(`/issues/${i.number}/events`, { strict: true }) })),
  };
}

/**
 * The Dispatcher, BEFORE its risk B guard (dispatch-zadavatel.mjs zadavatelRiskStep), which reads what is written here into the snapshot: `planned` = covered by the plan, never taken back; `startRisk` = a question is needed although the paths look
 * harmless; `cleared` as in claimStart. An idea that cannot be read keeps its tasks out of this tick, nothing is written. Never throws; lines carry only numbers.
 */
export async function planStep({ client, snap, lang = 'cs', ...rules }) {
  const { first, wq, riskCfg, actors } = rules, lines = [], ideas = new Map(), { pripraveno, navrh, bezi } = wq.labels.state, ready = [pripraveno, queuedLabelOf(wq, lang)];
  Object.assign(snap, { planned: new Set(), startRisk: new Map(), cleared: new Set() });
  if (!first) return { lines };
  for (const i of snap.issues ?? []) {
    const n = ideaSourceOf(i.body), labels = labelsOf(i), starts = ready.some((l) => labels.includes(l));
    if (!n || i.pull_request || labels.includes(bezi) || !(starts || labels.includes(navrh))) continue;
    try {
      if (starts && !ideas.has(n)) ideas.set(n, await loadIdea(client, n));
      const d = startDecision(i, starts ? ideas.get(n) : null, rules);
      if (starts && d.planned) { snap.planned.add(i.number); if (reviewAllows(i, i.comments, wq, actors)) snap.cleared.add(i.number); }
      if (!d.start && taskRisk(i.body, { wq, riskCfg }).level === 'A') snap.startRisk.set(i.number, { level: 'B', why: [`connections.start.why.${!starts && d.why === 'plan' ? 'risk' : d.why}`], paths: [] });
    } catch (err) {
      i.labels = labels.filter((l) => !ready.includes(l));
      lines.push(`zadání #${i.number}: nápad #${n} nejde přečíst (HTTP ${err?.status ?? '?'}) — tento tick se nespustí`);
    }
  }
  return { lines };
}
