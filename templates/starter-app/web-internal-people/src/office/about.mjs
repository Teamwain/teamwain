// "About the app" (T174, #1377): what everybody who may enter an app can read about it. The desk writes it from its own tables; from the app itself nothing is taken.
// Whoever may not enter an app must not learn that it exists. So every name of another app here is one from `appsOf` of the same person, and that some may be missing is said to everybody, whether anything is missing or not.
// Only reading. A value is what is known, `''` or 0 = there is none, `null` = it could not be read and the page says "not known".
import { isAud } from '../access-jwt.mjs';
import { appsOf } from './data.mjs';
import { ask } from './part.mjs';
import { jobsAllowed, timeOf } from './parts/app-jobs.mjs';
import { ownersOf } from './requests.mjs';
import { allLinks, secretApps } from './shared.mjs';
import { esc, head, link, section, when } from './ui.mjs';
import { ABOUT, words } from './words.mjs';

const T = words(ABOUT);
/** What changes the app itself. Who was let in and what it was connected with is not here: that would say something about other people and other apps. */
const CHANGES = "('add-app', 'start-app', 'stop-app', 'card', 'ai', 'version-back', 'data-back', 'data-undo')";
/** The address of an own model stays inside the company, only its kind is said. */
const SERVICES = Object.freeze({ anthropic: 'Claude (Anthropic)', openai: 'ChatGPT (OpenAI)', gemini: 'Gemini (Google)', own: null });

/** An older database without the table is no error, the value is only not known. */
const orNone = (work) => work.catch((e) => { if (/no such table/.test(String(e?.message))) return null; throw e; });
/** A calendar or a file is often named by an e-mail; here only the two responsible people are named. */
const noMail = (text) => String(text).replace(/[^\s<>()"',;:]+[@＠﹫][^\s<>()"',;:]+/gu, '[e-mail]');
const unique = (list) => [...new Set(list)];

/** Everything the page says about one app, in a fixed number of questions. `mine` = the apps this person may enter. */
async function read(db, app, mine) {
  const { aud } = app, get = (what, work) => ask(`about-${what}`, () => orNone(work()), null);
  const one = (sql, ...v) => db.prepare(sql).bind(...v).first();
  const [owners, secret, links, people, health, past, copy, ai, jobs] = await Promise.all([
    get('owners', () => ownersOf(db)), get('secret', () => secretApps(db)), get('links', () => allLinks(db, { state: 'allowed' })),
    get('people', () => one('SELECT COUNT(*) AS n FROM grants WHERE aud = ?', aud)),
    get('health', () => one('SELECT state, since, checked_at, fails, deployed_at FROM health WHERE aud = ?', aud).then((r) => r ?? {})),
    get('past', () => one(`SELECT MAX(h.at) AS at FROM history h JOIN apps a ON a.name = h.app WHERE a.aud = ? AND h.action IN ${CHANGES}`, aud)),
    get('copy', () => one("SELECT EXISTS (SELECT 1 FROM databases WHERE aud = ?1) AS base, (SELECT MAX(at) FROM backups WHERE aud = ?1 AND state = 'ok') AS at", aud)),
    get('ai', () => one("SELECT (SELECT json_extract(value, '$.provider') FROM settings WHERE key = 'ai' AND json_extract(value, '$.model') IS NOT NULL) AS provider, COALESCE((SELECT allowed FROM ai_apps WHERE aud = ?1), 0) AS allowed, COALESCE((SELECT secret FROM ai_apps WHERE aud = ?1), 0) AS secret", aud)),
    get('jobs', async () => { const on = (await db.prepare('SELECT j.title, j.day, j.hour, (SELECT COUNT(*) FROM app_job_people p WHERE p.job_id = j.id) AS n FROM app_jobs j WHERE j.aud = ? AND j.is_on = 1 ORDER BY j.id').bind(aud).all()).results; return await jobsAllowed(db) ? on : []; }),
  ]);
  const names = new Map(mine.map((a) => [a.aud, a.name])), who = owners && (owners.get(aud) ?? { owner: null, deputy: null, old: Boolean(app.owner) });
  const sensitive = app.sensitive || (secret && secret.has(aud)), deployed = Date.parse(health?.deployed_at || ''), changed = Date.parse(past?.at ?? '');
  return {
    who, sensitive, people: people?.n ?? null, health, copy, ai, jobs,
    reads: links && unique(links.filter((l) => l.aud === aud && (l.owner === null || names.has(l.owner))).map((l) => l.title)),
    gives: links && unique(links.filter((l) => l.owner === aud && names.has(l.aud)).map((l) => names.get(l.aud))),
    changed: deployed > (changed || 0) ? { at: deployed, version: true } : changed ? { at: changed, version: false } : null,
  };
}

const watched = (t, at, app, h) => {
  if (!app.url) return t('watchNone');
  if (h?.fails > 0 && h.state !== 'bad') return t('watchFailed', { at: at(h.checked_at) }); // after one failure the watcher still keeps the state from before it
  if (!h?.state || h.state === 'unknown') return null;
  return h.state === 'ok' ? t('watchOk', { at: at(h.checked_at) }) : t('watchBad', { at: at(h.checked_at), since: at(h.since) }); // a helper is not tried again until its next version, so the time of the check is said too
};
/** An app with sensitive data gets an answer only with one more permission of an administrator (parts/ai.mjs), so without it it uses no AI. */
const aiOf = (t, { ai, sensitive }) => {
  if (!ai) return null;
  if (!ai.provider || !ai.allowed) return t('aiNone');
  if (!ai.secret && sensitive !== false) return sensitive === null ? null : t('aiNone');
  return Object.hasOwn(SERVICES, ai.provider) ? t('aiMay', { what: SERVICES[ai.provider] ?? t('aiOwn') }) : null;
};
/** What the office starts in this app and to how many people it writes; who they are is not said, and of sensitive data not even the name of the job. */
const selfOf = (t, lang, { jobs, sensitive }) => jobs && (jobs.length ? jobs.map((j) => t(sensitive === false ? 'selfJob' : 'selfHidden', { at: timeOf(lang, j), what: noMail(j.title), n: j.n })).join(' · ') : t('selfNone'));
/** `old` = a name is in the card from before, but no administrator has answered yet whether it is so: that is said without the name. */
const ownerOf = (t, who) => who && [who.owner ?? t(who.old ? 'ownerOld' : 'ownerNone'), ...(who.deputy ? [t('deputy', { who: who.deputy })] : [])].join(' · ');
const listOf = (list, none) => list && (list.length ? noMail(list.join(', ')) : none);

/** A table and not the list of rows: printed, the whole page fits on one sheet. */
const table = (list) => `<table><tbody>${list.map(([name, said]) => `<tr><th scope="row"><strong>${esc(name)}</strong></th><td>${esc(said)}</td></tr>`).join('')}</tbody></table>`;

/** The rows of the page: [the name of the row, what is said]; null = not known. */
function linesOf(t, lang, at, app, x) {
  return [
    ['for', app.about ? noMail(app.about) : t('forNone')],
    ['owner', ownerOf(t, x.who)],
    ['reads', listOf(x.reads, t('readsNone'))],
    ['gives', listOf(x.gives, t('givesNone'))],
    ['where', `${t(x.copy?.base ? 'whereData' : 'whereNoData')} ${t(app.repo ? 'whereCode' : 'whereNoCode')}`],
    ['people', x.people === null ? null : String(x.people)],
    ['sensitive', x.sensitive === null ? null : t(x.sensitive ? 'sensitiveYes' : 'sensitiveNo')],
    ['ai', aiOf(t, x)],
    ['self', selfOf(t, lang, x)],
    ['changed', x.changed && t(x.changed.version ? 'changedVersion' : 'changedOther', { at: at(x.changed.at) })],
    ['copy', !x.copy ? null : x.copy.at ? at(x.copy.at) : x.copy.base ? t('copyNone') : null],
    ['watch', watched(t, at, app, x.health)],
  ];
}

/** @returns {Promise<{ title: string, body: string }|null>} null = this person may not enter such an app now, or there is none: the desk answers both in the same way */
export async function aboutPage({ db, email, lang, url }) {
  const aud = url.searchParams.get('app'), mine = await appsOf(db, email), app = isAud(aud) ? mine.find((a) => a.aud === aud) : null;
  if (!app) return null;
  const t = T(lang), at = (time) => when(time, lang), name = noMail(app.name), known = await read(db, app, mine), lines = linesOf(t, lang, at, app, known);
  const unknown = [...lines.filter(([key, said]) => said === null || (key === 'where' && !known.copy?.base)).map(([key]) => t(key)), ...(app.repo ? [] : [t('code')])];
  const limits = [t('noTest'), t('noHidden'), t('noOwnWay'), unknown.length ? t('noRead', { what: unknown.join(', ') }) : t('allRead')];
  const title = `${t('title')}: ${name}`, end = `<ul>${limits.map((said) => `<li>${esc(said)}</li>`).join('')}</ul><p>${esc(t('state', { at: at(Date.now()) }))}</p><div class="buttons">${link(`/problem?app=${aud}`, t('broken'))}${link('/', t('back'))}</div>`;
  return { title, body: head(title) + table(lines.map(([key, said]) => [t(key), said ?? t('unknown')])) + section(t('limits'), end) };
}
