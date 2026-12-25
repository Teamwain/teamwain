// deploy/start/prehled/js/render.js — draws the state of flow.js as an HTML string (T86b5, #978). Pure: no DOM, no network, no storage. Every text of the server or of a person goes through `esc`, a link only
// through `link` (plain https). The seven parts of the way and their words come from the public overview (ui/js/render-desk.js, strings-desk.js), published next to this file.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./strings.js'), require('./flow.js'), require('./api.js'), require('../../../../ui/js/strings-desk.js'), require('../../../../ui/js/render-desk.js'));
  else root.TeamwainDeskPage = factory(root.TeamwainDeskStrings, root.TeamwainDeskFlow, root.TeamwainDeskApi, root.TeamwainStringsDesk, root.TeamwainRenderDesk);
})(typeof self !== 'undefined' ? self : this, function (S, F, A, D, R) {
  'use strict';
  var GITHUB = 'https://github.com/';
  var NAV = [['need', 'tab.desk', '<path d="M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z"/>'], ['idea', 'tab.ideas', '<path d="M12 5v14M5 12h14"/>'], ['happened', 'tab.done', '<circle cx="12" cy="12" r="8.5"/><path d="m8.3 12.3 2.6 2.6 4.9-5.4"/>']];

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /** A plain https address without credentials, or ''. */
  function safeUrl(u) { return typeof u === 'string' && u.length <= 300 && /^https:\/\/[^\s"'<>\\@]+$/.test(u) ? u : ''; }
  function tr(lang, key, vars) {
    var text = [S[lang], D[lang], S.en, D.en].reduce(function (found, d) { return found != null ? found : d && d[key]; }, null);
    return String(text == null ? key : text).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] != null ? String(vars[k]) : m; });
  }
  function link(url, label, cls) { var u = safeUrl(url); return u ? '<a class="' + cls + '" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>' : ''; }
  /** The right place on GitHub when this page cannot help: the changes of the project, or of the person. */
  function githubUrl(s, part) { return GITHUB + (s.login && s.project ? encodeURIComponent(s.login) + '/' + encodeURIComponent(nameOnly(s.project)) + '/' : '') + (part || 'pulls'); }
  function nameOnly(p) { return String(p).split('/').pop(); }

  function button(s, act, key, o) {
    var opt = o || {};
    return '<button type="button" id="' + (opt.id || 'b-' + act) + '" class="button' + (opt.primary && !s.busy ? ' primary' : '') + '" data-act="' + act + '"' + (opt.n ? ' data-n="' + Number(opt.n) + '"' : '') + (opt.open != null ? ' aria-expanded="' + opt.open + '"' : '') + (s.busy ? ' aria-disabled="true"' : '') + '>' + esc(tr(s.lang, key)) + '</button>';
  }
  /** The visible sentence (the card of a change has its own link to GitHub) about the last step; app.js reads the same one out. */
  function sayText(s) { return s.msg ? (placeOf(s) === 'page' && s.msg.title ? s.msg.title + ': ' : '') + tr(s.lang, s.msg.key) : s.why ? tr(s.lang, 'why.' + s.why) : ''; }
  /** A sentence about one change is said at that change; when another one is on the screen, at the top of the page with its title. */
  function placeOf(s) { return s.msg.at === 'change' && s.msg.n !== s.shown ? 'page' : s.msg.at; }
  function say(s, at) {
    if (!s.msg || placeOf(s) !== at) return '';
    var url = s.msg.url || (at === 'idea' && s.msg.key === 'why.unsure' ? githubUrl(s, 'issues') : ''); // did the idea get through? the list of the project tells
    return '<p class="say ' + esc(s.msg.kind) + '">' + esc(sayText(s)) + '</p>' + (url && at !== 'change' ? '<p>' + link(url, tr(s.lang, 'see'), 'plain') + '</p>' : '');
  }

  /** Everything before the project is open: one sentence and one thing to do. */
  function gate(s) {
    var T = function (k) { return esc(tr(s.lang, k)); };
    var why = s.why ? '<p class="say">' + T('why.' + s.why) + '</p>' : '';
    if (s.view === 'signin') return '<div class="gate">' + (why || '<p class="lead">' + T('signin.text') + '</p>') + '<a class="button primary" id="b-signin" href="' + esc(s.loginUrl) + '">' + T('signin.go') + '</a></div>';
    if (s.view === 'pick') {
      return '<div class="gate"><h2 id="top" tabindex="-1">' + T('pick.heading') + '</h2>' + why + '<label class="field"><span>' + T('pick.label') + '</span><input id="repo" data-type="repo" data-enter="open" type="text" maxlength="201" autocomplete="off" autocapitalize="none" spellcheck="false" value="' + esc(s.repo) + '"></label>' +
        '<div class="app">' + button(s, 'open', 'pick.go', { primary: true }) + button(s, 'logout', 'signout') + '</div></div>';
    }
    if (s.view === 'off' || s.view === 'down') {
      return '<div class="gate"><p class="lead">' + T(s.view + '.text') + '</p>' + why + '<div class="app">' + link(githubUrl(s), tr(s.lang, 'github'), 'button') + (s.view === 'down' ? button(s, 'retry', 'retry') : '') + '</div></div>';
    }
    return '<div class="gate"><p class="muted">' + T('loading') + '</p></div>';
  }

  /** Three checks: only what the server really knows; the third one it does not send, so it is never a tick. */
  function checks(d, lang) {
    var row = function (key, state) { var st = ['ok', 'fail', 'pending'].indexOf(state) >= 0 ? state : 'unknown'; return '<li class="check check-' + st + '">' + esc(tr(lang, key)) + ': <strong>' + esc(tr(lang, 'check.' + st)) + '</strong></li>'; };
    return '<ul class="checks">' + row('check.review', d.review) + row('check.tests', d.tests) + row('check.secrets') + '</ul>';
  }
  function noteBox(s, n) {
    var T = function (k) { return esc(tr(s.lang, k)); };
    return '<div class="ask-yes"><label class="field"><span>' + T('note.label') + '</span><textarea id="note-text" data-type="note" rows="4" maxlength="' + A.TEXT_MAX + '"' + (s.busy ? ' readonly' : '') + '>\n' + esc(s.notes[n]) + '</textarea></label>' + openly(s) +
      '<div class="app">' + button(s, 'note-send', 'note.go', { primary: true }) + '</div></div>';
  }
  /** On a public project everybody can read what the person writes. */
  function openly(s) { return s.data.private === true ? '' : '<p class="muted">' + esc(tr(s.lang, 'public')) + '</p>'; }

  /** The big card. The orange button is there only when the person may really say yes to the version on the screen. */
  function card(s, c) {
    var T = function (k) { return esc(tr(s.lang, k)); };
    var d = s.details[c.number];
    var head = '<h3 id="card" tabindex="-1">' + esc(c.title) + '</h3>';
    var url = link(c.url, tr(s.lang, 'approve.files'), 'plain');
    var see = link(c.url, tr(s.lang, 'see'), 'plain'); // right after a sentence that sends the person to GitHub
    if (!d) return head + '<p class="muted">' + T('loading') + '</p>' + say(s, 'change') + url;
    if (d.problem) return head + '<p class="say bad">' + T('why.' + d.problem) + '</p>' + say(s, 'change') + '<div class="app">' + button(s, 'reload', 'reload') + url + '</div>';
    var body = (d.forYou ? '<p class="said">' + esc(d.forYou) + '</p>' : '<p class="muted">' + T('change.none') + '</p>') + checks(d, s.lang);
    var sent = s.sent[c.number];
    if (sent && sent.sha === d.sha) return head + body + (say(s, 'change') || '<p class="say ok">' + T('done.' + (sent.what === 'approve' ? 'approve' : 'giveBack')) + '</p>') + '<p>' + see + '</p><div class="app">' + button(s, 'again', 'again') + '</div>';
    var why = F.whyNot(s.data, d);
    var ask = s.mode === 'confirm' && !why ? '<div class="ask-yes" role="group" aria-labelledby="ask"><p id="ask" tabindex="-1">' + T('confirm.text') + (F.unknown(d) ? ' ' + T('confirm.unknown') : '') + '</p><p>' + see + '</p><div class="app">' + button(s, 'approve-yes', 'confirm.yes', { primary: true }) + button(s, 'cancel', 'confirm.no') + '</div></div>' : '';
    var ways = ask || '<div class="app ways">' + (why ? '' : button(s, 'approve', 'yes', { primary: s.mode !== 'note' })) + (d.sha && d.open ? button(s, 'note', 'approve.no', { open: s.mode === 'note' }) : '') + '</div>' + (s.mode === 'note' && d.sha && d.open ? noteBox(s, c.number) : '');
    return head + body + (why ? '<p class="muted">' + T('why.' + why) + '</p>' : '') + say(s, 'change') + ways + '<p class="muted">' + T('safe') + '</p>' + (ask ? '' : url);
  }

  function need(s) {
    var T = function (k) { return esc(tr(s.lang, k)); };
    var list = F.waiting(s.data);
    var c = list.filter(function (x) { return x.number === s.shown; })[0];
    var rest = list.filter(function (x) { return x !== c; }).map(function (x) {
      return '<li class="row"><span class="row-text"><strong>' + esc(x.title) + '</strong></span>' + button(s, 'show', 'show', { n: x.number, id: 'show-' + Number(x.number) }) + '</li>';
    }).join('');
    var title = T(c ? 'need.yes' : 'need.heading');
    return '<section id="need" class="need' + (c ? '' : ' calm') + '" aria-label="' + title + '"><h3 class="need-h" id="need-h" tabindex="-1">' + title + '</h3>' + (c ? '<div class="card main-card">' + card(s, c) + '</div>' : '<p class="muted">' + T('need.empty') + '</p>') + (rest ? '<ul class="rows">' + rest + '</ul>' : '') + '</section>';
  }

  function working(s) {
    var offered = F.waiting(s.data).map(function (c) { return c.task; });
    var tasks = (s.data.tasks || []).map(function (t) { return { title: t.title, url: t.url, state: t.state === 'review' && offered.indexOf(t.number) < 0 ? 'checking' : t.state, number: t.number }; });
    var known = tasks.map(function (t) { return t.number; });
    var others = (s.data.changes || []).filter(function (c) { return c.state !== 'review' && known.indexOf(c.task) < 0; }).map(function (c) { return { title: c.title, url: c.url, state: c.state || 'draft' }; });
    var rows = tasks.concat(others).map(function (t) { return '<li>' + (link(t.url, t.title, 'name') || '<span>' + esc(t.title) + '</span>') + R.steps(t.state, s.lang, { esc: esc, tr: tr }) + '</li>'; }).join('');
    return '<section><h3>' + esc(tr(s.lang, 'work.heading')) + '</h3>' + (rows ? '<ul class="work">' + rows + '</ul>' : '<p class="muted">' + esc(tr(s.lang, 'work.none')) + '</p>') + '</section>';
  }
  function idea(s) {
    var T = function (k) { return esc(tr(s.lang, k)); };
    return '<section class="idea" id="idea"><h3 id="idea-h" tabindex="-1"><label for="idea-text">' + T('idea.heading') + '</label></h3><textarea class="big-field" id="idea-text" data-type="idea" rows="3" maxlength="' + A.TEXT_MAX + '" placeholder="' + T('idea.like') + '"' + (s.busy ? ' readonly' : '') + '>\n' + esc(s.idea) + '</textarea>' + openly(s) +
      say(s, 'idea') + '<div class="app">' + button(s, 'idea-send', 'idea.go') + '</div></section>';
  }
  function day(at, lang) { var d = new Date(at); return at && !isNaN(d) ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d) : ''; }
  function happened(s) {
    var rows = (s.data.last || []).map(function (c) { return '<li>' + (link(c.url, c.title, 'name') || '<span>' + esc(c.title) + '</span>') + '<span class="muted">' + esc(tr(s.lang, c.merged ? 'last.merged' : 'last.closed')) + ' · ' + esc(day(c.at, s.lang)) + '</span></li>'; }).join('');
    return '<section id="happened"><h3 id="happened-h" tabindex="-1">' + esc(tr(s.lang, 'happened.heading')) + '</h3>' + (rows ? '<ul class="work">' + rows + '</ul>' : '<p class="muted">' + esc(tr(s.lang, 'last.none')) + '</p>') + '</section>';
  }

  function render(s) {
    if (s.view !== 'desk' || !s.data) return gate(s);
    return '<div id="screen-desk"><div class="project' + (F.waiting(s.data).length ? ' waiting-you' : '') + '"><h2 id="top" tabindex="-1">' + esc(s.data.project) + '</h2><p class="lead">' + esc(tr(s.lang, F.waiting(s.data).length ? 'state.waiting' : 'state.calm')) + '</p>' + button(s, 'reload', 'reload', { id: 'b-refresh' }) + button(s, 'logout', 'signout') + '</div>' + say(s, 'page') +
      (s.data.more ? '<p class="muted">' + esc(tr(s.lang, 'more')) + '</p>' : '') + need(s) + '<div class="two"><div>' + working(s) + idea(s) + '</div>' + happened(s) + '</div></div>';
  }
  /** The menu goes to the parts of this one page; before the project is open there is none. */
  function nav(s) {
    if (s.view !== 'desk' || !s.data) return '';
    return NAV.map(function (i) { return '<button type="button" data-go="' + i[0] + '-h"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + i[2] + '</svg><span>' + esc(tr(s.lang, i[1])) + '</span></button>'; }).join('');
  }
  return { render: render, nav: nav, sayText: sayText, tr: tr, esc: esc, safeUrl: safeUrl, githubUrl: githubUrl };
});
