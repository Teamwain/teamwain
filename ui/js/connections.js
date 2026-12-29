// ui/js/connections.js — "This is how it belongs together. Does it fit?" (T100g, #1121): how the AI understood the files, its questions with a field, "It fits, build it" and "It is different".
// The page writes nothing: like every other answer, this one is a comment the person sends on GitHub. A tap puts its text on the clipboard, shows it here and opens the idea. What the text has to look like: core/connections/format.mjs (readReply).
// T102 (#1197): with `plan` in the data the same card is the whole plan of the app: what it will do, the areas a layman forgets, the steps; one "Yes, build it" for all of it.
// `card`, `row` and `answerText` are pure, every value is escaped (it came from files of the person). A classic script (window.TeamwainConnections) and a CommonJS module (tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TeamwainConnections = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function isText(v) { return typeof v === 'string' && v !== ''; }
  function texts(v) { return Array.isArray(v) && v.every(isText); }
  var AREAS = ['who', 'data', 'undo', 'check', 'flows'], OLDER = AREAS.length - 1; // a plan written before T164 has no `flows`
  function validPlan(p) { return !!p && texts(p.does) && p.does.length > 0 && texts(p.areas) && (p.areas.length === AREAS.length || p.areas.length === OLDER) && texts(p.steps) && texts(p.not) && (p.advice === undefined || isText(p.advice)); }
  function valid(c) {
    return !!c && Array.isArray(c.links) && Array.isArray(c.questions) && (c.plan ? validPlan(c.plan) : c.links.length + c.questions.length > 0) && isText(c.yes)
      && c.links.every(function (l) { return l && isText(l.from) && isText(l.to) && isText(l.why); }) && c.questions.every(function (q) { return q && isText(q.text); });
  }
  function line(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }

  /** The comment: `yes` = the words the project waits for, or '' and then `note` says what is different. A question without an answer is left out: it stays open. `print` = which question the answer belongs to. */
  function answerText(yes, answers, note, print) {
    var numbered = answers.map(function (a, n) { return line(a) && (n + 1) + ': ' + line(a); }).filter(Boolean);
    return [yes || line(note)].concat(numbered, print ? ['[' + print + ']'] : []).join('\n');
  }

  function planBody(p, T, h, id) {
    var list = function (items) { return '<ul>' + items.map(function (x) { return '<li>' + h.esc(x) + '</li>'; }).join('') + '</ul>'; };
    var fold = function (key, items) { return items.length ? '<details data-keep="' + id + '-' + key + '"><summary>' + T('plan.' + key) + '</summary>' + list(items) + '</details>' : ''; };
    return '<div class="plan">' + list(p.does) + '<dl>' + p.areas.map(function (x, n) { return '<div><dt>' + T('plan.' + AREAS[n]) + '</dt><dd>' + h.esc(x) + '</dd></div>'; }).join('') + '</dl>' + fold('steps', p.steps) + fold('not', p.not) + (p.advice ? '<p><strong>' + T('plan.advice') + ':</strong> ' + h.esc(p.advice) + '</p>' : '') + '</div>';
  }

  function body(item, lang, h, big) {
    var T = function (k, v) { return h.esc(h.tr(lang, k, v)); };
    var of = function (k) { return (item.connections.plan ? 'plan.' : 'files.') + k; };
    var c = item.connections, id = 'files-' + h.esc(item.number);
    var links = c.links.map(function (l) {
      return '<li><span class="pair"><b class="chip">' + h.esc(l.from) + '</b><span class="arrow" role="img" aria-label="' + T('files.to') + '"></span><b class="chip">' + h.esc(l.to) + '</b></span><span class="muted">' + h.esc(l.why) + '</span></li>';
    }).join('');
    var asks = c.questions.map(function (q, n) {
      return '<label class="field"><span>' + h.esc(q.text) + '</span><input type="text" id="' + id + '-' + (n + 1) + '" data-files-answer maxlength="300" autocomplete="off"' + (q.example ? ' placeholder="' + T(of('example'), { text: q.example }) + '"' : '') + '></label>';
    }).join('');
    var go = function (kind, cls, label) { return h.link(item.url, h.tr(lang, label), cls).replace('<a ', '<a data-files-go="' + kind + '" '); };
    return '<div class="files-box" data-files="' + h.esc(c.yes) + '" data-files-print="' + h.esc(c.print || '') + '" data-files-copied="' + T('files.copied') + '" data-files-failed="' + T('files.failed') + '" data-files-empty="' + T('files.empty') + '">' +
      (c.plan ? planBody(c.plan, T, h, id) : '<p class="muted">' + T('files.lead', { n: h.num(c.files) }) + '</p>') + (links ? '<ul class="links">' + links + '</ul>' : '') +
      (asks ? '<div class="unclear wait"><h4>' + T(c.plan ? 'plan.unclear' : c.questions.length > 1 ? 'files.unclear.many' : 'files.unclear') + '</h4>' + asks + '</div>' : '') +
      '<div class="app ways">' + go('yes', big ? 'btn main' : 'btn', of('yes')) +
      '<details class="want" data-keep="' + id + '-no"><summary class="btn">' + T(of('no')) + '</summary><label class="field"><span>' + T('files.how') + '</span><textarea id="' + id + '-note" data-files-note rows="2" maxlength="500" autocomplete="off"></textarea></label>' + go('no', 'btn', 'files.send') + '</details></div>' +
      '<p class="muted">' + T('files.github') + '</p><p class="msg" role="status" data-files-msg></p><textarea class="big-field" data-files-text readonly hidden rows="3" aria-label="' + T('files.text') + '"></textarea></div>';
  }
  function title(item) { return item.connections.plan ? 'plan.title' : 'files.title'; }
  function card(item, lang, h, big) { return '<div class="card main-card" id="ask-' + h.esc(item.number) + '"><h3>' + h.esc(h.tr(lang, title(item))) + '</h3>' + body(item, lang, h, big) + '</div>'; }
  /** When something more urgent is on the big card. */
  function row(item, lang, h) {
    return '<li class="row" id="ask-' + h.esc(item.number) + '"><details class="row-more" data-keep="files-' + h.esc(item.number) + '"><summary><strong>' + h.esc(h.tr(lang, title(item))) + '</strong></summary>' + body(item, lang, h, false) + '</details></li>';
  }

  /** The only code that touches the page. The link itself opens the idea; without a sentence what is different it does not. */
  function bind(screens, nav) {
    screens.addEventListener('click', function (ev) {
      var link = ev.target && ev.target.closest ? ev.target.closest('[data-files-go]') : null;
      if (!link) return;
      var box = link.closest('[data-files]'), msg = box.querySelector('[data-files-msg]'), shown = box.querySelector('[data-files-text]');
      var note = box.querySelector('[data-files-note]'), yes = link.getAttribute('data-files-go') === 'yes';
      if (!yes && !line(note.value)) { ev.preventDefault(); msg.textContent = box.getAttribute('data-files-empty'); note.focus(); return; }
      var answers = Array.prototype.map.call(box.querySelectorAll('[data-files-answer]'), function (f) { return f.value; });
      var text = answerText(yes ? box.getAttribute('data-files') : '', answers, note.value, box.getAttribute('data-files-print'));
      shown.value = text; shown.hidden = false;
      var say = function (how) { return function () { msg.textContent = box.getAttribute('data-files-' + how); }; };
      if (nav.clipboard && nav.clipboard.writeText) nav.clipboard.writeText(text).then(say('copied'), say('failed')); else say('failed')();
    });
  }

  return { valid: valid, answerText: answerText, card: card, row: row, bind: bind };
});
