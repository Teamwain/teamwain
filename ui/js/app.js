// ui/js/app.js — glue of the dashboard (T10e, #259): reads status.json next to the page, draws it with TeamwainRender, switches the screen and the language.
// The only network call is one read of status.json from the SAME origin; there is no token, no cookie, no third-party address. Opened from a disk (file://) the fetch fails: the guide is shown anyway.
(function () {
  'use strict';
  var R = window.TeamwainRender;
  var S = window.TeamwainStrings;
  var C = window.TeamwainComposer;
  var SCREENS = ['desk', 'ideas', 'done', 'guide', 'checklist', 'now', 'settings', 'secret', 'help'];
  var MENU = ['desk', 'ideas', 'done', 'settings', 'help'];
  var PARENT = { guide: 'help', checklist: 'settings', now: 'settings', secret: 'settings' }; // T86a: the former tabs live under Settings or Help; their old #addresses keep working
  var D = window.TeamwainRenderDesk;
  var K = window.TeamwainKeep;
  var state = { status: null, problem: null, lang: 'en', screen: 'guide', chosen: false }; // `chosen` = the person (or the address) picked a screen: the first load must not override it
  var POLL_MS = 60000;
  var DEMO = /[?&]demo=1(&|$)/.test(String(window.location.search || '')); // T20c (#483): `?demo=1` draws the page from the sample document `demo-status.json` (no GitHub, no real data)

  function store(key, value) { try { if (value === undefined) return window.localStorage.getItem(key); window.localStorage.setItem(key, value); } catch (e) { /* private mode: nothing is remembered */ } return null; }
  function firstLang() {
    var saved = store('teamwain.lang');
    if (S.LANGS.indexOf(saved) >= 0) return saved;
    var nav = String(navigator.language || '');
    return /^cs\b/i.test(nav) ? 'cs' : /^de\b/i.test(nav) ? 'de' : 'en';
  }
  function screenFromHash() { var h = String(window.location.hash || '').slice(1); return SCREENS.indexOf(h) >= 0 ? h : ''; }

  function paint() {
    var lang = state.lang;
    document.documentElement.lang = lang;
    document.title = R.tr(lang, 'app.title');
    var screens = document.getElementById('screens');
    var typed = C.snapshot(screens.querySelector('[data-composer-box]')); // typed values survive a repaint in a variable only
    var drafts = Array.prototype.slice.call(screens.querySelectorAll('textarea[id]:not([readonly])')).map(function (t) { return [t.id, t.value]; });
    var view = K.snapshot(screens, document); // the cursor, the selection and the opened parts survive the repaint
    screens.innerHTML = R.render(state.status, lang, { problem: state.problem });
    C.restore(screens.querySelector('[data-composer-box]'), typed);
    drafts.forEach(function (d) { var t = document.getElementById(d[0]); if (t) { t.value = d[1]; ideaLink(t); } });
    var current = PARENT[state.screen] || state.screen;
    MENU.forEach(function (id) {
      var tab = document.getElementById('tab-' + id);
      tab.textContent = R.tr(lang, 'tab.' + id);
      if (id === current) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
    });
    document.getElementById('menu').textContent = R.tr(lang, 'menu');
    SCREENS.forEach(function (id) {
      var el = document.getElementById('screen-' + id);
      if (el) el.hidden = id !== state.screen;
    });
    K.restore(screens, view); // after the screens are shown: a hidden field cannot take the cursor
    document.getElementById('title').textContent = R.tr(lang, 'app.title');
    document.getElementById('lang').textContent = R.tr(lang, 'lang.switch');
  }

  /** T86a: the link under the big field carries what the person typed to the form on GitHub. */
  function ideaLink(field) {
    if (!field || !field.hasAttribute('data-idea')) return;
    var a = document.querySelector('[data-idea-go="' + field.id + '"]');
    if (a) a.setAttribute('href', D.ideaHref(a.getAttribute('data-base'), field.value));
  }
  function openMenu(open) {
    document.getElementById('menu').setAttribute('aria-expanded', String(open));
    document.getElementById('nav').classList.toggle('open', open);
  }

  /** T28e (#471): the buttons "Copy ..." of the Desk (a note, the project summary, the pause line): copy the text of the field named in data-copy, say what happened. Nothing is stored or sent. */
  function copyText(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-copy]') : null;
    if (!b) return;
    var field = document.getElementById(b.getAttribute('data-copy'));
    var msg = b.parentNode.querySelector('[data-copy-msg="' + b.getAttribute('data-copy') + '"]');
    var say = function (t) { if (msg) msg.textContent = t; };
    if (!field || !String(field.value).trim()) { say(b.getAttribute('data-empty') || b.getAttribute('data-fail')); return; }
    var text = field.value;
    var nav = window.navigator;
    if (nav.clipboard && nav.clipboard.writeText) nav.clipboard.writeText(text).then(function () { say(b.getAttribute('data-done')); }, function () { field.select(); say(b.getAttribute('data-fail')); });
    else { field.select(); say(b.getAttribute('data-fail')); }
  }

  function load() {
    if (window.location.protocol === 'file:') { paint(); return; } // a browser blocks fetch from a disk
    window.fetch(DEMO ? 'demo-status.json' : 'status.json', { cache: 'no-store', credentials: 'omit' })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, json: j }; }); })
      .then(function (r) {
        var sig = JSON.stringify(r.ok && r.json && r.json.v === 1 ? r.json : [r.ok, r.json && r.json.error]);
        if (sig === state.sig) return; // nothing changed: no repaint, so a person typing in the secret composer keeps the focus
        state.sig = sig;
        if (r.ok && r.json && r.json.v === 1) { state.status = r.json; state.problem = null; if (!state.chosen && r.json.pulpit) state.screen = 'desk'; } // T28e: a project with the Desk opens on it
        else { state.problem = r.json && r.json.error === 'gh' ? 'gh' : null; } // T86a: the last status stays on the screen (and with it what the person typed)
        paint();
      })
      .catch(function () { paint(); });
  }

  function init() {
    state.lang = firstLang();
    state.chosen = screenFromHash() !== '';
    state.screen = state.chosen ? screenFromHash() : 'guide';
    MENU.forEach(function (id) {
      document.getElementById('tab-' + id).addEventListener('click', function () { state.chosen = true; state.screen = id; window.location.hash = id; openMenu(false); paint(); });
    });
    document.getElementById('menu').addEventListener('click', function () { openMenu(document.getElementById('menu').getAttribute('aria-expanded') !== 'true'); });
    document.getElementById('screens').addEventListener('input', function (e) { ideaLink(e.target); });
    document.getElementById('lang').addEventListener('click', function () { state.lang = S.LANGS[(S.LANGS.indexOf(state.lang) + 1) % S.LANGS.length]; store('teamwain.lang', state.lang); paint(); });
    window.addEventListener('hashchange', function () { var id = screenFromHash(); if (!id) return; state.chosen = true; state.screen = id; paint(); window.scrollTo(0, 0); }); // a new screen starts at its heading
    document.getElementById('screens').addEventListener('click', copyText);
    C.bind(document.getElementById('screens'), function () { return state.lang; }, document, window.navigator);
    paint();
    load();
    if (window.location.protocol !== 'file:') window.setInterval(load, POLL_MS);
  }
  if (!R || !S || !C || !D || !K) { document.body.textContent = 'teamwain dashboard: a script did not load'; return; }
  init();
})();
