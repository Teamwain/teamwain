// Files, folders and lists of Microsoft 365 (T103p, #1224; Filip 27. 12. 2026: "not only Excel but whatever is possible"). Each of them comes out as rows, like a sheet of Excel, so one page confirms the columns,
// one place allows and stops, and an app gets no more than its columns. A folder is a list of its files; whoever is allowed the column `Content` may open them one by one, nobody else learns what they are called there.
import { decode } from '../../../../../core/intake/csv.mjs';
import { readDocx } from '../../../../../core/intake/batch/docx.mjs';
import { parseXml } from '../../../../../core/intake/xlsx/xml.mjs';
import { openZip } from '../../../../../core/intake/xlsx/zip.mjs';
import { fail, graph, GRAPH, outside } from './microsoft.mjs';
import { LIMITS, long, tidy } from './tabular.mjs';

/** What an app sees of a file. The names are the same in every language: an app is written against them. `Content` = the ticket to open the file with. */
export const FILE_COLUMNS = Object.freeze(['Name', 'Folder', 'Type', 'Size', 'Changed', 'Content']);
/** One source may cost this many questions. A round of the core has 50 without a paid plan, for everything it does; `round` leaves five of them to the copies of data. */
export const MOST = Object.freeze({ asks: 30, files: 2000, page: 200, items: 1000, deep: 20, round: 45 });
/** How many questions a round may ask before it stops reading: `most` = what this Cloudflare allows (core.mjs). */
export const roundMost = (ctx) => (ctx.spent?.most ? ctx.spent.most - 5 : MOST.round);
/** Is there a question left in this round? No = the source waits, that is not its fault. */
export const allowance = (ctx, count) => { if ((count.asks += 1) > MOST.asks) fail('many'); if (ctx.spent && ctx.spent.n >= roundMost(ctx)) fail('spent'); };
const TEXT_MAX = 400_000;

const at = (...parts) => parts.map((p, i) => (i % 2 ? encodeURIComponent(p) : p)).join('');
/** All pages of one answer. The address of the next page is Microsoft's own, anything else is not asked. */
async function* pages(ctx, key, path, count) {
  for (let next = path; next;) {
    allowance(ctx, count);
    const res = await graph(ctx, key, next);
    if ((res.status === 403 || res.status === 404) && next === path) fail('lost');
    const said = res.ok ? await res.json().catch(() => null) : null;
    if (!Array.isArray(said?.value)) fail('away');
    yield said.value;
    const more = said['@odata.nextLink'];
    if (more !== undefined && !String(more).startsWith(`${GRAPH}/`)) fail('away');
    next = more ? more.slice(GRAPH.length) : null;
  }
}
export const typeOf = (name) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() ?? '';
const changed = (f) => String(f.lastModifiedDateTime ?? '').slice(0, 16);
const fileRow = (f, folder) => [String(f.name), folder, typeOf(String(f.name)), Number(f.size) || 0, changed(f), String(f.id)];
/** What stands there and cannot be opened (a notebook, a shortcut, a folder closed to us): an app sees that it is there, without a ticket. */
const shutRow = (f, folder, type) => [String(f.name), folder, type, 0, changed(f), null];
const WANTED = '$select=id,name,size,file,folder,package,remoteItem,lastModifiedDateTime';

/** Every file of a folder and of the folders in it, or the one file. */
export async function filesGrid(ctx, key, place) {
  const count = { asks: 0 }, rows = [];
  if (!place.folder) {
    const res = await graph(ctx, key, `${at('/drives/', place.drive, '/items/', place.item)}?${WANTED}`);
    if (res.status === 403 || res.status === 404) fail('lost');
    const f = res.ok ? await outside(() => res.json()) : fail('away');
    return { rows: [[...FILE_COLUMNS], fileRow(f, '')], sheets: [] };
  }
  const waiting = [[place.item, '', null]];
  while (waiting.length) {
    const [id, path, self] = waiting.shift();
    try {
      for await (const list of pages(ctx, key, `${at('/drives/', place.drive, '/items/', id)}/children?${WANTED}&$top=${MOST.page}`, count)) for (const f of list) {
        if (f.folder && !f.remoteItem) waiting.push([f.id, path ? `${path}/${f.name}` : String(f.name), shutRow(f, path, 'folder')]);
        else if (rows.push(f.file && !f.remoteItem ? fileRow(f, path) : shutRow(f, path, f.remoteItem ? 'shortcut' : String(f.package?.type ?? '').toLowerCase())) > MOST.files) fail('many');
      }
    } catch (e) { if (e.why !== 'lost' || !self) throw e; rows.push(self); }
  }
  rows.sort((a, b) => `${a[1]}/${a[0]}`.localeCompare(`${b[1]}/${b[0]}`));
  return { rows: [[...FILE_COLUMNS], ...rows], sheets: [] };
}

/** Does the file stand in this folder right now? Asked step by step upwards: the last list may be hours old and the file may have moved where this app must not look. */
export async function standsIn(ctx, key, { drive, item }, ticket) {
  for (let id = ticket, n = 0; n < MOST.deep; n += 1) {
    const res = await graph(ctx, key, `${at('/drives/', drive, '/items/', id)}?$select=id,parentReference`);
    if (res.status === 403 || res.status === 404) fail('lost');
    const up = (res.ok ? await res.json().catch(() => null) : fail('away'))?.parentReference;
    if (!up?.id || (up.driveId ?? drive) !== drive) fail('lost');
    if (up.id === item) return;
    id = up.id;
  }
  fail('lost');
}

/** Columns SharePoint keeps for itself. */
const OWN = new Set(['contenttype', 'attachments', 'edit', 'docicon', 'itemchildcount', 'folderchildcount', 'linktitle', 'linktitlenomenu', 'linkfilename', 'linkfilenamenomenu', 'complianceassetid', 'appauthor', 'appeditor', 'id']);
const LOOKUPS = 12; // so many columns that look into another list Microsoft gives out at once
const plain = (v) => {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.map(plain).filter((x) => x !== null).join(', ') || null;
  if (typeof v === 'object') return plain(v.LookupValue ?? v.Label ?? v.Description ?? v.Url ?? v.Email ?? null);
  return typeof v === 'string' ? long(v) : v;
};
const words = (html) => (typeof html === 'string' && /<[a-z][^>]*>/i.test(html) ? html.replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() : html);

/** The items of a list as a table: the first row are the names people see in SharePoint, `keys` the ones SharePoint knows the columns by. People can swap the names, so what an administrator confirmed (`only` = `{ name: key }`) is looked for by the key.
 *  Without `only` it is for the page where columns are chosen: more columns into other lists than Microsoft gives out at once stand there without their values. */
export async function listGrid(ctx, key, { site, list }, only = null) {
  const count = { asks: 0 }, base = at('/sites/', site, '/lists/', list), columns = [], seen = new Set(), names = new Map(Object.entries(only ?? {}).map(([name, k]) => [k, name]));
  let lookups = 0;
  for await (const got of pages(ctx, key, `${base}/columns?$top=${MOST.page}`, count)) for (const c of got) {
    const id = String(c.name), look = Boolean(c.lookup || c.personOrGroup);
    if (c.hidden || OWN.has(id.toLowerCase()) || id.startsWith('_') || (c.readOnly && !c.calculated && !['Created', 'Modified'].includes(id)) || (only && !names.has(id))) continue;
    const said = tidy(c.displayName || id).slice(0, LIMITS.name - 6).trim() || id;
    let title = names.get(id) ?? said; for (let n = 2; !only && seen.has(title.toLowerCase()); n += 1) title = `${said} (${n})`;
    seen.add(title.toLowerCase()); columns.push({ id, title, rich: c.text?.textType === 'richText', shut: look && (lookups += 1) > LOOKUPS });
  }
  if (!columns.length) fail('file');
  if (only && lookups > LOOKUPS) fail('many');
  const rows = [], open = columns.filter((c) => !c.shut);
  for await (const got of pages(ctx, key, `${base}/items?$expand=fields($select=${open.map((c) => encodeURIComponent(c.id)).join(',')})&$top=${MOST.items}`, count)) {
    for (const item of got) rows.push(columns.map((c) => (c.shut ? '…' : plain(c.rich ? words(item.fields?.[c.id]) : item.fields?.[c.id]))));
    if (rows.length > LIMITS.rows) fail('many');
  }
  return { rows: [columns.map((c) => c.title), ...rows], sheets: [], keys: columns.map((c) => c.id) };
}

/** The words in a file, or null when we cannot read any (a PDF, a picture, an old .doc). */
export async function textIn(name, bytes) {
  const type = typeOf(name);
  if (['txt', 'md', 'csv', 'json', 'xml', 'html', 'htm', 'log'].includes(type)) return cutOff(decode(bytes));
  if (type === 'docx') { const d = await readDocx(bytes); return { text: d.lines.join('\n'), whole: !d.cut && !d.unread.length }; }
  if (type !== 'pptx') return null;
  const zip = openZip(bytes), slides = zip.names.map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n)).filter(Boolean).sort((a, b) => a[1] - b[1]), out = [];
  for (const [part] of slides) {
    let line = '', inT = false; const lines = [];
    parseXml(await zip.read(part), { open(n) { if (n === 't') inT = true; else if (n === 'br') line += ' '; }, text(s) { if (inT) line += s; }, close(n) { if (n === 't') inT = false; else if (n === 'p') { if (line.trim()) lines.push(line.trim()); line = ''; } } });
    out.push(lines.join('\n'));
  }
  return cutOff(out.join('\n\n'), !zip.names.some((n) => /^ppt\/(?:media|notesSlides|diagrams|charts|embeddings|comments)\//.test(n))); // notes, drawings and tables of others are not read, so it is not the whole
}
const cutOff = (text, whole = true) => ({ text: text.slice(0, TEXT_MAX), whole: whole && text.length <= TEXT_MAX });
