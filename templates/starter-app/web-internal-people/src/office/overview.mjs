// All apps of the company in one table (T150, #1336). Nothing is stored here: every value is read from the part that owns it, in a fixed number of questions however many apps there are.
// What cannot be read is `null` and the page says "not known": never a guess, never an empty page.
import { TEXTS } from '../texts.mjs';
import { ask } from './part.mjs';
import { outsideList, outsideWords } from './parts/outside.mjs';
import { csvFile } from './parts/record.mjs';
import { IDLE_DAYS, readUse, saidUse } from './parts/usage.mjs';
import { ownersOf } from './requests.mjs';
import { ADMIN, allLinks, secretApps } from './shared.mjs';
import { act, button, esc, field, row, rows, section, when } from './ui.mjs';
import { words } from './words.mjs';

const T = words({
  unknown: ['neznáme', 'not known', 'nicht bekannt'], apps: ['Appky', 'Apps', 'Apps'], short: ['Ve zkratce', 'In short', 'Kurz gesagt'],
  app: ['Appka', 'App', 'App'], about: ['K čemu je', 'What it is for', 'Wozu sie dient'], owner: ['Kdo odpovídá', 'Who is responsible', 'Verantwortlich'], data: ['Data', 'Data', 'Daten'], use: ['Naposledy použitá', 'Last used', 'Zuletzt genutzt'], state: ['Stav a verze', 'State and version', 'Zustand und Version'], changed: ['Poslední změna', 'Last change', 'Letzte Änderung'], builder: ['Kdo ji staví', 'Who builds it', 'Wer sie baut'],
  nobody: ['nikdo', 'nobody', 'niemand'], deputy: ['zástupce {who}', 'deputy {who}', 'Vertretung {who}'], deputyHead: ['Zástupce', 'Deputy', 'Vertretung'],
  secret: ['Citlivá data', 'Sensitive data', 'Sensible Daten'], plain: ['Bez citlivých dat', 'No sensitive data', 'Keine sensiblen Daten'], noSecret: ['Citlivá data: neznáme', 'Sensitive data: not known', 'Sensible Daten: nicht bekannt'], yes: ['ano', 'yes', 'ja'], no: ['ne', 'no', 'nein'],
  reads: ['Čte z: {what}', 'Reads from: {what}', 'Liest aus: {what}'], gives: ['Dává do: {what}', 'Gives to: {what}', 'Gibt an: {what}'], noLinks: ['Propojení: neznáme', 'Connections: not known', 'Verbindungen: nicht bekannt'], readsHead: ['Čte z', 'Reads from', 'Liest aus'], givesHead: ['Dává do', 'Gives to', 'Gibt an'],
  allowed: ['Dovnitř smí: {n}', 'May enter: {n}', 'Zugang haben: {n}'], allowedHead: ['Kolik lidí smí dovnitř', 'How many people may enter', 'Wie viele Personen Zugang haben'], useUnknown: ['Použití: neznáme', 'Use: not known', 'Nutzung: nicht bekannt'],
  ai: ['AI tento měsíc: {what}', 'AI this month: {what}', 'KI diesen Monat: {what}'], aiHead: ['AI tento měsíc', 'AI this month', 'KI diesen Monat'], aiAsks: ['{asks} z {most} dotazů', '{asks} of {most} questions', '{asks} von {most} Fragen'],
  version: ['Verze {v}', 'Version {v}', 'Version {v}'], noVersion: ['Verze: neznáme', 'Version: not known', 'Version: nicht bekannt'], versionHead: ['Běžící verze', 'Running version', 'Laufende Version'], stateHead: ['Stav', 'State', 'Zustand'], newVersion: ['nová verze', 'new version', 'neue Version'],
  find: ['Hledat podle názvu nebo k čemu je', 'Search by name or what it is for', 'Suche nach Name oder Zweck'], search: ['Hledat', 'Search', 'Suchen'], show: ['Které appky ukázat', 'Which apps to show', 'Welche Apps anzeigen'],
  all: ['Všechny', 'All', 'Alle'], alone: ['Bez vlastníka', 'Without an owner', 'Ohne Verantwortliche'], sensitive: ['Citlivá data', 'Sensitive data', 'Sensible Daten'], idle: ['Dlouho nepoužité', 'Not used for long', 'Lange nicht genutzt'], bad: ['Nejde', 'Does not work', 'Funktioniert nicht'],
  some: ['U některých appek to nevíme: {n}.', 'We do not know it about some apps: {n}.', 'Bei einigen Apps wissen wir es nicht: {n}.'], none: ['Tomuhle žádná appka neodpovídá.', 'No app matches this.', 'Dazu passt keine App.'], idleHow: ['Pozná se to, až když 30 dní běží počítání na stránce Používání.', 'It is known only after counting on the page Use has run for 30 days.', 'Das ist erst bekannt, wenn die Zählung auf der Seite Nutzung 30 Tage läuft.'],
  only: ['Ukazuje jen appky zapsané v téhle nástěnce.', 'It shows only the apps written down in this desk.', 'Gezeigt werden nur Apps, die in dieser Übersicht eingetragen sind.'], onlyAbove: ['Tahle tabulka ukazuje jen appky zapsané v téhle nástěnce. Appky odjinud jsou pod ní.', 'This table shows only the apps written down in this desk. Apps from elsewhere are below it.', 'Diese Tabelle zeigt nur Apps, die in dieser Übersicht eingetragen sind. Apps von anderswo stehen darunter.'], whereHead: ['Kde běží', 'Where it runs', 'Wo sie läuft'], here: ['v téhle nástěnce', 'in this desk', 'in dieser Übersicht'], get: ['Stáhnout jako tabulku', 'Download as a table', 'Als Tabelle herunterladen'],
  own: ['vlastní model', 'own model', 'eigenes Modell'], person: ['člověk', 'a person', 'ein Mensch'],
});
/** Who may stand in the table `builders`; core/office/builder.mjs writes the same words (a test compares them). */
export const BUILDERS = Object.freeze({ claude: 'Claude', chatgpt: 'ChatGPT', copilot: 'Copilot', gemini: 'Gemini', own: null, person: null });
export const builderName = (lang, id) => (Object.hasOwn(BUILDERS, id ?? '') ? BUILDERS[id] ?? T(lang)(id) : T(lang)('unknown'));

/** An older database without the table is no error, the value is only not known. */
const orNone = (work) => work.catch((e) => { if (/no such table/.test(String(e?.message))) return null; throw e; });
const byApp = async (db, sql, ...values) => new Map((await db.prepare(sql).bind(...values).all()).results.map((r) => [r.aud, r]));
/** The apps that may use the AI of the company now, with their questions this month: one question to the database for all of them. */
const AI_USE = `SELECT x.aud, x.monthly AS most, COALESCE(u.asks, 0) AS asks FROM ai_apps x LEFT JOIN ai_use u ON u.aud = x.aud AND u.month = ?
  WHERE x.allowed = 1 AND EXISTS (SELECT 1 FROM settings WHERE key = 'ai' AND json_extract(value, '$.model') IS NOT NULL)`;
const ASKED = "('ask-access', 'unask-access', 'outside-add', 'outside-edit', 'outside-remove')"; // a question changes nothing at the app; an app from elsewhere may have had the same name, and the history knows names only

/** Has nobody opened it for long? null = not known: nobody counts, not long enough yet, or the app may be without our lock. */
const idleOf = (u, use) => {
  if (!u) return null;
  return u.state === 'running' && !u.idle && (u.ago === null || (u.ago >= IDLE_DAYS && !use.sure)) ? null : u.idle;
};
/** Everything the table and the page of one app say. `states` = aud -> { state, text } from the parts. */
export async function readApps(ctx, apps, states) {
  const { db } = ctx, get = (what, work) => ask(`overview-${what}`, () => orNone(work()), null);
  const [owners, secret, links, use, health, allowed, builders, past, ai] = await Promise.all([
    get('owners', () => ownersOf(db)), get('secret', () => secretApps(db)), get('links', () => allLinks(db, { state: 'allowed' })), get('use', () => readUse(ctx)),
    get('health', () => byApp(db, 'SELECT aud, version, deployed_at FROM health')), get('allowed', () => byApp(db, 'SELECT aud, COUNT(*) AS n FROM grants GROUP BY aud')), get('builders', () => byApp(db, 'SELECT aud, builder FROM builders')),
    get('past', () => byApp(db, `SELECT a.aud, h.at, h.action, MAX(h.id) AS id FROM history h JOIN apps a ON a.name = h.app WHERE h.action NOT IN ${ASKED} GROUP BY a.aud`)), get('ai', () => byApp(db, AI_USE, new Date(ctx.now).toISOString().slice(0, 7))),
  ]);
  return apps.map((a) => {
    const o = owners?.get(a.aud), seen = health?.get(a.aud), u = use?.on ? use.apps.get(a.aud) : null, line = past?.get(a.aud), out = Date.parse(seen?.deployed_at || ''), names = (list) => [...new Set(list)];
    return {
      ...a, ...states.get(a.aud), run: a.state, owner: owners && (o?.owner ?? ''), deputy: o?.deputy ?? '', secret: a.sensitive || (secret && secret.has(a.aud)),
      reads: links && names(links.filter((l) => l.aud === a.aud).map((l) => l.title)), gives: links && names(links.filter((l) => l.owner === a.aud).map((l) => l.reader)),
      use: u ?? null, idle: idleOf(u, use), allowed: allowed && (allowed.get(a.aud)?.n ?? 0), ai: ai && (ai.get(a.aud) ?? ''), version: seen?.version || null, builder: builders && (builders.get(a.aud)?.builder ?? ''),
      changed: out > Date.parse(line?.at ?? 0) ? { at: out, action: null } : line ? { at: line.at, action: line.action } : null,
    };
  });
}

/** Which apps to show: null = not known about this app. */
const FILTERS = { all: () => true, alone: (a) => a.owner === null ? null : !a.owner, sensitive: (a) => a.secret, idle: (a) => a.idle, bad: (a) => (a.run === 'running' ? { bad: true, ok: false }[a.state] ?? null : false) };
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const FEW = 3, few = (list) => list.slice(0, FEW).join(', ') + (list.length > FEW ? ` +${list.length - FEW}` : '');
const changeOf = (lang, c) => (c ? `${when(c.at, lang)} · ${c.action === null ? T(lang)('newVersion') : TEXTS[lang][`h-${c.action}`] ?? c.action}` : T(lang)('unknown'));
const ownerOf = (t, a) => (a.owner === null ? [t('unknown')] : [a.owner || t('nobody'), ...(a.deputy ? [t('deputy', { who: a.deputy })] : [])]);
const dataOf = (t, a, list = few) => [t(a.secret ? 'secret' : a.secret === null ? 'noSecret' : 'plain'), ...(a.reads === null ? [t('noLinks')] : [...(a.reads.length ? [t('reads', { what: list(a.reads) })] : []), ...(a.gives.length ? [t('gives', { what: list(a.gives) })] : [])])];
/** null = it could not be read, '' = the app has no AI. Refused questions are counted too, so never more than the limit is said. */
const aiOf = (t, a) => (a.ai === null ? t('unknown') : a.ai && t('aiAsks', { asks: Math.min(a.ai.asks, a.ai.most), most: a.ai.most }));
const useOf = (lang, t, a) => { const ai = aiOf(t, a); return [a.use ? saidUse(lang, a.use) : t('useUnknown'), t('allowed', { n: a.allowed ?? t('unknown') }), ...(ai ? [t('ai', { what: ai })] : [])]; };
const versionOf = (t, a) => (a.version ? t('version', { v: a.version }) : t('noVersion'));

/** What stands in the address: the search and one of the filters. */
function viewOf({ lang, url }) {
  const q = (url.searchParams.get('q') ?? '').slice(0, 80).trim(), asked = url.searchParams.get('show'), show = Object.hasOwn(FILTERS, asked ?? '') ? asked : 'all';
  return { q, show, label: T(lang)(show), fits: (a) => plain(`${a.name} ${a.about}`).includes(plain(q)) };
}
const finder = (t, { q, show }) => `<form class="find" method="get" action="/">${show === 'all' ? '' : `<input type="hidden" name="show" value="${show}">`}${field(t('find'), 'q', { value: q, max: 80 })}${button(t('search'))}</form>`;
/** Under the table of our apps, never in it: the apps from elsewhere. Without any app of ours this section carries the search and the file. */
export const appsElsewhere = (ctx, apps, list) => { const t = T(ctx.lang), view = viewOf(ctx); return outsideList(ctx, list, { ...view, apps, tools: apps.length ? '' : finder(t, view) + act('apps-file', {}, t('get')) }); };

/** Search, filters and the table. `more` = the apps from elsewhere are shown under it. The choice stands in the address, so it works without a script. A person is not searched for: their e-mail would stay in the address. */
export function appTable(ctx, apps, more = false) {
  const { lang } = ctx, t = T(lang), view = viewOf(ctx), { q, show } = view;
  const found = apps.filter(view.fits), said = (k) => found.map(FILTERS[k]), list = found.filter((a) => FILTERS[show](a));
  const picks = Object.keys(FILTERS).map((k) => { const all = said(k); return `<a class="btn" href="${esc(`/?${new URLSearchParams({ ...(k === 'all' ? {} : { show: k }), ...(q && { q }) })}`)}"${k === show ? ' aria-current="true"' : ''}>${esc(t(k))} ${all.filter(Boolean).length || (all.includes(null) ? '?' : 0)}</a>`; });
  const cell = (k, lines) => `<td data-label="${esc(t(k))}">${lines.map((l) => `<span>${esc(l)}</span>`).join('')}</td>`;
  const line = (a) => `<tr><th scope="row"><a href="/app?id=${a.aud}">${esc(a.name)}</a>${a.about ? `<span>${esc(a.about)}</span>` : ''}</th>${cell('owner', ownerOf(t, a))}${cell('data', dataOf(t, a))}${cell('use', useOf(lang, t, a))}<td data-label="${esc(t('state'))}"><span><i class="dot ${a.state}" aria-hidden="true"></i> ${esc(a.text)}</span><span>${esc(versionOf(t, a))}</span></td>${cell('changed', [changeOf(lang, a.changed)])}${cell('builder', [builderName(lang, a.builder)])}</tr>`;
  const unsure = said(show).filter((v) => v === null).length, note = unsure ? `<p>${esc(t('some', { n: unsure }))}${show === 'idle' ? ` ${esc(t('idleHow'))}` : ''}</p>` : '';
  return section(t('apps'), `${finder(t, view)}<div class="buttons" role="group" aria-label="${esc(t('show'))}">${picks.join('')}</div>`
    + (list.length ? `<table class="apps"><thead><tr>${['app', 'owner', 'data', 'use', 'state', 'changed', 'builder'].map((k) => `<th scope="col">${esc(t(k))}</th>`).join('')}</tr></thead><tbody>${list.map(line).join('')}</tbody></table>` : unsure ? '' : `<p>${esc(t('none'))}</p>`) + note
    + act('apps-file', {}, t('get'))) + `<p>${esc(t(more ? 'onlyAbove' : 'only'))}</p>`;
}

/** The same about one app, for the top of its page. */
export const appShort = ({ lang }, a) => { const t = T(lang); return section(t('short'), rows([
  row(t('owner'), ownerOf(t, a).join(' · ')), row(t('data'), dataOf(t, a, (l) => l.join(', ')).join(' · ')), row(t('use'), useOf(lang, t, a).join(' · ')), row(t('versionHead'), a.version ?? t('unknown')), row(t('changed'), changeOf(lang, a.changed)), row(t('builder'), builderName(lang, a.builder)),
])); };

/** The whole table as one file, in the same way as the record. `outside` = the apps from elsewhere, at the end; the last column says where each app runs. */
export function appsFile({ lang }, apps, outside) {
  const t = T(lang), what = (v) => (v === null ? t('unknown') : v === true ? t('yes') : v === false ? t('no') : Array.isArray(v) ? v.join(', ') : v);
  const heads = ['app', 'about', 'owner', 'deputyHead', 'secret', 'readsHead', 'givesHead', 'use', 'allowedHead', 'aiHead', 'stateHead', 'versionHead', 'changed', 'builder', 'whereHead'], unknown = t('unknown');
  const others = (outside ?? []).map((a) => { const w = outsideWords(lang, a, apps); return [a.name, a.about, w.owner, unknown, w.sensitive, unknown, unknown, unknown, unknown, unknown, [w.guard, w.clash].filter(Boolean).join('. '), unknown, unknown, w.built, w.where]; });
  return csvFile('teamwain-apps.csv', lang, [heads.map((k) => t(k)), ...apps.map((a) => [a.name, a.about, what(a.owner), what(a.owner === null ? null : a.deputy), what(a.secret), what(a.reads), what(a.gives), a.use ? saidUse(lang, a.use) : t('unknown'), what(a.allowed), aiOf(t, a), a.text, what(a.version), changeOf(lang, a.changed), builderName(lang, a.builder), t('here')]), ...others]);
}

/** The choice in the card of an app, with what the page showed (`builder-was`); '' when it could not be read or an older database has nowhere to write it. */
export const builderField = ({ lang }, a) => (a.builder === null ? '' : `<input type="hidden" name="builder-was" value="${Object.hasOwn(BUILDERS, a.builder) ? a.builder : ''}"><label>${esc(T(lang)('builder'))}<select name="builder"><option value="">${esc(T(lang)('unknown'))}</option>${Object.keys(BUILDERS).map((id) => `<option value="${id}"${id === a.builder ? ' selected' : ''}>${esc(builderName(lang, id))}</option>`).join('')}</select></label>`);
export const builderOk = (v) => v === null || v === '' || Object.hasOwn(BUILDERS, v);
/** Statements for the transaction of the card. Only a choice this person changed (`was` = what the page showed) is written: an older page says nothing about it. '' = they chose "not known", it stays in the table so that `office app` does not fill it in again. */
export const saveBuilder = (db, actor, aud, v, was) => (v === null || was === null || v === was ? [] : [db.prepare(`INSERT INTO builders (aud, builder) SELECT a.aud, ? FROM apps a WHERE a.aud = ? AND ${ADMIN} ON CONFLICT (aud) DO UPDATE SET builder = excluded.builder`).bind(v, aud, actor)]);
