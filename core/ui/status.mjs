// core/ui/status.mjs — the document `status.json` of the dashboard (T10e, #259) and its schema.
// Built from what the checklist already verifies (`core/setup/checklist.mjs`) and from the human sentences of #257 (`core/human/status.mjs`). It is PUBLIC (GitHub Pages): only a closed list of fields,
// no secret value, no login of a person, no title of an issue. `validateStatus` is the gate: the writers (the workflow task, the local server) refuse a document with an unknown field or a token-like string.
import { findChecklistIssue, installItems, itemTexts, keepManualTicks, profileOfConfig, progress, verifyItems } from '#core/setup/checklist.mjs';
import { humanStatus } from '#core/human/status.mjs';
import { githubAddresses } from '#core/github/host.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { loadRiskB } from '#core/config/risk-b.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { computePrRisk, loadRiskConfig } from '#core/risk/pr-risk.mjs';
import { approvedHintStep } from '#core/approval/b-approval.mjs';
import { planVetoState } from '#core/approval/b-veto.mjs';
import { vetoMode } from '#core/approval/veto-paths.mjs';
import { touchesWorkflows } from '#core/train/workflows-path.mjs';
import { DEFAULT_LANGUAGE, LANGUAGES, isLanguage } from '#core/i18n/index.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { buildExtras, extrasProblems } from './extras.mjs';
import { aiProblems, buildAi } from './ai-limit.mjs';
import { aiStallProblems, buildAiStall } from './ai-stall.mjs';
import { buildDomain, domainProblems } from './domain.mjs';
import { buildWaiting, waitingProblems } from './waiting.mjs';
import { buildUsage, usageProblems } from './usage-card.mjs';
import { buildRetro, retroProblems } from './retro-card.mjs';
import { buildPulpit, pulpitProblems } from './pulpit.mjs';
import { qrSvg } from './qr.mjs';
import { buildPreviews, previewsProblems } from './previews.mjs';
import { PR_PAGE_LIMIT, buildUpdate, updateProblems } from './update-card.mjs';

export const STATUS_VERSION = 1;
/** T48b (#546): the only shape of `app.qrSvg` (our own encoder writes exactly this: digits and path commands, no script, no link). */
export const QR_SVG = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d{2,3} \d{2,3}" shape-rendering="crispEdges"><rect width="\d{2,3}" height="\d{2,3}" fill="#fff"\/><path fill="#000" d="[MhvzHV0-9 -]{1,30000}"\/><\/svg>$/;
/** The card of the app: the address and the QR code of it (null when the code cannot be made: the page then shows the link only). */
function appCard(url) {
  let svg = null;
  if (url) { try { svg = qrSvg(url); } catch { /* too long for the small encoder: the link is enough */ } }
  return { url, qrSvg: svg };
}
export const STATUS_SOURCES = Object.freeze(['workflow', 'local']);
export const ITEM_STATES = Object.freeze(['done', 'todo', 'unknown', 'manual']);
export const WHO = Object.freeze(['auto', 'ai', 'user']);
/** Limits of the document: a longer list or text is cut (activity) or refused (texts). */
export const MAX_ITEMS = 40;
export const MAX_ACTIVITY = 10;
const ISSUE_PAGE = 30;
export const MAX_TEXT = 600;
export const MAX_URL = 300;
export const TOKEN_LIKE = /gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|sk-ant-|trig_[A-Za-z0-9]{6,}|-----BEGIN [A-Z ]*KEY|AKIA[0-9A-Z]{12,}/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Plain https URL without credentials / fragment, or null. */
export function httpsUrl(v) {
  try { const u = new URL(String(v)); return u.protocol === 'https:' && !u.username && !u.password && !u.hash && String(v).length <= MAX_URL ? u.toString() : null; } catch { return null; }
}

/** Address of the published site of a repository on GitHub Pages (`owner.github.io/name/`, or the root for a repository named `owner.github.io`). */
export function pagesUrl(repo) {
  if (!REPO_RE.test(String(repo))) return null;
  const [owner, name] = repo.split('/');
  const host = `${owner.toLowerCase()}.github.io`;
  return name.toLowerCase() === host ? `https://${host}/` : `https://${host}/${name}/`;
}
/** Address of the dashboard inside it (slot `teamwain/`, T10d). */
export const dashboardUrl = (repo) => { const p = pagesUrl(repo); return p ? `${p}teamwain/` : null; };

const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);
const str = (v, max = MAX_TEXT) => typeof v === 'string' && v.length > 0 && v.length <= max;
const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

function textsProblems(texts, fields, at) {
  const out = only(texts, LANGUAGES);
  for (const l of LANGUAGES) {
    const x = texts?.[l];
    out.push(...only(x, fields).map((p) => `${at}.${l}: ${p}`));
    for (const f of fields.filter((k) => k !== 'risk')) if (!str(x?.[f])) out.push(`${at}.${l}.${f}: text required`);
    if (x && 'risk' in x && !str(x.risk)) out.push(`${at}.${l}.risk: bad text`);
  }
  return out;
}

/**
 * The part `unread` (T263, #1597): what could not be read just now, so the page says "we do not know" instead of "nothing is running". Only which list it is, whether it failed or may be incomplete,
 * and the link to the same list on GitHub. The part is OPTIONAL: everything was read = no key (an older document has none).
 */
const UNREAD_PARTS = Object.freeze(['changes', 'tasks']);
const UNREAD_WHY = Object.freeze(['failed', 'cut']);
const LIST_PAGE = Object.freeze({ changes: 'pulls', tasks: 'issues' });
/** The list of a repository on GitHub (its address has one place in the code: core/github/host.mjs). */
const listUrl = (repo, part) => `${githubAddresses().web}/${repo}/${LIST_PAGE[part]}`;
const isListUrl = (url, part) => { const repo = String(url).split('/').slice(3, 5).join('/'); return REPO_RE.test(repo) && url === listUrl(repo, part); };

/** `note(part, why)` collects (a failure outweighs a cut list); `unread()` = the value of the part, or null when nothing is missing. */
export function unreadNotes(repo) {
  const seen = {};
  return {
    note: (part, why) => { if (seen[part] !== 'failed') seen[part] = why; },
    unread: () => {
      const parts = UNREAD_PARTS.filter((p) => seen[p]);
      return parts.length ? Object.fromEntries(parts.map((p) => [p, { why: seen[p], url: listUrl(repo, p) }])) : null;
    },
  };
}

/** Problems of the optional part. @returns {string[]} */
function unreadProblems(s) {
  if (!('unread' in s)) return [];
  const u = s.unread;
  if (!u || typeof u !== 'object' || Array.isArray(u) || !Object.keys(u).length) return ['unread: at least one part'];
  return Object.entries(u).flatMap(([part, v]) => {
    if (!UNREAD_PARTS.includes(part)) return [`unread: unknown field ${part}`];
    const extra = Object.keys(v ?? {}).filter((k) => !['why', 'url'].includes(k)).map((k) => `unread.${part}: unknown field ${k}`);
    return [...extra, ...(UNREAD_WHY.includes(v?.why) ? [] : [`unread.${part}.why: one of ${UNREAD_WHY.join('|')}`]), ...(isListUrl(v?.url, part) ? [] : [`unread.${part}.url: the list on GitHub`])];
  });
}

/** Problems of a status document (empty list = valid). Exact schema: any field that is not listed is a problem. @returns {string[]} */
export function validateStatus(s) {
  const out = only(s, ['v', 'generatedAt', 'source', 'language', 'progress', 'items', 'activity', 'app', 'secrets', 'help', 'costs', 'undo', 'ai', 'aiStall', 'advisor', 'domain', 'waiting', 'usage', 'retro', 'pulpit', 'previews', 'update', 'unread']);
  if (out[0] === 'not an object') return out;
  if (s.v !== STATUS_VERSION) out.push('v: must be 1');
  if (typeof s.generatedAt !== 'string' || Number.isNaN(Date.parse(s.generatedAt))) out.push('generatedAt: ISO time required');
  if (!STATUS_SOURCES.includes(s.source)) out.push(`source: one of ${STATUS_SOURCES.join('|')}`);
  if (!isLanguage(s.language)) out.push('language: unknown');
  out.push(...only(s.progress, ['done', 'total']));
  if (!int(s.progress?.done, MAX_ITEMS) || !int(s.progress?.total, MAX_ITEMS)) out.push('progress: integers required');
  if (!Array.isArray(s.items) || s.items.length > MAX_ITEMS) out.push('items: a list of at most 40');
  (Array.isArray(s.items) ? s.items : []).forEach((i, n) => {
    const at = `items[${n}]`;
    out.push(...only(i, ['id', 'who', 'state', 'optional', 'minutes', 'url', 'extraUrl', 'text']).map((p) => `${at}: ${p}`));
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(i?.id ?? '')) out.push(`${at}.id: bad id`);
    if (!WHO.includes(i?.who)) out.push(`${at}.who: one of ${WHO.join('|')}`);
    if (!ITEM_STATES.includes(i?.state)) out.push(`${at}.state: one of ${ITEM_STATES.join('|')}`);
    if (typeof i?.optional !== 'boolean') out.push(`${at}.optional: boolean`);
    if (!int(i?.minutes, 600)) out.push(`${at}.minutes: integer`);
    if (i?.url !== null && httpsUrl(i?.url) === null) out.push(`${at}.url: https URL or null`);
    if ('extraUrl' in (i ?? {}) && i.extraUrl !== null && httpsUrl(i.extraUrl) === null) out.push(`${at}.extraUrl: https URL or null`); // T10l (#292): optional, an older document without it stays valid
    out.push(...textsProblems(i?.text, i?.optional ? ['what', 'why', 'risk'] : ['what', 'why'], `${at}.text`));
  });
  if (!Array.isArray(s.activity) || s.activity.length > MAX_ACTIVITY) out.push('activity: a list of at most 10');
  (Array.isArray(s.activity) ? s.activity : []).forEach((a, n) => {
    const at = `activity[${n}]`;
    out.push(...only(a, ['kind', 'number', 'url', 'status', 'text']).map((p) => `${at}: ${p}`));
    if (!['issue', 'pr'].includes(a?.kind)) out.push(`${at}.kind: issue|pr`);
    if (!int(a?.number, 1e9) || a?.number < 1) out.push(`${at}.number: positive integer`);
    if (httpsUrl(a?.url) === null) out.push(`${at}.url: https URL`);
    if (!/^[a-z]{2,20}$/.test(a?.status ?? '')) out.push(`${at}.status: bad id`);
    out.push(...textsProblems(a?.text, ['text'], `${at}.text`));
  });
  out.push(...only(s.app, ['url', 'qrSvg']));
  if (s.app?.url !== null && httpsUrl(s.app?.url) === null) out.push('app.url: https URL or null');
  if ('qrSvg' in (s.app ?? {}) && s.app.qrSvg !== null && !QR_SVG.test(s.app.qrSvg ?? '')) out.push('app.qrSvg: the SVG of the QR code or null'); // T48b: optional, an older document without it stays valid
  out.push(...extrasProblems(s));
  out.push(...aiProblems(s)); // T12d (#268): optional
  out.push(...aiStallProblems(s)); // T53 (#548): optional
  out.push(...domainProblems(s)); // T18c (#358): optional
  out.push(...waitingProblems(s)); // T19a (#391): optional
  out.push(...usageProblems(s)); // T23a (#418): optional
  out.push(...retroProblems(s)); // T23b (#452): optional
  out.push(...pulpitProblems(s)); // T28e (#471): optional
  out.push(...previewsProblems(s)); // T52c (#588): optional
  out.push(...updateProblems(s)); // T31b (#652): optional
  out.push(...unreadProblems(s)); // T263 (#1597): optional
  if (TOKEN_LIKE.test(JSON.stringify(s))) out.push('a value looks like a token or a key: the document is refused');
  return out;
}

const CLOSES_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)\b/gi;
/**
 * The labels that give a change its state. Its own queue label wins; without one, the state of the issue it links (`Closes #N` first, then `Refs #N`; `owner/name#N` is not matched).
 * The body is DATA: only an issue of `queued` (open, with the queue label) counts, and only for a branch of this repository (anyone can open a change from a fork and write `Refs #N`).
 * A change the train returned (ship-blocked) or handed to a person (needs-human) takes nothing from the issue: its own labels say what is going on.
 */
function labelsOfChange(pr, { repo, queued, wq, train }) {
  if (humanStatus({ labels: pr.labels, wq }, DEFAULT_LANGUAGE).state) return pr.labels;
  if (carries(pr, train.blocked) || carries(pr, train.human)) return pr.labels;
  if (String(pr.head?.repo?.full_name ?? '').toLowerCase() !== repo.toLowerCase()) return pr.labels;
  const body = String(pr.body ?? '');
  for (const n of [...[...body.matchAll(CLOSES_RE)].map((m) => Number(m[1])), ...parseRefs(body)]) {
    const labels = queued.get(n)?.labels;
    if (labels && humanStatus({ labels, wq }, DEFAULT_LANGUAGE).state) return labels;
  }
  return pr.labels;
}

const PAGE = 100;
const optionalFile = (name, root) => { try { return loadProjectFile(name, root); } catch { return null; } };

/** The labels of the release train on a change: the names of the project and the default ones (a renamed label must not hide an older change). */
function trainLabelsOf(root) {
  const train = optionalFile('releaseTrain', root)?.labels;
  const repair = optionalFile('prRepair', root)?.labels;
  const names = (...n) => new Set(n.filter(Boolean).map((x) => String(x).toLowerCase()));
  return { ready: names('ready-to-ship', train?.ready), blocked: names('ship-blocked', train?.blocked), human: names('needs-human', repair?.needsHuman) };
}
const carries = (pr, set) => (pr.labels ?? []).some((l) => set.has(String(l?.name ?? l).toLowerCase()));

/** A GitHub client over `api` for the functions of the train; a full page = an incomplete list, which they read as "cannot tell" (fail closed). */
function clientOf(api, repo) {
  const call = (method, path, body) => api(method, `/repos/${repo}${path}`, body);
  const paginate = async (path) => {
    const list = await call('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}`);
    if (!Array.isArray(list) || list.length >= PAGE) throw new Error('incomplete list');
    return list;
  };
  return { repo, call, paginate };
}

/**
 * Does a change labelled ready-to-ship still wait for a person? The same rules as the captain: a change of a workflow, or risk B with `requireTap` and no approval yet
 * (in mode `veto` only when the veto does not apply). Risk A, or a project without `requireTap`, merges by itself. What cannot be read counts as waiting.
 */
async function waitsForPerson(pr, { api, repo, root, ready }) {
  try {
    const gh = clientOf(api, repo);
    const riskB = loadRiskB(root);
    const riskConfig = loadRiskConfig(() => loadRisk(root));
    let files = null;
    try { files = (await gh.paginate(`/pulls/${pr.number}/files`)).flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean); } catch { /* unknown files */ }
    if (files && touchesWorkflows(files) && riskB.workflowVeto !== true) return true;
    if (riskB.requireTap !== true) return false;
    const risk = await computePrRisk(gh, pr, { riskConfig });
    if (risk.level === 'A') return false;
    try { if ((await approvedHintStep(gh, pr.head.sha)) >= 0) return false; } catch { /* no status = not approved */ }
    const cfg = { ...optionalFile('releaseTrain', root), riskB };
    if (vetoMode(cfg) !== 'veto' || !files) return true;
    const events = await gh.paginate(`/issues/${pr.number}/events`);
    const labeledAt = events.filter((e) => e.event === 'labeled' && ready.has(String(e.label?.name).toLowerCase())).at(-1)?.created_at;
    const state = await planVetoState(gh, { n: pr.number, sha: pr.head.sha, title: pr.title, files, riskReasons: risk.reasons, labeledAt, cfg, runtimeSa: optionalFile('runtimeSa', root), riskConfig, defaultBranch: pr.base?.ref, statusesOf: (sha) => gh.paginate(`/commits/${sha}/statuses`) });
    return state === 'tap';
  } catch {
    return true;
  }
}

/** The open tasks and changes as human sentences (#257). The title of an issue is NOT copied (the page is public); only the queue state, the number and the link.
 * T263 (#1597): the two lists are read apart, so one that fails never takes the other away; `note` (`unreadNotes`) hears what failed or may have been cut. */
export async function buildActivity({ api, repo, root, prs: given, note = () => {} }) {
  const wq = loadProjectFile('workQueue', root);
  const label = wq?.labels?.prompt ?? 'prompt';
  const read = async (part, path, limit) => {
    try {
      const list = await api('GET', path);
      if (!Array.isArray(list)) throw new Error('not a list');
      if (list.length >= limit) note(part, 'cut');
      return list;
    } catch { note(part, 'failed'); return []; }
  };
  const issues = (await read('tasks', `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=${ISSUE_PAGE}`, ISSUE_PAGE)).filter((i) => !i.pull_request);
  const prs = given ?? await read('changes', `/repos/${repo}/pulls?state=open&per_page=${PR_PAGE_LIMIT}`, PR_PAGE_LIMIT);
  if (given && given.length >= PR_PAGE_LIMIT) note('changes', 'cut');
  const queued = new Map(issues.filter((i) => i.state !== 'closed').map((i) => [i.number, i])); // no extra request: the list above
  const train = trainLabelsOf(root);
  const out = [];
  for (const [kind, list] of [['pr', prs], ['issue', issues]]) {
    for (const x of list) {
      const url = httpsUrl(x.html_url);
      const labels = kind === 'pr' ? labelsOfChange(x, { repo, queued, wq, train }) : x.labels;
      const h = humanStatus({ labels, url: url ?? undefined, wq }, DEFAULT_LANGUAGE);
      if (!h.state || !url) continue; // not in the queue: nothing to say to a person
      if (kind === 'pr' && h.state === 'review') { // "waiting for your approval" only when it really is: the labels of the change decide
        if (carries(x, train.blocked) || carries(x, train.human)) continue;
        if (out.length < MAX_ACTIVITY && carries(x, train.ready) && !(await waitsForPerson(x, { api, repo, root, ready: train.ready }))) continue;
      }
      out.push({ kind, number: x.number, url, status: h.id, text: Object.fromEntries(LANGUAGES.map((l) => [l, { text: humanStatus({ labels, url, wq }, l).text }])) });
    }
  }
  for (const a of out.slice(MAX_ACTIVITY)) note(a.kind === 'pr' ? 'changes' : 'tasks', 'cut');
  return out.slice(0, MAX_ACTIVITY);
}

/**
 * @param {{ api: Function, config: object, releaseTrain?: object, root: string, limited?: boolean, source: 'workflow'|'local', now?: Date, resolver?: object }} o
 *   `resolver` (T18c) = DNS resolver for the card "Custom domain" (`{ resolveCname, resolve4, resolve6 }`); without it the card says `unknown`, and a project without a domain asks nothing.
 *   `limited` = the token of a workflow (the items that need admin rights stay `unknown`, never a false ✅); the local server asks with the rights of the person (`gh auth`).
 * @returns {Promise<object>} a document that passed `validateStatus` (else this throws: nothing wrong is ever published)
 */
export async function buildStatus({ api, config, releaseTrain, root, limited = false, source, now = new Date(), resolver = null }) {
  const profile = profileOfConfig(config, root);
  const language = isLanguage(config.project?.language) ? config.project.language : DEFAULT_LANGUAGE;
  let rows = await verifyItems(installItems(profile), { api, repo: profile.repo, root, config, releaseTrain, profile, limited });
  try { const found = await findChecklistIssue(api, profile.repo); if (found) rows = keepManualTicks(rows, found.body, language); } catch { /* a person's ticks are a bonus; without them the machine's answer stands */ }
  let activity = [];
  const { note, unread } = unreadNotes(profile.repo); // T263 (#1597): what the page must not pretend to know
  let prs; // the open pull requests, read once and shared with the card "update" (T31b)
  try { const list = await api('GET', `/repos/${profile.repo}/pulls?state=open&per_page=${PR_PAGE_LIMIT}`); if (Array.isArray(list)) prs = list; } catch { /* `buildActivity` asks once more and says when it fails again */ }
  try { activity = await buildActivity({ api, repo: profile.repo, root, prs, note }); } catch { note('tasks', 'failed'); note('changes', 'failed'); }
  const domainCard = await buildDomain({ config, repo: profile.repo, api, resolver });
  const aiStallCard = await buildAiStall({ api, repo: profile.repo, config, root, now }); // T53 (#548): only while the hourly chat task is behind its promise
  const waitingCard = await buildWaiting({ api, repo: profile.repo, root, now, source, actors: config.trust?.actors, lang: language, note }); // T19a (#391)
  const usageCard = buildUsage({ config, root, repo: profile.repo, now }); // T23a (#418): from the state file of the Dispatcher; none = no card
  const retroCard = buildRetro({ config, root, now }); // T23b (#452): from the retro ledger of T20a; none = the page says "no data yet"
  const previews = await buildPreviews({ api, repo: profile.repo, config, activity }); // T52c (#588): the open changes that have a built preview
  const updateCard = await buildUpdate({ api, root, prs, repo: profile.repo }); // T31b (#652): the library version vs the newest release; none = no card
  const pulpit = await buildPulpit({ api, repo: profile.repo, root, config, activity, lang: language, now, note }); // T28e (#471): approvals, idea form, advisor, settings links
  const missing = unread(); // after everything was read
  const status = {
    v: STATUS_VERSION,
    generatedAt: now.toISOString(),
    source,
    language,
    progress: progress(rows),
    items: rows.map((r) => ({ id: r.item.id, who: r.item.who, state: r.state, optional: r.item.optional === true, minutes: r.item.minutes ?? 0, url: httpsUrl(r.item.url), ...(r.item.extraUrl ? { extraUrl: httpsUrl(r.item.extraUrl) } : {}), text: itemTexts(r.item) })),
    activity,
    app: appCard(profile.deploy === 'pages' ? pagesUrl(profile.repo) : null), // T48b (#546): the address + its QR
    ai: buildAi({ profile, config, root, now }), // T12d (#268): the AI limit from the ledger
    ...(aiStallCard ? { aiStall: aiStallCard } : {}), // T53 (#548)
    ...(waitingCard ? { waiting: waitingCard } : {}), // T19a (#391): only while an issue waits for the person's answers
    ...(usageCard ? { usage: usageCard } : {}), // T23a (#418): only when the ledger has rows of this week
    ...(retroCard ? { retro: retroCard } : {}), // T23b (#452): only when the retro ledger has rows of the last 30 days
    pulpit,
    ...(missing ? { unread: missing } : {}),
    ...(previews.length ? { previews } : {}), // T52c (#588): only while a change has a preview
    ...(updateCard ? { update: updateCard } : {}), // T31b (#652): the newest release, only when a pin exists and the release is known
    ...(domainCard ? { domain: domainCard } : {}), // T18c (#358): only a project with a custom domain has the key
    ...buildExtras({ profile, root, repo: profile.repo, config, lang: language }), // T10f (#260): names of the variables, the Help link, the cost links
  };
  const problems = validateStatus(status);
  if (problems.length) throw new Error(`status.json is not valid: ${problems.slice(0, 3).join('; ')}`);
  return status;
}
