// wizard/js/soubor-ram.js — the wizard's side of the page for a file (T73e, #842): puts soubor.html into a frame that sees neither the session nor the storage of the wizard,
// and takes from it ONLY the approved text and the record of the consent. The frame reads a file of a stranger, so nothing it says is trusted: the sender and the whole shape are checked.
// Opened by the screen "Add a file" (predat.js, createScreens) and by the first step (first-file.js, `first`: T100c, #1119). There one tick approves and the page is only as high as what is in it. The same file runs in the browser (window.WizardFileFrame) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./langs.js'));
  else root.WizardFileFrame = factory(root.WizardLangs);
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';

  var START = 'teamwain-file-start'; // the same two names as in soubor.js (a test compares them)
  var APPROVED = 'teamwain-file-approved';
  var LOOK = 'teamwain-file-look'; // T100a: light or dark, picked in the wizard (brand/theme.js); the frame has no storage of its own
  var STATE = 'teamwain-file-state', SIZE = 'teamwain-file-size', IDEA = 'teamwain-file-idea'; // the first step only: is a file picked, how high is the page; the idea changed
  var LIB = 'teamwain-file-pdf', FILES = 'teamwain-file-list', DRAG = 'teamwain-file-drag'; // T100e: the reader of PDF files, files dropped over the frame (as in soubor-davka.js)
  var PDF = ['vendor/pdf/pdf.min.mjs', 'vendor/pdf/pdf.worker.min.mjs']; // our own copy; the frame starts it only when it is exactly the one its policy names
  var MAX_ENTRIES = 2000; // files looked for in a dropped folder; the page for files has its own, lower cap and says it
  var MAX_HEIGHT = 60000;
  var MAX_TEXT = 45000; // GitHub takes 65 536 characters in one text
  var MAX_ITEMS = 10;
  var MAX_SENTENCE = 500;
  var MAX_FILES = 999; // three digits in the mark of the idea (predat.js)

  function hasOnly(o, keys) {
    return !!o && typeof o === 'object' && Object.keys(o).sort().join() === keys.slice().sort().join();
  }
  function isText(v, max) { return typeof v === 'string' && v.trim() !== '' && v.length <= max; }
  function isItem(i) {
    return hasOnly(i, ['topic', 'version', 'text']) && typeof i.topic === 'string' && /^[a-z]{1,30}$/.test(i.topic) && Number.isInteger(i.version) && i.version > 0 && isText(i.text, MAX_SENTENCE);
  }

  /** The approved text and the consent as a new object, or null: another shape, too long, no consent, or a public project without its own sentence. */
  function readApproved(data, isPublic) {
    var many = !!data && Number.isInteger(data.files) && data.files > 1 && data.files <= MAX_FILES; // T100g (#1121): said only when there are more files than one
    if (!hasOnly(data, many ? ['type', 'text', 'consent', 'files'] : ['type', 'text', 'consent']) || data.type !== APPROVED || !isText(data.text, MAX_TEXT)) return null;
    var c = data.consent;
    if (!hasOnly(c, ['at', 'lang', 'items']) || L.LANGS.indexOf(c.lang) < 0 || typeof c.at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(c.at)) return null;
    if (!Array.isArray(c.items) || !c.items.length || c.items.length > MAX_ITEMS || !c.items.every(isItem)) return null;
    if (isPublic !== false && !c.items.some(function (i) { return i.topic === 'public'; })) return null;
    return Object.assign({ text: data.text, consent: { at: c.at, lang: c.lang, items: c.items.map(function (i) { return { topic: i.topic, version: i.version, text: i.text }; }) } }, many ? { files: data.files } : null);
  }

  /** 'picked' = a file nobody approved (any more), 'reading' = it is being read, 'none' = no file; '' = another message. */
  function readState(data) { return hasOnly(data, ['type', 'state']) && data.type === STATE && ['picked', 'reading', 'none'].indexOf(data.state) >= 0 ? data.state : ''; }
  /** The idea the ticked text was approved with, or null = another message. */
  function readIdea(data) { return hasOnly(data, ['type', 'idea']) && data.type === IDEA && typeof data.idea === 'string' && data.idea.length <= MAX_TEXT ? data.idea : null; }
  function readSize(data) { return hasOnly(data, ['type', 'height']) && data.type === SIZE && Number.isInteger(data.height) && data.height > 0 && data.height <= MAX_HEIGHT ? data.height : 0; }

  /** Everything in what was dropped, folders to the bottom: Promise of { files: [{ file, path }], missed = how many files or folders would not open, more = there were files behind the cap }. Only the frame reads the content; its own origin cannot open a folder, so that is done here. */
  function walk(entries) {
    var out = [], seen = 0, missed = 0, more = false, miss = function (ok) { return function () { missed += 1; ok(); }; };
    var each = function (entry) {
      if (!entry) return Promise.resolve();
      if (seen >= MAX_ENTRIES) { more = true; return Promise.resolve(); }
      if (entry.isFile) { seen += 1; return new Promise(function (ok) { entry.file(function (file) { out.push({ file: file, path: entry.fullPath.replace(/^\//, '') }); ok(); }, miss(ok)); }); }
      var reader = entry.createReader();
      var next = function () { return new Promise(function (ok) { reader.readEntries(ok, miss(function () { ok([]); })); }).then(function (list) { return list.length ? list.reduce(function (p, e) { return p.then(function () { return each(e); }); }, Promise.resolve()).then(next) : null; }); };
      return next();
    };
    return entries.reduce(function (p, e) { return p.then(function () { return each(e); }); }, Promise.resolve()).then(function () { return { files: out, missed: missed, more: more }; });
  }

  /** The page for a file in a language of the wizard; it can load nothing, so each language has its own (T89g, #1077). */
  function pageOf(lang) { return L.LANGS.indexOf(lang) > 0 ? 'soubor-' + lang + '.html' : 'soubor.html'; }

  /**
   * Shows the page in `box`, all of it in the language of the wizard: nobody agrees to a sentence in another language than the rest. `o`: lang, isPublic (anything but `false` = public), idea (one sentence), title (for a screen reader), onApproved({ text, consent }); in the first step also first: true, onState('picked' | 'reading' | 'none') and onIdea(idea) = the tick holds for this idea (said before every approval, and after every change that leaves the tick).
   * @returns {function} removes the frame and stops listening; its `tell(idea)` hands over a changed idea
   */
  function mount(box, o) {
    var doc = box.ownerDocument, win = doc.defaultView;
    var frame = doc.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts'); // never `allow-same-origin`: the frame could then read the session
    frame.className = o.first ? 'file-frame first' : 'file-frame';
    frame.title = o.title;
    frame.src = pageOf(o.lang);
    // a frame without an origin has no address to name, hence `*`; nothing secret is in the message
    function dress() { frame.contentWindow.postMessage({ type: LOOK, dark: doc.documentElement.getAttribute('data-theme') === 'dark' }, '*'); }
    var idea = String(o.idea || ''), loaded = false;
    frame.addEventListener('load', function () { loaded = true; dress(); frame.contentWindow.postMessage(Object.assign({ type: START, lang: o.lang, isPublic: o.isPublic !== false, idea: idea }, o.first ? { first: true } : null), '*'); lend(false); });
    var tell = function (data) { if (frame.contentWindow) frame.contentWindow.postMessage(data, '*'); }, library = null; // the frame may be gone before the answer comes: another language, another step
    /** The reader of PDF files, asked for at once: the person may switch the internet off before they pick a file. */
    function lend(asked) {
      if (!win.fetch) return;
      library = library || Promise.all(PDF.map(function (url) { return win.fetch(url).then(function (r) { if (!r.ok) throw new Error('pdf'); return r.text(); }); }));
      library.then(function (parts) { tell({ type: LIB, parts: parts }); }, function () { library = null; if (asked) tell({ type: LIB, parts: null }); });
    }
    /** While something is dragged over the page, a place of ours lies over the frame. */
    var over = null;
    function uncover() { if (over) over.remove(); over = null; }
    function cover() {
      if (over || !frame.parentNode) return;
      over = doc.createElement('div');
      over.className = 'file-over';
      over.style.top = frame.offsetTop + 'px'; over.style.height = frame.offsetHeight + 'px'; over.style.left = frame.offsetLeft + 'px'; over.style.width = frame.offsetWidth + 'px';
      over.addEventListener('dragleave', uncover);
      over.addEventListener('drop', function (e) {
        e.preventDefault(); uncover();
        var entries = Array.prototype.map.call(e.dataTransfer.items, function (i) { return i.webkitGetAsEntry && i.webkitGetAsEntry(); }).filter(Boolean), files = Array.prototype.map.call(e.dataTransfer.files, function (f) { return { file: f, path: '' }; });
        if (loaded) (entries.length ? walk(entries) : Promise.resolve({ files: files, missed: 0, more: false })).then(function (all) { tell(Object.assign({ type: FILES }, all)); });
      });
      frame.parentNode.appendChild(over);
    }
    function dragged(e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0) cover(); }
    function onMessage(e) {
      if (e.source !== frame.contentWindow) return;
      if (hasOnly(e.data, ['type']) && e.data.type === LIB) lend(true);
      if (hasOnly(e.data, ['type']) && e.data.type === DRAG) cover();
      var approved = readApproved(e.data, o.isPublic), heard = o.first ? readIdea(e.data) : null;
      if (heard !== null) o.onIdea(heard);
      if (approved) o.onApproved(approved);
      if (!o.first) return;
      var state = readState(e.data), height = readSize(e.data);
      if (state) o.onState(state);
      if (height) frame.style.height = height + 'px';
    }
    // a file dropped next to the frame would otherwise replace the whole wizard
    function keepPage(e) { e.preventDefault(); }
    win.addEventListener('message', onMessage);
    win.addEventListener('teamwain-look', dress);
    win.addEventListener('dragenter', dragged);
    win.addEventListener('dragover', keepPage);
    win.addEventListener('drop', keepPage);
    box.appendChild(frame);
    var close = function () {
      win.removeEventListener('message', onMessage);
      win.removeEventListener('teamwain-look', dress);
      win.removeEventListener('dragenter', dragged);
      win.removeEventListener('dragover', keepPage);
      win.removeEventListener('drop', keepPage);
      uncover();
      frame.remove();
    };
    close.tell = function (text) { if (text === idea) return; idea = text; if (loaded) frame.contentWindow.postMessage({ type: IDEA, idea: idea }, '*'); };
    return close;
  }

  return { START: START, APPROVED: APPROVED, LOOK: LOOK, STATE: STATE, SIZE: SIZE, IDEA: IDEA, LIB: LIB, FILES: FILES, DRAG: DRAG, PDF: PDF, MAX_TEXT: MAX_TEXT, MAX_ENTRIES: MAX_ENTRIES, walk: walk, readApproved: readApproved, pageOf: pageOf, mount: mount };
});
