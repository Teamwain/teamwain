// The record (T139, #1295): who, when, what and at which app, page by page and as one file. Administrators only, as every page of the office.
import { REMOVED_ADMIN, HISTORY_MONTHS } from '../../retention.mjs';
import { TEXTS } from '../../texts.mjs';
import { part } from '../part.mjs';
import { act, esc, head, link, row, rows, when } from '../ui.mjs';
import { words } from '../words.mjs';

const NAV = ['Záznam', 'Record', 'Protokoll'], PAGE = 50;
const T = words({
  title: NAV, note: ['Kdo, kdy a co změnil. Držíme ho {n} měsíců.', 'Who changed what and when. Kept for {n} months.', 'Wer was wann geändert hat. Wird {n} Monate aufbewahrt.'], get: ['Stáhnout jako tabulku', 'Download as a table', 'Als Tabelle herunterladen'],
  older: ['Starší', 'Older', 'Ältere'], newest: ['Nejnovější', 'Newest', 'Neueste'], none: ['Nic tu není.', 'Nothing here.', 'Hier ist nichts.'],
  at: ['Kdy (UTC)', 'When (UTC)', 'Wann (UTC)'], who: ['Kdo', 'Who', 'Wer'], what: ['Co', 'What', 'Was'], person: ['Koho se to týká', 'Whom it concerns', 'Wen es betrifft'], app: ['Appka', 'App', 'App'],
});
/** The words of the page People; an action nobody has named yet stays as it is. */
const said = (lang, h) => TEXTS[lang][`h-${h.action}`] ?? h.action;
const by = (lang, h) => (h.actor === REMOVED_ADMIN ? TEXTS[lang][REMOVED_ADMIN] : h.actor);

async function page({ db, lang, url }) {
  const t = T(lang), asked = url.searchParams.get('before') ?? '', before = /^\d{1,15}$/.test(asked) ? Number(asked) : Number.MAX_SAFE_INTEGER;
  const found = (await db.prepare('SELECT id, at, actor, action, person, app FROM history WHERE id < ? ORDER BY id DESC LIMIT ?').bind(before, PAGE + 1).all()).results, list = found.slice(0, PAGE);
  const lines = list.map((h) => row([said(lang, h), h.person, h.app].filter(Boolean).join(' · '), `${when(h.at, lang)} · ${by(lang, h)}`));
  const ways = `${asked ? link('/record', t('newest')) : ''}${found.length > PAGE ? link(`/record?before=${list.at(-1).id}`, t('older')) : ''}`;
  return { title: t('title'), body: head(t('title'), t('note', { n: HISTORY_MONTHS })) + act('record-file', {}, t('get')) + (list.length ? rows(lines) : `<p>${esc(t('none'))}</p>`) + (ways ? `<div class="buttons">${ways}</div>` : '') };
}

/** What a spreadsheet would run as a formula gets an apostrophe in front, also behind spaces and in the wide letters of Asian keyboards. Every cell is quoted, so none can end early and start another one. */
export const cell = (value) => { const text = String(value ?? ''); return `"${/^[\s\p{Cc}\p{Cf}]*[=+\-@|%＝＋－＠]/u.test(text) ? "'" : ''}${text.replaceAll('"', '""')}"`; };
/** A table as one file that a spreadsheet opens: `lines` = rows of values, the names of the columns first. */
export const csvFile = (name, lang, lines) => new Response(`\uFEFF${lines.map((r) => r.map(cell).join(lang === 'en' ? ',' : ';')).join('\r\n')}\r\n`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' } }); // Excel in Czech and German expects a semicolon
async function file({ db, lang }) {
  const t = T(lang), { results } = await db.prepare('SELECT at, actor, action, person, app FROM history ORDER BY id DESC').all();
  return csvFile('teamwain-record.csv', lang, [['at', 'who', 'what', 'person', 'app'].map((k) => t(k)), ...results.map((h) => [h.at.slice(0, 19).replace('T', ' '), by(lang, h), said(lang, h), h.person, h.app])]);
}

export const record = part({
  id: 'record', nav: NAV, pages: { '/record': page },
  actions: { 'record-file': { run: async (ctx) => ({ file: await file(ctx) }) } },
});
