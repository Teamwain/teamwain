// T103d (#1203): the library of the company - its look, templates that are filled in, knowledge. Files are made here, nothing real.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER } from './internal-helpers.mjs';
import { EN, change, page, withDesk } from './office-base.mjs';

const enc = (s) => new TextEncoder().encode(s), dec = (b) => new TextDecoder().decode(b);
const P = '/library';
const load = (w, file) => import(join(w.starters, 'web-internal-people/src/office', file));
const upload = (fields, file) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); if (file) f.append(file[0], new File([file[2]], file[1])); return f; };
/** A Word file as small as it can be. */
export const word = async (w, xml, more = []) => (await load(w, 'zip-write.mjs')).writeZip([['[Content_Types].xml', enc('<Types/>')], ['word/document.xml', enc(`<w:document><w:body>${xml}</w:body></w:document>`)], ...more]);
const add = async (w, kind, name, file, bytes, shelf = 'template', options) => change(w, P, upload({ action: 'library-add', shelf, kind, name }, ['file', file, bytes]), options);
const inside = async (bytes, name) => { const { openZip } = await import('../../intake/xlsx/zip.mjs'); return dec(await openZip(bytes).read(name)); };
const TEXT = '<w:p><w:r><w:t>Offer {{number}} for </w:t></w:r><w:r><w:t>{{cust</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>omer}}</w:t></w:r><w:r><w:t>!</w:t></w:r></w:p>';

/** T173 (#1375): a fault is reported and done (`n` of them), and the administrator says a rule about it. */
const RULE_NAME = 'Pravidla z oprav';
const repaired = async (w, n = 1) => {
  await withDesk(w);
  for (let id = 1; id <= n; id += 1) { await w.desk('/problem', { action: 'problem', aud: APP, text: 'Totals are wrong' }); assert.equal((await change(w, '/', { action: 'message', id, state: 'done' })).to, `/?done=${id}`); }
};
const tell = (w, rule, id = 1, options) => change(w, `/?done=${id}`, { action: 'rule', id, rule }, options);
const kept = async (w) => dec((await w.call(APP, 'knowledge', RULE_NAME)).bytes);

export const LIBRARY_SCENARIOS = {
  'library: a Word template is filled in, also a blank cut in two; the rest of the file stays': async (w) => {
    await w.seed();
    assert.equal((await add(w, 'document', 'Offer', 'offer.docx', await word(w, TEXT, [['word/styles.xml', enc('<keep/>')]]))).status, 303);
    assert.match((await page(w, P)).text, /Offer[^]*Document · version 1[^]*Filled in: number, customer/);
    const got = await w.call(APP, 'fill', 'document', { number: 7, customer: 'A & <B>' });
    assert.deepEqual([got.name, got.version, got.file], ['Offer', 1, 'Offer.docx']);
    assert.equal(await inside(got.bytes, 'word/document.xml'), `<w:document><w:body>${TEXT.replace('<w:t>Offer {{number}} for </w:t>', '<w:t xml:space="preserve">Offer 7 for </w:t>').replace('{{cust</w:t>', 'A &amp; &lt;B&gt;</w:t>').replace('omer}}', '')}</w:body></w:document>`);
    assert.equal(await inside(got.bytes, 'word/styles.xml'), '<keep/>');
    assert.deepEqual(await w.call(APP, 'fill', 'document', { number: 7 }), { error: 'missing', missing: ['customer'] }, 'a blank is never left in an output');
    assert.deepEqual(await w.call(APP, 'fill', 'document', { number: 7, __proto__: { customer: 'x' } }), { error: 'missing', missing: ['customer'] });
    assert.deepEqual(await w.call(APP, 'fill', 'drawing', {}), { error: 'none' });
    assert.deepEqual(await w.call(undefined, 'fill', 'document', {}), { error: 'refused' });
    await change(w, `/app?id=${APP}`, { action: 'state', aud: APP, state: 'stopped' });
    assert.deepEqual(await w.call(APP, 'look'), { error: 'refused' }, 'a stopped app gets nothing');
  },
  'library: one file for whoever builds the next app: rules written out, templates only named, nothing cut in silence': async (w) => {
    await w.seed(); const get = async (options = {}) => { const res = await w.admin({ action: 'library-brief' }, { path: P, headers: EN, ...options }); return { status: res.status, name: res.headers.get('Content-Disposition'), text: await res.text() }; };
    const empty = await get(); assert.match(empty.name, /attachment; filename\*=UTF-8''company-rules\.md/); assert.match(empty.text, /^# What the company wants\n/); assert.match(empty.text, /## Templates of outputs\n\n- Nothing yet\.\n\n## Knowledge\n\n- Nothing yet\./);
    assert.equal((await change(w, P, upload({ action: 'look', accent: '#1f6feb', font: 'Calibri', lines: 'Acme, IČO 12345678' }))).status, 303);
    await add(w, 'document', 'Offer', 'offer.docx', await word(w, TEXT)); await add(w, 'document', 'Long offer', 'long.docx', await word(w, '<w:p><w:r><w:t>x</w:t></w:r></w:p>'));
    await add(w, 'rules', 'Drawings', 'drawings.md', enc('# Holes\r\nA hole is at least 15 mm from the edge.\u0007\n\n\n\n## Sizes\nIn millimetres.'), 'knowledge'); await add(w, 'rules', 'Offers', 'offers.docx', await word(w, '<w:p><w:r><w:t>Valid for 30 days.</w:t></w:r></w:p>'), 'knowledge');
    await add(w, 'text', 'Old page', 'old.txt', Uint8Array.from([0x8e, 0xe1, 0x62, 0x61]), 'knowledge'); await add(w, 'example', 'Sample', 'sample.pdf', enc('%PDF-1.7 x'), 'knowledge'); await add(w, 'text', 'Everything', 'everything.txt', enc('Rule. '.repeat(3000)), 'knowledge');
    const { text } = await get();
    assert.match(text, /- Main colour: #1f6feb\n- Font of documents: Calibri/); assert.match(text, /- Document „Offer“ \(`fill`: `document`\)\. Filled in: number, customer/); assert.match(text, /- Document „Long offer“ \(`fill`: `Long offer`\)\. Nothing to fill in/);
    assert.match(text, /### Drawings \(Rules\)\n\n#### Holes\nA hole is at least 15 mm from the edge\.\n\n##### Sizes\nIn millimetres\./); assert.match(text, /### Offers \(Rules\)\n\nValid for 30 days\./); assert.match(text, /### Old page \(Text\)\n\nŽába/);
    assert.match(text, /## Not in this file, add them on their own\n\n- Sample \(Sample\.pdf\)\n- Everything \(Everything\.txt\)/); assert.ok(!text.includes('Rule. Rule.') && !text.includes('IČO'), 'what does not fit is named; the details for the footer stay in the library'); assert.ok(text.length < 15_000);
    assert.match((await page(w, P)).text, /For building the next app/); assert.equal((await get({ email: JANA })).status, 403);
    // the setup wizard reads it as any other text: the rules stay readable
    const { readFile } = await import('../../intake/batch/read.mjs'), { prepareBatch, describeBatch } = await import('../../intake/batch/describe.mjs'), said = describeBatch(prepareBatch([await readFile({ name: 'company-rules.md', bytes: enc(text) })], 'en'), {}).text; assert.match(said, /hole is at least 15 mm from the edge/); assert.match(said, /for 30 days/);
  },
  'library: many rules fill the file for the next app and never overflow it; a damaged one stops nothing; few questions to the database': async (w) => {
    await w.seed(); const one = await word(w, '<w:p><w:r><w:t>In Word.</w:t></w:r></w:p>', [['word/media/image1.png', enc('x')]]), name = (n) => `Rule ${String(n).padStart(3, '0')} about how drawings of the parts are named and kept`;
    for (let n = 0; n < 160; n += 1) await add(w, 'rules', name(n), n === 3 ? 'picture.docx' : `rule-${n}.${n % 2 ? 'md' : 'csv'}`, n === 3 ? one : enc(`Rule number ${n};yes`), 'knowledge');
    w.db.sqlite.exec("UPDATE library_bytes SET bytes = x'00' WHERE file = 1; UPDATE library_files SET sha256 = 'x' WHERE id = 2; UPDATE library_files SET file = 'no-word.docx' WHERE id = 6; UPDATE library_files SET whole = 0 WHERE id = 9; INSERT INTO library_bytes (file, part, bytes) SELECT file, 5, substr(bytes, 4) FROM library_bytes WHERE file = 11; UPDATE library_bytes SET part = 9, bytes = substr(bytes, 1, 3) WHERE file = 11 AND part < 5; UPDATE library_bytes SET part = part + 100 WHERE file = 11; UPDATE library_bytes SET part = CASE part WHEN 109 THEN 0 ELSE 1 END WHERE file = 11"); assert.equal(w.db.rows('SELECT part FROM library_bytes WHERE file = 11').length, 2); await add(w, 'example', 'Scan', 'scan.pdf', enc('%PDF-1.7 x'), 'knowledge');
    let batches = 0, inside = 0; const { batch } = w.db; w.db.batch = (list) => { batches += 1; inside += list.length; return batch(list); }; const before = w.db.queries, res = await w.admin({ action: 'library-brief' }, { path: P, headers: EN }), text = await res.text(), asked = w.db.queries - before - inside + batches; w.db.batch = batch;
    assert.equal(res.status, 200); assert.ok(asked <= 30, `${asked} questions, a company without a paid plan has 50`); assert.ok(text.length <= 15_000 && text.length > 13_000, String(text.length));
    const out = [...text.matchAll(/^### Rule (\d{3})/gm)].map((m) => m[1]), named = [...text.matchAll(/^- Rule (\d{3})/gm)].map((m) => m[1]), more = Number(/^- and more \((\d+)\)$/m.exec(text)[1]);
    assert.equal(out.length + named.length + more, 160, 'every rule is written, named or counted'); assert.match(text, /^- Scan \(Scan\.pdf\)$/m); assert.ok(out.length > 80, `${out.length} written`); assert.deepEqual(named.slice(0, 3), ['000', '001', '005'], 'the damaged ones are named'); assert.ok(out.includes('002') && text.includes('Rule number 4;yes')); assert.ok(named.includes('008') && !out.includes('008'), 'a file that is not whole yet is only named'); assert.ok(text.includes('Rule number 10;yes'), 'a file kept in more parts comes out in their order');
    assert.match(text, /### Rule 003[^\n]*\n\n_The file also has pictures or comments, they are missing here\._\n\nIn Word\./); assert.equal(text.split('they are missing here').length, 2, 'said only where it is so');
  },
  'library: nothing in one rule hides the others in the file for the next app, and it always fits': async (w) => {
    const { BRIEF_MAX, briefOf, textOf } = await load(w, 'brief.mjs'), t = (k, v) => (v ? `${k} ${Object.values(v).join()}` : k), none = { at: 'now', look: {}, templates: [], known: [] };
    const made = async (texts, more = {}) => briefOf(t, { ...none, known: Object.keys(texts).map((name) => ({ name, kind: 'rules', file: `${name}.md`, size: 10 })), read: async (list) => list.map((k) => ({ text: texts[k.name], whole: true })), ...more });
    for (const [text, seen] of [['```\nx', '```\nx\n```\n\n### B'], ['~~~~js\n~~~\n# x', '~~~~js\n~~~\n# x\n~~~~\n\n### B'], ['```\n# x\n```\n# y', '```\n# x\n```\n#### y\n'], ['  ## In', '\n##### In\n'], ['Title\n===\nx', '\n#### Title\nx\n'], ['Title\n---\nx', '\n#### Title\nx\n'], ['- a\n---\nx', '\n- a\n---\nx\n'], ['##### deep', '\n###### deep\n'], ['#hash', '\n#hash\n'], ['<!-- x', '\n‹!-- x\n'], ['```\nx\n```\n---\ny', '```\nx\n```\n---\ny\n'], ['~~~\nx\n~~~\n---', '~~~\nx\n~~~\n---\n'], ['- ```sh\nx\n```\ny', '- ```sh\nx\n```\ny\n'], ['1. ~~~\nx', '1. ~~~\nx\n~~~\n'], ['```npm start```\ny', '```npm start```\ny\n\n### B']]) {
      const all = await made({ A: text, B: 'Second rule' }); assert.ok(all.includes(seen), `${text} -> ${all}`); assert.match(all, /\n### B \(rules\)\n\nSecond rule\n/); assert.deepEqual([...all.matchAll(/^#{1,3} .*/gm)].map((m) => m[0]).filter((h) => !/^# x$/.test(h)), ['# briefTitle', '## look', '## templates', '## knowledge', '### A (rules)', '### B (rules)']);
    }
    const forms = (n, blanks) => Array.from({ length: n }, (_, i) => ({ kind: 'document', name: `Form\n## ${i} \`x\``, main: 0, blanks })), long = await made({ A: 'Rule' }, { templates: forms(300, ['one', 'two']) });
    assert.match(long, /^- document „Form ## 0 `x`“ \(`fill`: `Form ## 0 'x'`\)/m); assert.match(long, /^- more \d+$/m); assert.ok(long.includes('### A (rules)\n\nRule'), 'and there is still room for the rules'); assert.ok(long.length < 5000);
    const wide = await made({ A: 'Rule' }, { templates: [{ kind: 'document', name: 'Big', main: 0, blanks: Array.from({ length: 400 }, (_, i) => `blank-${i}`) }, ...forms(3, ['one'])] }); assert.match(wide, /„Big“[^\n]*blank-0, blank-1,[^\n]*, \+\d{3}$/m); assert.equal(wide.match(/^- document „Form/gm).length, 3, 'a form with many blanks leaves room for the others');
    const times = []; await briefOf(t, { ...none, known: Array.from({ length: 60 }, (_, i) => ({ name: `W${i}`, kind: 'text', file: `w${i}.docx`, size: 1_200_000 })), read: async (list) => { times.push(list.length); return list.map(() => null); } }); assert.equal(times.length, 20, 'big files never cost more questions than a request has');
    for (const [size, read] of [[60_000, 1], [60_001, 0]]) { let n = 0; await briefOf(t, { ...none, known: [{ name: 'a', kind: 'text', file: 'a.txt', size }], read: async (list) => { n += 1; return list.map(() => null); } }); assert.equal(n, read, String(size)); }
    for (const size of [0, 1, 5000, 13_000, 14_500, 20_000]) for (const count of [1, 40, 400]) { const got = await made(Object.fromEntries(Array.from({ length: count }, (_, i) => [`${'n'.repeat(60)} ${i}`, 'x'.repeat(size)])), { templates: forms(100, ['a'.repeat(40)]) }); assert.ok(got.length <= BRIEF_MAX, `${count} of ${size}: ${got.length}`); }
    const asked = []; await made(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`r${i}`, ''])), { read: async (list) => { asked.push(list.length); return list.map(() => ({ text: 'x'.repeat(20), whole: true })); } }); assert.ok(asked[0] === 25 && asked.length < 20, `once it is full, nothing more is read: ${asked.length}`);
    const sizes = []; await briefOf(t, { ...none, known: [['a.pdf', 5], ['b.docx', 3_000_000], ['c.txt', 70_000], ['d.docx', 1_500_000], ['e.docx', 1_500_000], ['f.csv', 5]].map(([file, size]) => ({ name: file, kind: 'text', file, size })), read: async (list) => { sizes.push(list.map((k) => k.file)); return list.map(() => null); } }); assert.deepEqual(sizes, [['d.docx'], ['e.docx', 'f.csv']], 'only what can be written, and not all of it at once');
    const page300 = await word(w, '<w:p><w:r><w:t>Long text of a rule. </w:t></w:r></w:p>'.repeat(60_000)); assert.equal(await textOf('long.docx', page300), null, 'a document that is cut is not written out as a whole one');
  },
  'library: values are only text in every kind of file': async (w) => {
    const { fill, blanksOf } = await load(w, 'fill.mjs'), put = async (type, text, values) => dec(await fill(enc(text), type, values));
    assert.equal(await put('csv', '{{a}};{{b}};{{c}}\n', { a: '=1+1', b: '-5,5', c: 'x;"y"' }), `'=1+1;"-5,5";"x;""y"""\n`);
    assert.equal(await put('html', '<b>{{ a }}</b>', { a: '<script>' }), '<b>&lt;script&gt;</b>');
    assert.equal(await put('dxf', '1\n{{a}}\n0\n', { a: 'Žába\nEOF' }), '1\n\\U+017D\\U+00E1ba EOF\n0\n');
    const old = Uint8Array.from([0x9e, ...enc('{{a}}')]); // a drawing in an older code page
    assert.deepEqual([...await fill(old, 'dxf', { a: 'x' })], [0x9e, 0x78], 'the bytes around stay');
    assert.equal(await put('txt', '{{a}} $& {{b}}', { a: '$&', b: '{{a}}' }), '$& $& {{a}}', 'a value is not filled in again');
    const { writeZip } = await load(w, 'zip-write.mjs'), xlsx = await writeZip([['xl/sharedStrings.xml', enc('<sst><si><t>{{a}}</t></si></sst>')]]);
    assert.deepEqual(await blanksOf(xlsx, 'xlsx'), ['a']);
    assert.match(await inside(await fill(xlsx, 'xlsx', { a: '=SUM(1)' }), 'xl/sharedStrings.xml'), /<si><t>=SUM\(1\)<\/t>/, 'a text stays a text');
  },
  'library: what can run or pretends to be something else does not come in': async (w) => {
    await w.seed();
    for (const [kind, file, bytes, why] of [
      ['document', 'a.docm', await word(w, TEXT), /cannot be uploaded/], ['document', 'a.docx', await word(w, TEXT, [['word/vbaProject.bin', enc('x')]]), /macro/], ['document', 'a.docx', enc('MZ'), /cannot be uploaded/],
      ['document', 'a.docx', enc('PK\u0003\u0004 broken'), /cannot be read/], ['slides', 'a.pptx', await word(w, TEXT), /cannot be uploaded/], ['email', 'a.html', enc('<p onclick="x()">'), /macro/], ['drawing', 'a.svg', enc('<svg><script/></svg>'), /macro/],
      ['drawing', 'a.dxf', Uint8Array.of(65, 0, 66), /cannot be uploaded/], ['document', 'a.exe', enc('x'), /cannot be uploaded/], ['document', 'a.pdf', enc('%PDX'), /cannot be uploaded/],
    ]) { const r = await add(w, kind, 'X', file, bytes); assert.equal(r.status, 400, file); assert.match(r.text, why, file); }
    assert.equal((await add(w, 'text', 'X', 'a.txt', enc('x'))).status, 400, 'another shelf');
    assert.equal((await add(w, 'document', '', 'a.pdf', enc('%PDF'))).status, 400);
    assert.equal((await add(w, 'document', 'X', 'a.pdf', new Uint8Array(9 * 1024 * 1024))).status, 413);
    assert.equal(w.db.rows('SELECT * FROM library').length, 0);
    assert.equal((await add(w, 'document', 'X', 'a.pdf', enc('%PDF'), 'template', { email: JANA })).status, 403);
  },
  'library: a new version replaces the old one everywhere, and an administrator can go back': async (w) => {
    await w.seed();
    await add(w, 'document', 'Offer', 'a.txt', enc('x'));
    for (const n of [1, 2]) await add(w, 'email', 'Hello', 'a.txt', enc(`v${n} {{a}}`));
    const now = async (aud = APP) => dec((await w.call(aud, 'fill', 'email', { a: '!' })).bytes);
    assert.equal(await now(), 'v2 !');
    const [item] = w.db.rows('SELECT id FROM library'), files = w.db.rows('SELECT id FROM library_files ORDER BY id');
    assert.match((await page(w, P)).text, /Older versions[^]*version 1/);
    assert.equal((await change(w, P, { action: 'library-use', id: item.id, file: files[0].id })).status, 303);
    assert.equal(await now(), 'v1 !');
    await add(w, 'email', 'Short', 'b.txt', enc('short {{a}}'));
    assert.equal(await now(), 'v1 !', 'a second template waits until somebody chooses it');
    const [, second] = w.db.rows('SELECT id FROM library ORDER BY id');
    await change(w, `/app?id=${APP2}`, { action: 'library-own', aud: APP2, kind: 'email', item: second.id });
    assert.deepEqual([await now(), await now(APP2)], ['v1 !', 'short !'], 'an exception of one app');
    await change(w, P, { action: 'library-main', id: second.id });
    await change(w, `/app?id=${APP2}`, { action: 'library-own', aud: APP2, kind: 'email', item: 0 });
    assert.deepEqual([await now(), await now(APP2)], ['short !', 'short !']);
    assert.match((await add(w, 'document', 'Short', 'b.pdf', enc('%PDF'))).text, /has this name already/);
    w.db.sqlite.exec("UPDATE library_files SET size = 3 WHERE file LIKE 'Short%'");
    assert.deepEqual(await w.call(APP, 'fill', 'email', { a: '!' }), { error: 'failed' }, 'a damaged file is not given out');
  },
  'library: a file uploaded by mistake can be deleted with all its versions; the next one of its kind takes its place': async (w) => {
    await w.seed(); for (const n of [1, 2]) await add(w, 'email', 'Wages', 'a.txt', enc(`v${n}`)); await add(w, 'email', 'Hello', 'b.txt', enc('hello'));
    assert.equal(dec((await w.call(APP, 'template', 'email')).bytes), 'v2'); assert.match((await page(w, P)).text, /Delete: Wages[^]*It stays in the copies of data/);
    assert.equal((await change(w, P, { action: 'library-remove', id: 1 }, { email: JANA })).status, 403); assert.equal((await change(w, P, { action: 'library-remove', id: 1 })).status, 303);
    assert.equal(dec((await w.call(APP, 'template', 'email')).bytes), 'hello'); assert.deepEqual(await w.call(APP, 'template', 'Wages'), { error: 'none' });
    assert.deepEqual([w.db.rows('SELECT * FROM library_files').length, w.db.rows('SELECT * FROM library_bytes').length, w.db.rows("SELECT app FROM history WHERE action = 'library-remove'")], [1, 1, [{ app: 'Wages' }]]);
  },
  'library: files go out only as a download, to an administrator': async (w) => {
    await w.seed();
    await add(w, 'email', 'He "llo"', 'a.html', enc('<p>{{a}}</p>'));
    const send = (fields, options) => w.admin(fields, { path: P, headers: EN, ...options });
    const res = await send({ action: 'library-try', id: 1 });
    assert.deepEqual([res.status, await res.text()], [200, '<p>A</p>']);
    assert.equal(res.headers.get('Content-Disposition'), "attachment; filename*=UTF-8''He%20llo.html");
    assert.match(res.headers.get('Content-Security-Policy'), /sandbox/);
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal((await send({ action: 'library-get', id: 1 }, { email: JANA })).status, 403);
    assert.equal((await send({ action: 'library-get', id: 99 })).status, 400);
  },
  'library: the look goes to the desk, to the apps and back': async (w) => {
    await w.seed();
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1, 2), look = (more, file) => change(w, P, upload({ action: 'look', accent: '#17658a', font: 'Calibri', lines: 'Street 1', ...more }, file));
    await change(w, '/settings', { action: 'company', name: 'Acme' });
    assert.equal((await look({}, ['logo', 'l.png', png])).status, 303);
    const logo = 'data:image/png;base64,iVBORwEC';
    assert.deepEqual(await w.call(APP, 'look'), { name: 'Acme', accent: '#17658a', logo, font: 'Calibri', lines: 'Street 1' });
    assert.ok((await page(w, P)).text.includes(`<img src="${logo}"`));
    assert.match((await page(w, '/look.css')).text, /--accent:#17658a;--on-accent:#ffffff/);
    const bad = (await look({ accent: '#0a0b0c', font: 'Arial', lines: 'x'.repeat(401) })).text; assert.match(bad, /name="accent" value="#0a0b0c"/, 'the colour stays'); assert.match(bad, /<option selected>Arial</, 'and what was chosen'); assert.equal(bad.split(' selected').length, 2);
    for (const [more, file] of [[{ accent: 'red' }], [{ font: 'x"y' }], [{ lines: 'x'.repeat(401) }], [{}, ['logo', 'l.png', enc('<svg/>')]], [{}, ['logo', 'l.png', new Uint8Array(101 * 1024)]]]) assert.equal((await look(more, file)).status, 400, JSON.stringify(more));
    await look({ accent: '#000000' });
    assert.equal((await w.call(APP, 'look')).logo, logo, 'the logo stays when only the colour changes');
    await change(w, P, { action: 'look-back' });
    assert.equal((await w.call(APP, 'look')).accent, '#17658a');
    await change(w, P, { action: 'look-back' });
    assert.equal((await w.call(APP, 'look')).accent, '');
    assert.equal((await change(w, P, { action: 'look-back' })).status, 400, 'nothing older');
  },
  'library: knowledge is given to the apps by its name': async (w) => {
    await w.seed();
    await add(w, 'rules', 'Prices', 'p.txt', enc('Transport is always charged.'), 'knowledge');
    assert.deepEqual(await w.call(APP, 'knowledge'), [{ name: 'Prices', kind: 'rules', version: 1, file: 'Prices.txt' }]);
    assert.equal(dec((await w.call(APP, 'knowledge', 'prices')).bytes), 'Transport is always charged.');
    assert.deepEqual(await w.call(APP, 'knowledge', 'x'), { error: 'none' });
    assert.deepEqual(await w.call(APP, 'template', 'Prices'), { error: 'none' }, 'knowledge is no template');
  },
  'rules: after "Done" one empty line may be filled in; the sentence is in the library and in the file for the next app': async (w) => {
    await repaired(w, 2);
    const asked = await page(w, '/?done=1'); assert.match(asked.text, /Does it hold for other apps too\? Write it in one sentence\./); assert.match(asked.text, /name="rule" value="" maxlength="200">/, 'the words of the colleague are not filled in');
    assert.ok(!asked.text.includes('Totals are wrong') && !/name="rule"/.test((await page(w)).text) && !/name="rule"/.test((await page(w, '/?done=99')).text));
    for (const nothing of ['', '  \n\u200b ']) assert.equal((await tell(w, nothing)).to, '/'); assert.equal(w.db.rows('SELECT * FROM library').length, 0, 'an empty field does nothing');
    assert.equal((await tell(w, 'Sales are without VAT.')).to, '/?saved'); assert.match((await page(w, '/?saved')).text, /The rule is in the Library/);
    assert.equal((await tell(w, 'Prices are in euros.', 2)).to, '/?saved'); assert.equal((await tell(w, 'Prices are in euros.', 2)).to, '/?saved', 'the second tap');
    assert.match(await kept(w), /^- \d{4}-\d\d-\d\d · Faktury · Sales are without VAT\.\n- \d{4}-\d\d-\d\d · Faktury · Prices are in euros\.\n$/);
    assert.deepEqual(w.db.rows('SELECT version, whole FROM library_files ORDER BY id').map((r) => [r.version, r.whole]), [[1, 1], [2, 1]], 'a new version, the old one stays');
    assert.equal((await change(w, '/', { action: 'message', id: 1, state: 'closed' })).to, '/', 'a refused report asks nothing'); assert.equal((await tell(w, 'Late.')).status, 400, 'only after a repair');
    await w.desk('/missing', { action: 'wish', text: 'An app for holidays' }); assert.equal((await change(w, '/', { action: 'message', id: 3, state: 'done' })).to, '/', 'nor a wish');
    await add(w, 'rules', 'Offers', 'o.txt', enc('Valid for 30 days.'), 'knowledge'); await add(w, 'example', 'A sample', 's.txt', enc('Like this.'), 'knowledge');
    const { text } = { text: await (await w.admin({ action: 'library-brief' }, { path: P, headers: EN })).text() };
    assert.match(text, /## Rules from repairs\n\n[^\n]+\n\n- [^\n]*Prices are in euros\.\n- [^\n]*Sales are without VAT\.\n\n## Knowledge\n\n### A sample \(Example\)[^]*### Offers \(Rules\)/); assert.equal(text.split('Sales are without VAT.').length, 2, 'exactly once');
    const taken = await add(w, 'rules', RULE_NAME.toLowerCase(), 'x.txt', enc('x'), 'knowledge'); assert.equal(taken.status, 400); assert.match(taken.text, /has this name already/); assert.match(await kept(w), /VAT/);
  },
  'rules: two sentences at the same moment are both kept': async (w) => {
    await repaired(w); const { addRule, readRules } = await load(w, 'files.mjs'), send = (text) => addRule(w.db, OWNER, { text, app: 'Faktury', at: w.clock });
    for (const pair of [['One.', 'Two.'], ['Three.', 'Four.']]) assert.deepEqual((await w.during(() => Promise.allSettled(pair.map(send)))).map((r) => r.value), [null, null]);
    assert.deepEqual((await readRules(w.db)).rules.map((r) => r.text).sort(), ['Four.', 'One.', 'Three.', 'Two.']);
    assert.deepEqual([w.db.rows('SELECT * FROM library').length, w.db.rows('SELECT * FROM library_files').length, w.db.rows("SELECT * FROM history WHERE action = 'library'").length], [1, 4, 4]);
  },
  'rules: a sentence is one plain line or it does not get in': async (w) => {
    await repaired(w); const last = async (text) => { assert.equal((await tell(w, text)).to, '/?saved', text); return (await kept(w)).split('\n').at(-2).split(' · ').slice(2).join(' · '); };
    for (const [text, out] of [['One\r\n- 2026-01-01 · X · two\u2028three\u0085four', 'One - 2026-01-01 · X · two three four'], ['# Heading', '# Heading'], ['<b>Bold</b> <!-- hidden', '‹b>Bold‹/b> ‹!-- hidden'], ['Discount < 5 % & margin > 20 %', 'Discount < 5 % & margin > 20 %'], ['a\u202eb\u200bc', 'a b c'], ['x'.repeat(200), 'x'.repeat(200)]]) assert.equal(await last(text), out);
    assert.equal((await kept(w)).trim().split('\n').length, 6); const long = await tell(w, 'y'.repeat(201)); assert.equal(long.status, 400); assert.match(long.text, /The sentence is too long\. It may have 200 characters/); assert.ok(long.text.includes('y'.repeat(201)), 'what was written stays');
    assert.equal((await kept(w)).trim().split('\n').length, 6); const brief = await (await w.admin({ action: 'library-brief' }, { path: P, headers: EN })).text(); assert.ok(!/^# Heading|<b>|<!--/m.test(brief));
    assert.ok((await page(w, P)).text.includes('Discount &lt; 5 % &amp; margin &gt; 20 %'));
    w.db.sqlite.prepare('UPDATE apps SET name = ? WHERE aud = ?').run('A · B\n# C', APP); assert.equal((await tell(w, 'Odd app.')).to, '/?saved'); assert.match(await kept(w), / · A - B # C · Odd app\.\n$/, 'the name of an app cannot break the line');
  },
  'rules: nobody but an administrator writes, deletes or puts back a rule': async (w) => {
    await repaired(w); const { addRule, backRule, removeRule } = await load(w, 'files.mjs'), rule = { text: 'Mine.', app: 'x', at: w.clock };
    assert.equal((await tell(w, 'Mine.', 1, { email: JANA })).status, 403); assert.equal((await tell(w, 'Mine.', 1, { origin: 'https://evil.example' })).status, 403);
    await assert.rejects(() => addRule(w.db, JANA, rule)); assert.equal(w.db.rows('SELECT * FROM library').length, 0);
    await tell(w, 'First.'); await tell(w, 'Second.'); await change(w, P, { action: 'rule-remove', rule: 'First.' }); const before = await kept(w);
    for (const action of ['rule-remove', 'rule-back']) assert.equal((await change(w, P, { action, rule: action === 'rule-back' ? 'First.' : 'Second.' }, { email: JANA })).status, 403);
    for (const work of [() => addRule(w.db, JANA, rule), () => removeRule(w.db, JANA, 'Second.'), () => backRule(w.db, JANA, 'First.')]) await assert.rejects(work);
    assert.equal(await kept(w), before); assert.deepEqual([w.db.rows('SELECT * FROM library_files').length, w.db.rows('SELECT * FROM library_bytes').length], [3, 3]);
  },
  'rules: one sentence is deleted and put back, the history says so; fifty is the end': async (w) => {
    await repaired(w); const { RULES, addRule } = await load(w, 'files.mjs'); await tell(w, 'Old.'); await tell(w, 'Good.');
    assert.equal((await change(w, P, { action: 'rule-remove', rule: 'Old.' })).status, 303); assert.ok(!(await kept(w)).includes('Old.'));
    assert.match((await page(w, P)).text, /Rules from repairs[^]*Sentences \(1 of 50\)[^]*Good\.[^]*Deleted lately[^]*Old\./); assert.equal((await change(w, P, { action: 'rule-remove', rule: 'Old.' })).status, 303, 'already gone');
    assert.match((await change(w, P, { action: 'rule-back', rule: 'Never written.' })).text, /This cannot be saved/, 'only what was there'); assert.equal((await change(w, P, { action: 'rule-back', rule: 'Old.' })).status, 303); assert.match(await kept(w), / · Faktury · Old\./);
    assert.deepEqual(w.db.rows('SELECT action, app FROM history WHERE app = ? ORDER BY id', RULES.name).map((h) => h.action), ['library', 'library', 'library-remove', 'library']);
    for (const text of ['Old.', 'Good.']) await change(w, P, { action: 'rule-remove', rule: text }); assert.equal(await kept(w), '', 'the last one goes too'); assert.equal((await page(w, P)).status, 200);
    assert.ok(!(await (await w.admin({ action: 'library-brief' }, { path: P, headers: EN })).text()).includes('## Rules from repairs'));
    const many = /There are many rules already/, fill = async (from, to) => { for (let n = from; n < to; n += 1) await addRule(w.db, OWNER, { text: `${n} ${'z'.repeat(195)}`, app: 'A'.repeat(90), at: w.clock }); };
    await fill(0, 39); assert.doesNotMatch((await page(w, P)).text, many); await fill(39, 40); assert.match((await page(w, P)).text, many); assert.match((await page(w, '/?saved')).text, many);
    await fill(40, 50); const full = await tell(w, 'One more.'); assert.equal(full.status, 400); assert.match(full.text, /There are 50 rules and no more fit in/); assert.equal((await change(w, P, { action: 'rule-back', rule: 'Good.' })).status, 400); assert.equal((await kept(w)).trim().split('\n').length, 50);
    const { OFFICE } = await load(w, 'words.mjs'); for (const [key, n] of [['ruleFull', RULES.most], ['ruleLong', RULES.long]]) assert.ok(OFFICE[key].every((s) => s.includes(String(n))), key);
  },
  'rules: the file for the next app holds each once, never overflows and says what did not fit': async (w) => {
    const { BRIEF_MAX, briefOf } = await load(w, 'brief.mjs'), t = (k, v) => (v ? `${k} ${Object.values(v).join()}` : k), forms = Array.from({ length: 300 }, (_, i) => ({ kind: 'document', name: `Form ${i}`, main: 0, blanks: ['a'.repeat(40)] })), sites = Array.from({ length: 200 }, (_, i) => ({ site: `s${i}.example`, why: 'w'.repeat(60) }));
    for (const [size, templates, web] of [[80, [], []], [255, [], []], [255, forms, sites]]) for (const count of [0, 200]) {
      const lines = Array.from({ length: 50 }, (_, i) => `- rule ${String(i).padStart(2, '0')} ${'x'.repeat(size - 10)}`), known = Array.from({ length: count }, (_, i) => ({ name: `Example ${i}`, kind: 'example', file: `e${i}.txt`, size: 200 }));
      const all = await briefOf(t, { at: 'now', look: {}, templates, sites: web, known, rules: { file: 'r.md', lines }, read: async (list) => list.map(() => ({ text: 'e'.repeat(200), whole: true })) }), out = [...all.matchAll(/^- rule (\d\d) /gm)].map((m) => Number(m[1]));
      assert.ok(all.length <= BRIEF_MAX, `${size} ${count}: ${all.length}`); assert.deepEqual(out, out.map((_, i) => i), 'the newest ones, each once'); assert.ok(out.length >= 15, String(out.length)); assert.ok(all.indexOf('## fixRules') < all.indexOf('## knowledge'));
      const whole = out.length === 50; assert.equal(whole, size === 80 || !templates.length && !count || out.length === 50); assert.equal(all.includes('- fixRules (r.md)'), !whole, 'named among what did not fit'); if (!whole) assert.ok(all.includes(`- more ${50 - out.length}\n`), 'and counted');
    }
  },
  'rules: a file somebody uploaded under this name before is not touched, a damaged one is named': async (w) => {
    await repaired(w); w.db.sqlite.exec(`INSERT INTO library (shelf, kind, name, at, actor) VALUES ('knowledge', 'rules', '${RULE_NAME}', 'x', 'x'); INSERT INTO library_files (item, version, file, size, sha256, whole, at, actor) VALUES (1, 1, 'Old.md', 0, 'x', 1, '2026-12-01', 'x'); UPDATE library SET current = 1`);
    const taken = await tell(w, 'New.'); assert.equal(taken.status, 400); assert.match(taken.text, /has another file with the name/); assert.equal(w.db.rows('SELECT * FROM library_files').length, 1); assert.equal((await page(w, P)).status, 200);
    await change(w, P, { action: 'library-remove', id: 1 }); assert.equal((await tell(w, 'New.')).to, '/?saved'); w.db.sqlite.exec("UPDATE library_files SET sha256 = 'x'");
    assert.equal((await page(w, P)).status, 200); assert.match(await (await w.admin({ action: 'library-brief' }, { path: P, headers: EN })).text(), /add them on their own\n\n- Pravidla z oprav \(pravidla-z-oprav\.md\)/);
  },
  'rules: a sentence said again or put back holds from that day, so it wins over what was said meanwhile': async (w) => {
    await repaired(w); const DAY = 86_400_000, said = async () => (await kept(w)).trim().split('\n').map((l) => l.slice(2)), today = () => new Date(w.clock).toISOString().slice(0, 10), files = () => w.db.rows('SELECT * FROM library_files').length;
    const [NET, GROSS] = ['Without VAT.', 'With VAT.'], first = today(); await tell(w, NET); w.clock += 31 * DAY; await tell(w, GROSS); w.clock += 31 * DAY;
    w.db.sqlite.prepare('UPDATE apps SET name = ? WHERE aud = ?').run('Offers', APP); assert.equal((await tell(w, NET)).to, '/?saved'); const again = today(); assert.notEqual(again, first);
    assert.equal((await said()).at(-1), `${again} · Offers · ${NET}`, 'the new day and the new app'); assert.equal((await said()).length, 2, 'and once only');
    const brief = await (await w.admin({ action: 'library-brief' }, { path: P, headers: EN })).text(); assert.ok(brief.indexOf(NET) < brief.indexOf(GROSS), 'the newest first');
    const count = files(); assert.equal((await tell(w, NET)).to, '/?saved'); assert.equal(files(), count, 'a second tap writes nothing');
    await tell(w, GROSS); await tell(w, NET); assert.match((await said()).at(-1), / · Without VAT\.$/, 'also when it all happens on one day');
    await change(w, P, { action: 'rule-remove', rule: NET }); w.clock += DAY; await tell(w, GROSS); w.clock += DAY; assert.equal((await change(w, P, { action: 'rule-back', rule: NET })).status, 303);
    assert.equal((await said()).at(-1), `${today()} · Offers · ${NET}`, 'put back = it holds from today'); const back = files(); await change(w, P, { action: 'rule-back', rule: NET }); assert.equal(files(), back, 'a second tap');
    const { RULES, addRule } = await load(w, 'files.mjs'); for (let n = 2; n < RULES.most; n += 1) await addRule(w.db, OWNER, { text: `${n}.`, app: 'x', at: w.clock }); assert.equal((await tell(w, GROSS)).to, '/?saved', 'a repeated one needs no new place'); assert.equal((await said()).length, RULES.most);
  },
  'rules: the question and "saved" do not stay for the next change on the page': async (w) => {
    await repaired(w); for (const text of ['Holidays', 'Trips', 'Cars', 'Rooms']) await w.desk('/missing', { action: 'wish', text });
    const ids = w.db.rows("SELECT id FROM messages WHERE kind = 'wish' ORDER BY id").map((m) => m.id); assert.equal(ids.length, 4); let n = 0;
    for (const from of ['/?done=1', '/?saved']) for (const state of ['done', 'closed']) { const { status, to } = await change(w, from, { action: 'message', id: ids[n], state }); n += 1; assert.deepEqual([status, to], [303, '/'], `${from} ${state}`); }
    const after = (await page(w)).text; assert.ok(!/name="rule"/.test(after) && !after.includes('The rule is in the Library'));
    for (const from of ['/?done=1', '/?saved']) assert.equal((await change(w, from, { action: 'seen', id: 1 })).to, '/', 'any other change too'); assert.equal((await change(w, '/?q=fak&saved', { action: 'seen', id: 1 })).to, '/?q=fak', 'what was looked for stays');
  },
  'rules: a damaged file says what helps, and an older version or a deletion does help': async (w) => {
    await repaired(w); await tell(w, 'One.'); await tell(w, 'Two.'); const [item] = w.db.rows('SELECT id FROM library'), [old, last] = w.db.rows('SELECT id FROM library_files ORDER BY id'), HELP = /The file with the rules is damaged\. In the Library go back to an older version/;
    const uses = () => w.db.rows("SELECT * FROM history WHERE action = 'library' AND app = ?", RULE_NAME).length;
    for (const damage of ["sha256 = 'x'", 'size = 3']) {
      w.db.sqlite.exec(`UPDATE library_files SET ${damage} WHERE id = ${last.id}`); const said = await tell(w, 'Three.'); assert.equal(said.status, 400); assert.match(said.text, HELP); assert.ok(said.text.includes('Three.'), 'what was written stays');
    }
    const shown = (await page(w, P)).text; assert.match(shown, HELP); assert.match(shown, /Older versions/); for (const action of ['rule-remove', 'rule-back']) assert.match((await change(w, P, { action, rule: 'One.' })).text, HELP);
    const before = uses(); await change(w, P, { action: 'library-use', id: item.id, file: old.id }, { email: JANA }); assert.equal(uses(), before); await change(w, P, { action: 'library-use', id: item.id, file: old.id }); assert.equal(uses(), before + 1, 'the history says that the rules changed');
    await change(w, P, { action: 'library-use', id: item.id, file: old.id }); await change(w, P, { action: 'library-use', id: item.id, file: 999 }); assert.equal(uses(), before + 1, 'only a real change');
    assert.doesNotMatch((await page(w, P)).text, HELP); assert.equal((await tell(w, 'Three.')).to, '/?saved'); assert.match(await kept(w), /One\.\n[^\n]*Three\.\n$/);
    w.db.sqlite.exec("UPDATE library_files SET sha256 = 'x'"); await change(w, P, { action: 'library-remove', id: item.id }); assert.equal((await tell(w, 'Four.')).to, '/?saved');
  },
  'rules: an upload that broke off under the name in small letters leaves the sentences in our hands': async (w) => {
    await repaired(w); w.db.sqlite.exec(`INSERT INTO library (shelf, kind, name, at, actor) VALUES ('knowledge', 'rules', '${RULE_NAME.toLowerCase()}', 'x', 'x')`);
    assert.equal((await tell(w, 'Mine.')).to, '/?saved'); assert.match((await page(w, P)).text, /Sentences \(1 of 50\)[^]*Mine\./);
    assert.match(await (await w.admin({ action: 'library-brief' }, { path: P, headers: EN })).text(), /## Rules from repairs\n[^]*Mine\./); assert.equal((await change(w, P, { action: 'rule-remove', rule: 'Mine.' })).status, 303); assert.equal(await kept(w), '');
  },
};
