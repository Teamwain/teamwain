// wizard/js/soubor-ram.js — the wizard's side of the page for a file (T73e, #842): puts soubor.html into a frame that sees neither the session nor the storage of the wizard,
// and takes from it ONLY the approved text and the record of the consent. The frame reads a file of a stranger, so nothing it says is trusted: the sender and the whole shape are checked.
// Opened by the screen "Add a file" (predat.js, createScreens). The same file runs in the browser (window.WizardFileFrame) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./langs.js'));
  else root.WizardFileFrame = factory(root.WizardLangs);
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';

  var START = 'teamwain-file-start'; // the same two names as in soubor.js (a test compares them)
  var APPROVED = 'teamwain-file-approved';
  var MAX_TEXT = 20000;
  var MAX_ITEMS = 10;
  var MAX_SENTENCE = 500;

  function hasOnly(o, keys) {
    return !!o && typeof o === 'object' && Object.keys(o).sort().join() === keys.slice().sort().join();
  }
  function isText(v, max) { return typeof v === 'string' && v.trim() !== '' && v.length <= max; }
  function isItem(i) {
    return hasOnly(i, ['topic', 'version', 'text']) && typeof i.topic === 'string' && /^[a-z]{1,30}$/.test(i.topic) && Number.isInteger(i.version) && i.version > 0 && isText(i.text, MAX_SENTENCE);
  }

  /** The approved text and the consent as a new object, or null: another shape, too long, no consent, or a public project without its own sentence. */
  function readApproved(data, isPublic) {
    if (!hasOnly(data, ['type', 'text', 'consent']) || data.type !== APPROVED || !isText(data.text, MAX_TEXT)) return null;
    var c = data.consent;
    if (!hasOnly(c, ['at', 'lang', 'items']) || L.LANGS.indexOf(c.lang) < 0 || typeof c.at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(c.at)) return null;
    if (!Array.isArray(c.items) || !c.items.length || c.items.length > MAX_ITEMS || !c.items.every(isItem)) return null;
    if (isPublic !== false && !c.items.some(function (i) { return i.topic === 'public'; })) return null;
    return { text: data.text, consent: { at: c.at, lang: c.lang, items: c.items.map(function (i) { return { topic: i.topic, version: i.version, text: i.text }; }) } };
  }

  /** The page for a file in a language of the wizard; it can load nothing, so each language has its own (T89g, #1077). */
  function pageOf(lang) { return L.LANGS.indexOf(lang) > 0 ? 'soubor-' + lang + '.html' : 'soubor.html'; }

  /**
   * Shows the page in `box`, all of it in the language of the wizard: nobody agrees to a sentence in another language than the rest. `o`: lang, isPublic (anything but `false` = public), idea (one sentence), title (for a screen reader), onApproved({ text, consent }).
   * @returns {function} removes the frame and stops listening
   */
  function mount(box, o) {
    var doc = box.ownerDocument, win = doc.defaultView;
    var frame = doc.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts'); // never `allow-same-origin`: the frame could then read the session
    frame.className = 'file-frame';
    frame.title = o.title;
    frame.src = pageOf(o.lang);
    // a frame without an origin has no address to name, hence `*`; nothing secret is in the message
    frame.addEventListener('load', function () { frame.contentWindow.postMessage({ type: START, lang: o.lang, isPublic: o.isPublic !== false, idea: String(o.idea || '') }, '*'); });
    function onMessage(e) {
      if (e.source !== frame.contentWindow) return;
      var approved = readApproved(e.data, o.isPublic);
      if (approved) o.onApproved(approved);
    }
    // a file dropped next to the frame would otherwise replace the whole wizard
    function keepPage(e) { e.preventDefault(); }
    win.addEventListener('message', onMessage);
    win.addEventListener('dragover', keepPage);
    win.addEventListener('drop', keepPage);
    box.appendChild(frame);
    return function () {
      win.removeEventListener('message', onMessage);
      win.removeEventListener('dragover', keepPage);
      win.removeEventListener('drop', keepPage);
      frame.remove();
    };
  }

  return { START: START, APPROVED: APPROVED, MAX_TEXT: MAX_TEXT, readApproved: readApproved, pageOf: pageOf, mount: mount };
});
