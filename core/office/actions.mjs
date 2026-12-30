// core/office/actions.mjs - T132 (#1288): the office of a company without a terminal. The workflow `office.yml` of a project runs the same command as `teamwain office`; a person fills in a form or a task, reads the plan and answers "yes".
// Nothing is decided here about Cloudflare, that is all in setup.mjs / app.mjs. This file knows only: what was asked for, which plan was approved and by whom, and how to say it in the task.
// The state lives in one hidden line of a comment of the workflow bot that nobody edited. It opens nothing by itself: right before the first write the plan is made again and must be the approved one, word for word.
import { createHash } from 'node:crypto';
import { readReply, withoutPrint } from '#core/connections/format.mjs';
import { asPersonal } from '#core/connections/wizard-app.mjs';
import { isNo, isPersonal, isYes } from '#core/dispatch/approve-reply.mjs';
import { INSTALL_BOT_LOGIN } from '#core/human/constants.mjs';
import { t } from '#core/i18n/index.mjs';
import { TRIAL_END } from '#core/security/internal-guard.mjs';
import { appIdea } from '#core/setup/office-idea.mjs';
import { NAME } from './app.mjs';
import { KEY_PAGE, KEYS_LIST } from './cloudflare.mjs';
import { DEPLOY_KEY } from './deploy-key.mjs';
import { AGREED, sameLoss } from './office-seal.mjs';
import { EMAIL } from './setup.mjs';
import { TRIALS_ON } from './trial.mjs';
import { say } from './words.mjs';

/** The label of a task that asks for it, and of the task a run by hand opens. The workflow looks for it too. */
export const OFFICE_LABEL = 'teamwain:office';
/** The secret of the project with the first key; the second one keeps its name (`TEAMWAIN_DEPLOY_KEY`). */
export const SETUP_KEY = 'TEAMWAIN_CLOUDFLARE_SETUP';
export const STATE_MARK = '<!-- teamwain-office v1 ';
const STATE_RE = /^<!-- teamwain-office v1 ([A-Za-z0-9_-]+) -->\n/, ACCOUNT = /^[0-9a-f]{32}$/, LONGEST = 300;

/** What a person may choose: the words of the form in the caller -> the command. */
export const CHOICES = Object.freeze({ 'company desk': 'setup', 'app with shared data': 'app', 'renew after a new version': 'refresh', 'trial of an app': 'trial', 'remove a trial': 'remove-trial', 'the AI may ask an app': 'ask' });
const FIELDS = Object.freeze({ setup: ['admin', 'account'], app: ['name', 'title', 'about', 'sensitive', 'admin', 'account'], refresh: ['admin', 'account'], trial: ['name', 'admin', 'account'], 'remove-trial': ['name', 'admin', 'account'], ask: ['name', 'switch', 'admin', 'account'] });
/** T245 (#1541), T210 (#1421): kinds of requests whose name and purpose stand in ./words.mjs and not among the words of the project. */
const OWN_TEXTS = Object.freeze({ trial: ['trialTask', 'trialWill'], 'remove-trial': ['trialEndTask', 'trialEndWill'], ask: ['askTask', 'askWill'] });
/** What nobody sees in a text, also the signs that turn its direction around: in a plan it would hide what a person agrees to. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
/** `next: app` beside `what: setup` = the wizard goes on with an app that needs the first key too, so the desk does not ask yet to delete it. */
const ALL_FIELDS = ['what', 'next', ...FIELDS.app, 'switch'];

/** `key: value` lines of a task; the first one of a name counts. */
export function fieldsOf(body) {
  const out = {};
  for (const line of String(body ?? '').split(/\r?\n/)) {
    const m = /^\s*(?:[-*]\s+)?([a-z]+)\s*:\s*(.*)$/i.exec(line), key = m?.[1].toLowerCase();
    if (ALL_FIELDS.includes(key) && !Object.hasOwn(out, key)) out[key] = m[2];
  }
  return out;
}

const YES = /^(?:true|yes|ano|ja)$/i, NO = /^(?:|false|no|ne|nein)$/i;
/** What was asked for, only from the known fields. The command checks the values once more by its own rules. @returns {{ request: object } | { problem: string }} */
export function requestOf(fields = {}, { trials = TRIALS_ON } = {}) {
  const value = (key) => String(fields[key] ?? '').trim(), chosen = value('what').toLowerCase(), what = Object.entries(CHOICES).find(([words]) => words.toLowerCase() === chosen)?.[1] ?? (Object.hasOwn(FIELDS, chosen) ? chosen : null);
  if (!what) return { problem: 'badWhat' };
  if (what === 'trial' && !trials) return { problem: 'trialOff' }; // said before anybody is asked for a key
  const request = { what };
  for (const key of FIELDS[what]) {
    const v = value(key);
    if (UNSEEN.test(v) || v.length > LONGEST) return { problem: 'badValue' };
    if (key === 'sensitive' && !YES.test(v) && !NO.test(v)) return { problem: 'badSensitive' }; // a mistyped "yes" must not mean "not sensitive"
    request[key] = key === 'sensitive' ? YES.test(v) : key === 'admin' ? v.toLowerCase() : v;
  }
  if (what === 'ask' && !['on', 'off'].includes(request.switch = request.switch.toLowerCase())) return { problem: 'badValue' };
  if (!EMAIL.test(request.admin)) return { problem: 'badAdmin' };
  if (what === 'remove-trial' && !(NAME.test(request.name) && request.name.endsWith(TRIAL_END))) return { problem: 'badTrial' }; // the name of a live app ends here, before anybody asks Cloudflare; the command then looks only into the list of the trials
  if (request.account && !ACCOUNT.test(request.account)) return { problem: 'badAccount' };
  return { request };
}

/** The lines of the command. Always `--name=value` in one word, so that a value which looks like a switch stays a value. The app is always the project the workflow runs in, with its own database. */
export function commandsOf(request, { repo, lang }) {
  const rest = [`--lang=${lang}`, ...(request.account ? [`--account=${request.account}`] : [])], setup = ['setup', `--admin=${request.admin}`, ...rest];
  if (request.what === 'setup') return [setup];
  if (request.what === 'refresh') return [setup, ['refresh', ...rest]]; // as the guide says: first the office, then all its apps
  if (request.what === 'trial') return [['trial', `--app=${request.name}`, `--admin=${request.admin}`, `--project=${repo}`, ...rest]]; // only an app of this very project
  if (request.what === 'remove-trial') return [['trial', `--remove=${request.name}`, `--admin=${request.admin}`, `--project=${repo}`, ...rest]]; // only a trial of an app of this very project
  if (request.what === 'ask') return [['ask', `--app=${request.name}`, request.switch, `--admin=${request.admin}`, `--project=${repo}`, ...rest]];
  return [['app', `--name=${request.name}`, `--title=${request.title}`, `--about=${request.about}`, `--admin=${request.admin}`, `--project=${repo}`, '--data', ...(request.sensitive ? ['--sensitive'] : []), ...rest]];
}

/**
 * Runs the command for the plan (`yes: false`) or for real; then `approved` = what the plan said that a person answered with "yes". The one about the lost lock counts only when it names the same program and the same keys. The keys go only into its environment, under the names it knows.
 * @param {{ approved?: [string, object][], office: Function, env: object, deps?: object }} tools `office` = `main` of bin/commands/office.mjs
 * @returns {Promise<{ ok: boolean, said: [string, object][] }>}
 */
export async function runOffice(request, { yes, approved = [], repo, lang, office, env, deps = {} }) {
  const { [SETUP_KEY]: key, ...others } = env, said = [];
  if (!key) throw new Error('no key'); // the command would ask for it in a window nobody sees
  for (const line of commandsOf(request, { repo, lang })) {
    const code = await office([...line, ...(yes ? ['--yes'] : [])], { env: { ...others, CLOUDFLARE_API_TOKEN: key }, deps: { ...deps, tell: (word, values = {}) => { said.push([word, values]); return yes && word === 'sealNew' && approved.some(([w, seen]) => w === word && sameLoss(seen, values)) ? AGREED : undefined; } }, write: () => {} });
    if (code !== 0) return { ok: false, said };
  }
  return { ok: !said.some(([word]) => UNFINISHED.includes(word)), said };
}
/** The command ends well with these, but something is left to be done again with the same key. */
const UNFINISHED = ['notConnected', 'tryLater', 'notStarted', 'ourFault', 'trialOff'];

/** What only another value can put right: a "yes" would fail the same way. */
const OTHER_VALUE = ['usage', 'account', 'badName', 'badTitle', 'sameTitle', 'notOurs', 'otherRepo', 'notAnApp', 'isTrial', 'notATrial', 'trialNoProject', 'trialManyBases', 'trialOff', 'askSecret', 'askOtherRepo', 'trialOtherRepo'];
/** Can the same request work later? */
export const mayAgain = (said) => !said.some(([word]) => OTHER_VALUE.includes(word));

/** The number of a plan: what was asked for, what would happen and by which version. */
export const planId = (request, said, version) => createHash('sha256').update(JSON.stringify([version, request, said])).digest('hex');

// ---- the state in the task ----
/** First line of what the job with the database says: a note beside the newest state, not an answer to it. */
export const NOTE_MARK = '<!-- teamwain-office-note v1 -->\n';
/** `done: true` in it tells the wizard that everything was carried out, whatever the words say. */
export const stateLine = (state) => `${STATE_MARK}${Buffer.from(JSON.stringify(state)).toString('base64url')} -->\n`;
/** The newest state the workflow wrote. An edited comment is none: whoever may edit it could have changed what people read. @returns {null | { id: number, request: object, plan: string|null }} */
export function stateOf(comments) {
  const last = comments.filter((c) => c.user?.login === INSTALL_BOT_LOGIN && c.user.type === 'Bot' && String(c.body ?? '').startsWith(STATE_MARK)).sort((a, b) => a.id - b.id).at(-1);
  if (!last || last.created_at !== last.updated_at) return null;
  try {
    // `trials: true`: a plan of our own bot is only read here; whether a trial may be made is decided again by the command itself (bin/commands/office.mjs)
    const { request, plan } = JSON.parse(Buffer.from(STATE_RE.exec(last.body)[1], 'base64url').toString());
    return { id: last.id, request: requestOf(request, { trials: true }).request, plan: typeof plan === 'string' ? plan : null };
  } catch { return null; }
}
/** T144 (#1312): the print of what the person is asked now. An answer sent from the setup wizard has to carry it on a line of its own, `[1a2b3c4d]`, as under the plan of an app. */
export const printOf = ({ request, plan }) => createHash('sha256').update(JSON.stringify([request, plan ?? null])).digest('hex').slice(0, 8);
/** Tells the wizard that such an answer counts here, and which print belongs to it. */
export const answerMark = (state) => `<!-- teamwain-office-answer v1 ${printOf(state)} -->\n`;
/** What a person who may approve says to this state. By hand on GitHub it is the whole comment; through our own app (core/connections/wizard-app.mjs) a "yes" only with the print of exactly this state, a "no" also without it (to stop is always safe); any other app = nothing. @returns {'yes'|'no'|null} */
function wordOf(c, state, approvers) {
  const { print } = readReply(c.body, 0), bare = withoutPrint(c.body), seen = asPersonal(c, isNo(bare) || (state && print === printOf(state)) ? print ?? '' : null), said = seen === c ? c.body : bare;
  return !isPersonal(seen, approvers) ? null : isNo(said) ? 'no' : isYes(said) ? 'yes' : null;
}
/** Does this comment answer the newest state? Only the whole word, by a person who may approve, never edited, written after it; one "no" of any of them wins. @returns {null | { state: object, word: 'yes'|'no' }} */
export function answerOf(comments, { id, body }, approvers) {
  const state = stateOf(comments);
  if (!state?.request) return null;
  const counted = comments.filter((c) => c.id > state.id && wordOf(c, state, approvers));
  if (!counted.some((c) => c.id === id && c.body === body)) return null;
  return { state, word: counted.some((c) => wordOf(c, state, approvers) === 'no') ? 'no' : 'yes' };
}
/** A "yes" that was used up: the workflow wrote a newer state since. Only a run started again meets it. */
export function isSpent(comments, { id, body }, approvers) {
  const state = stateOf(comments);
  return Boolean(state?.request) && comments.some((c) => c.id === id && c.body === body && c.id < state.id && wordOf(c, stateOf(comments.filter((x) => x.id < id)), approvers) === 'yes');
}

// ---- words ----
/** A value of somebody else in a comment: no line of its own, no hidden text, no link with another name, nobody is called by it. */
const plain = (v) => { const s = String(v ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\p{Cf}/gu, '\ufffd'); return /^https:\/\/[^\s<>`[\]()]+$/.test(s) ? s : s.replaceAll('<', '&lt;').replaceAll('`', "'").replaceAll('[', '\\[').replace(/@(?=\w)/g, '@\u200b'); };
const fence = (text) => `\n\`\`\`\n${text}\n\`\`\`\n`;
/** Sentences of the command that speak of a window with a program; here they are said otherwise (`office.say.*`). */
export const OWN_WORDS = Object.freeze(['usage', 'in', 'account', 'rights', 'failed', 'wrangler', 'noOffice', 'badTitle', 'notOurs', 'noRepo', 'noVersion', 'oldVersion', 'noStorage', 'keepKey', 'wouldConnect', 'deployMissing', 'deployRefused', 'deploySame', 'deployFailed', 'deployWide', 'deployUnsure', 'changedWatch', 'line', 'd1']);
/** Never said here: questions nobody can answer and what the texts around say better. */
export const UNSAID = Object.freeze(['dry', 'dropKey', 'askKey', 'askDeploy', 'sealAsk', 'needDeploy', 'server', 'renewAgain', 'renewDone', 'trialRemove']);
/** Steps on the way; who reads the result does not need them. */
const STEPS = ['in', 'there', 'would', 'made', 'secret', 'tables', 'putOut', 'proving'];

/** Everything the task is told, in the language of the project. `repo` = the project the workflow runs in. */
export function texts({ repo, lang, server = 'https://github.com' }) {
  const page = `${server}/${repo}/settings/secrets/actions`, tr = (key, vars) => t(`office.${key}`, { page, secret: SETUP_KEY, second: DEPLOY_KEY, label: OFFICE_LABEL, ...vars }, lang), command = say(lang);
  const sentence = ([word, values]) => {
    if (word === 'trialRemove') return command('trialRemoveHere', { name: plain(values.name) });
    if (word === 'sealStop') return command('sealStopHere', { where: plain(values.where), what: plain(values.what) });
    if (UNSAID.includes(word)) return null;
    if (word === 'line') return tr('say.line', { name: values.name, line: fence(values.line), card: fence(values.card) }).trim();
    if (word === 'account' && !values.accounts.length) return tr('say.noAccount', { link: KEY_PAGE });
    if (word === 'account') return [tr('say.account'), ...values.accounts.map((a) => `- ${plain(a.id)} ${plain(a.name)}`)].join('\n');
    const safe = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, plain(v)]));
    return (OWN_WORDS.includes(word) ? tr(`say.${word}`, { link: KEY_PAGE, ...safe }) : command(word, safe)).trim();
  };
  const lines = (said) => said.map(sentence).filter(Boolean), results = (said) => lines(said.filter(([word]) => !STEPS.includes(word))).join('\n\n');
  const ownText = (request, n) => (Object.hasOwn(OWN_TEXTS, request.what) ? command(OWN_TEXTS[request.what][n]) : null);
  /** "Nothing was deleted" is not true any more once a removal has begun. */
  const honest = (said) => (said.some(([word]) => word === 'removed') ? said.map(([word, values]) => (word === 'failed' ? ['trialHalf', values] : [word, values])) : said);
  /** "To go on means to make a new one" is over once it was made. */
  const settled = (said) => (said.some(([word]) => ['sealMade', 'sealHalf'].includes(word)) ? said.filter(([word]) => word !== 'sealNew') : said);
  const asked = (request) => FIELDS[request.what].filter((k) => request[k] !== '').map((k) => `- ${k === 'switch' ? command('askField') : tr(`field.${k}`)}: ${k === 'switch' ? command(request[k] === 'on' ? 'askYes' : 'askNo') : k === 'sensitive' ? tr(request[k] ? 'yes' : 'no') : `\`${plain(request[k])}\``}`).join('\n');
  return {
    title: (request) => ownText(request, 0) ?? tr(`title.${request.what}`),
    opened: (request) => (ownText(request, 1) ? `${ownText(request, 1)} ${command('trialFirst')}` : tr(`opened.${request.what}`)),
    plan: (request, said) => [`### ${tr('planHead')}`, ownText(request, 1) ?? tr(`will.${request.what}`, { repo }), asked(request), tr('steps'), lines(said).map((l) => `- ${l.replaceAll('\n', '\n  ')}`).join('\n'), tr('ask')].join('\n\n'),
    changed: () => tr('changed'),
    problem: (problem) => (problem === 'trialOff' ? command(problem) : [problem === 'badTrial' ? command(problem) : tr(`problem.${problem}`), tr('example', { example: fence(problem === 'badTrial' ? `what: remove-trial\nadmin: jana@example.com\nname: vacations${TRIAL_END}` : 'what: app\nadmin: jana@example.com\nname: vacations\ntitle: Vacations\nabout: Who is away and when') })].join('\n\n')),
    noKey: () => tr('noKey', { link: KEY_PAGE }),
    failed: (said, run) => [`### ${tr('failedHead')}`, results(settled(honest(said))), ...(said.some(([word, values]) => word === 'account' && !values.accounts.length) ? [] : [mayAgain(said) ? tr('again', { run }) : tr('startOver')])].join('\n\n'),
    broken: (run) => tr('broken', { run }),
    /** `next` = an app follows and needs the same key: its own task says when to delete it. */
    done: (said, next = false) => [results(settled(said)), next ? tr('keepForApp') : tr('dropKey', { link: KEYS_LIST })].join('\n\n'),
    /** T146: what stands in the way of the app, by `stageOf` of ./convert.mjs; `kind` = do the settings say what kind of app it is? */
    held: (stage, kind = true) => (stage === 'early' ? tr('noApp') : tr(stage === 'cannot' ? (kind ? 'cannot' : 'noKind') : 'forTeam', { idea: appIdea({ repo, lang, server }).url })),
    spent: () => tr('spent'),
    /** T144: the change with the number of the database. */
    change: ({ issue, name }) => ({ title: tr('change.title', { name }), body: `${tr('change.body')}\n\nRefs #${issue}` }),
    restFailed: () => tr('record.rest'),
    recorded: ({ word, url = '', branch = '' }, block) => tr(`record.${word}`, { url, branch, text: fence(block) }).trim(),
    notRecorded: (block, run) => tr('record.failed', { text: fence(block), run }).trim(),
    stopped: () => tr('stopped'),
    notPrivate: () => tr('notPrivate'),
  };
}
