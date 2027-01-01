// wizard/js/soubor-davka.js — the list of files of the page for files (T100e, #1120): what the person picked or dropped, one row for a file and one for a whole folder, read one after another. A file that cannot be read says why in its row and never stops the others.
// Only the list and the reading are here; what the AI will see is made by soubor.js, which calls this file. Both are written into soubor.html by scripts/wizard/file-page.mjs, so it runs in the frame that sees nothing of the wizard.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardFileBatch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // the same names as in soubor-ram.js (a test compares them)
  const LIB = 'teamwain-file-pdf', FILES = 'teamwain-file-list', DRAG = 'teamwain-file-drag';
  const LIB_MS = 20000; // the longest wait for the reader of PDF files
  const BAD_LISTED = 8; // files of a folder that could not be read, each with its sentence
  /** Files a system or an open program makes by itself; nobody picked them. */
  const JUNK = /(?:^|\/)(?:\.[^/]*|~\$[^/]*|__MACOSX|Thumbs\.db|desktop\.ini)(?:\/|$)/i;

  const extension = (name) => ((/\.([a-z0-9]{1,5})$/i.exec(name) || [])[1] || '?').toUpperCase();

  /** `h` = what soubor.js lends: win, doc, el, tr, say, intake, getState, post(data), changed() = the list or a row of it is another one, settled() = everything is read. */
  function create(h) {
    const { win, el, tr, intake } = h, { files: MOST, bytes: MOST_BYTES } = intake.BATCH;
    let next = 0, running = false, library = null, arrived = null, askedAt = 0;

    const all = () => h.getState().items.flatMap((i) => i.files);
    const good = () => all().filter((f) => f.doc);
    const waiting = () => all().filter((f) => !f.doc && !f.problem);
    const limits = () => ({ files: MOST, mb: Math.round(MOST_BYTES / 1024 / 1024) });

    /** pdf.js comes from the wizard as text and starts only when it is exactly the file the policy of this page names. Resolves null when it does not come. */
    function pdf() {
      if (library) return Promise.resolve(library);
      if (!arrived) { arrived = new Promise((ok) => { h.onLibrary = ok; }); askedAt = 0; }
      if (!askedAt) { askedAt = Date.now(); h.post({ type: LIB }); }
      return Promise.race([arrived, new Promise((ok) => { win.setTimeout(() => ok(null), LIB_MS); })]).then((lib) => { library = lib; if (!lib) arrived = null; return lib; });
    }
    /** The two scripts, or null = the wizard could not get them. */
    function take(parts) {
      if (library) return;
      const done = h.onLibrary || ((lib) => { library = lib; });
      if (!Array.isArray(parts)) { done(null); return; }
      for (const text of parts) { const script = h.doc.createElement('script'); script.type = 'module'; script.textContent = String(text); h.doc.head.append(script); }
      const end = Date.now() + LIB_MS, look = () => { if (win.pdfjsLib && win.pdfjsWorker) done(win.pdfjsLib); else if (Date.now() < end) win.setTimeout(look, 30); else done(null); };
      look();
    }

    /** `list` = [{ file, path }]; a path with a slash belongs to the folder it starts with. What is over the caps is counted and said. `folder` = { missed, more } of a dropped folder: what the wizard could not open in it, and whether it stopped before the end. */
    function add(list, folder = {}) {
      const state = h.getState(), folders = new Map(), said = [], wanted = list.filter(({ file, path }) => file && !JUNK.test(path || file.name));
      if (wanted.some(({ path }) => path && path.includes('/'))) wanted.sort((a, b) => String(a.path).localeCompare(String(b.path), undefined, { numeric: true })); // a folder comes in no order
      let count = all().length, bytes = all().reduce((n, f) => n + f.file.size, 0), over = 0;
      state.problem = '';
      const same = (a, b, pa, pb) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified && pa === pb;
      for (const { file, path = '' } of wanted) {
        if (all().some((f) => same(f.file, file, f.path, path))) continue;
        if (count + 1 > MOST || bytes + file.size > MOST_BYTES) { over += 1; continue; }
        count += 1; bytes += file.size;
        const top = path.includes('/') ? path.split('/')[0] : '', one = { key: `f${next++}`, name: file.name, path, file, doc: null, problem: '', gone: false };
        if (top && folders.has(top)) { folders.get(top).files.push(one); continue; }
        const item = { key: `i${next++}`, name: top || file.name, folder: !!top, files: [one] };
        if (top) folders.set(top, item);
        state.items.push(item);
      }
      if (over) said.push(tr('file.over', { n: over, ...limits() }));
      else if (list.length && !wanted.length) said.push(tr('file.folder.empty'));
      if (folder.missed > 0) said.push(tr('file.folder.missed', { n: folder.missed }));
      if (folder.more) said.push(tr('file.folder.big', { n: list.length }));
      state.problem = said.join(' ');
      if (waiting().length) read(); else h.settled();
    }

    /** Taken away at any time, also in the middle of the reading. */
    function remove(key) {
      const state = h.getState(), item = state.items.find((i) => i.key === key);
      if (!item) return;
      for (const f of item.files) { f.gone = true; if (f.stop) f.stop(); }
      state.items = state.items.filter((i) => i !== item); state.problem = '';
      if (waiting().length) h.changed(); else h.settled();
    }

    async function readOne(f) {
      const stopped = new Promise((ok) => { f.stop = () => ok(null); });
      const fail = (code) => Object.assign(new Error(code), { name: 'IntakeError', code });
      try {
        if (f.file.size > intake.LIMITS.fileBytes) throw fail('tooBig');
        const buffer = await Promise.race([f.file.arrayBuffer(), stopped]);
        if (f.gone || !buffer) return;
        const bytes = new Uint8Array(buffer), isPdf = String.fromCharCode(...bytes.subarray(0, 1024)).includes('%PDF-');
        const doc = await Promise.race([Promise.resolve(isPdf ? pdf() : null).then((lib) => intake.readFile({ name: f.name, bytes }, { pdf: lib, now: () => { if (f.gone) throw fail('timeout'); return Date.now(); } })), stopped]);
        if (doc) f.doc = Object.assign(doc, { key: f.key });
      } catch (e) { f.problem = e && e.name === 'IntakeError' ? h.say(`error.${e.code}`) : tr('file.error'); }
    }
    async function read() {
      h.changed();
      if (running) return;
      running = true;
      for (let f = waiting()[0]; f; f = waiting()[0]) {
        await new Promise((ok) => { win.setTimeout(ok, 20); }); // lets the browser show the row, and hear a tap on the cross
        if (!f.gone) await readOne(f);
        if (waiting().length) h.changed();
      }
      running = false;
      h.settled();
    }

    function infoOf(f) {
      const d = f.doc;
      if (!d) return f.problem ? '' : tr('file.reading');
      if (d.kind === 'excel') return tr('file.first.info', h.countsOf(d.book));
      const size = d.pages ? tr('file.info.pages', { n: d.pages }) : tr('file.info.rows', { n: d.book ? d.book.sheets[0].rows : d.lines.length });
      return d.blank ? `${size} ${tr('file.info.blank', { n: d.blank })}` : size;
    }
    const kindOf = (f) => (f.doc ? intake.KINDS[f.doc.kind] : extension(f.name));
    /** One row for a file, one for a folder with the number of its files. */
    function row(item, i) {
      const bad = item.files.filter((f) => f.problem), kinds = new Set(item.files.map(kindOf)), left = item.files.filter((f) => !f.doc && !f.problem).length;
      const info = item.folder ? [tr('file.folder.info', { n: item.files.length }), left ? tr('file.reading') : ''].filter(Boolean).join(' ') : infoOf(item.files[0]);
      const problems = bad.slice(0, BAD_LISTED).map((f) => el('p', { class: 'problem', role: 'alert' }, item.folder ? `${f.name}: ${f.problem}` : f.problem));
      if (bad.length > BAD_LISTED) problems.push(el('p', { class: 'problem' }, tr('file.folder.bad', { n: bad.length })));
      return el('li', {},
        el('span', { class: 'file-kind', 'aria-hidden': 'true' }, kinds.size === 1 ? [...kinds][0] : tr('file.folder.kind')),
        el('div', {}, el('b', { id: `name-${i}`, tabindex: '-1' }, item.name), info ? el('p', {}, info) : null, ...problems),
        el('button', { type: 'button', class: 'btn quiet file-x', id: i ? `remove-${i}` : 'remove', 'aria-label': tr('file.first.remove', { name: item.name }), onclick: () => remove(item.key) }, '×'));
    }
    const list = () => { const { items } = h.getState(); return items.length ? el('ul', { class: 'file-list', id: 'files' }, items.map(row)) : null; };

    /** What was dropped into the frame itself. A folder cannot be opened here (the frame has no origin): the wizard catches it (soubor-ram.js), else the button helps. */
    function dropped(data) {
      const items = [...(data.items || [])].map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)), files = [...data.files];
      add(files.filter((f, i) => !(items[i] && items[i].isDirectory)).map((file) => ({ file })));
      if (items.some((i) => i && i.isDirectory)) { h.getState().problem = tr('file.folder.drop'); h.repaint(); }
    }
    const picked = (input) => { const files = [...input.files].map((file) => ({ file, path: file.webkitRelativePath || '' })); try { input.value = ''; } catch { /* only for picking the same one again */ } add(files); };

    /** The place for files, small once there are some, and the button for a folder where the browser has one. */
    function pickers(big) {
      const probe = h.doc.createElement('input');
      return [
        el('label', { class: 'card file-drop', id: 'drop' }, el('input', { type: 'file', id: 'file', multiple: '', 'aria-describedby': 'types', onchange: (e) => picked(e.target) }), ...big),
        'webkitdirectory' in probe ? el('label', { class: 'file-folder' }, el('input', { type: 'file', id: 'folder', webkitdirectory: '', multiple: '', onchange: (e) => picked(e.target) }), el('span', { class: 'btn quiet link-like' }, tr('file.folder.pick'))) : null,
      ];
    }

    return { add, dropped, remove, list, pickers, good, waiting, limits, take };
  }

  return { LIB, FILES, DRAG, JUNK, create };
});
