// deploy/start/prehled/js/app.js — the glue of the signed-in overview (T86b5, #978): the DOM, the address and the storage of this tab. What the page does is in flow.js, what it looks like in render.js.
(function () {
  'use strict';
  var F = window.TeamwainDeskFlow, P = window.TeamwainDeskPage, A = window.TeamwainDeskApi, K = window.TeamwainKeep;
  var LANGS = ['en', 'cs', 'de'];
  var root = document.getElementById('app'), live = document.getElementById('live'), nav = document.getElementById('nav');
  var flow = null, said = '', view = '', lang = 'en';

  function area(name) { try { return window[name]; } catch (e) { return null; } }
  function firstLang() {
    var saved = null;
    try { saved = window.localStorage.getItem('teamwain.lang'); } catch (e) { /* nothing is remembered */ }
    if (LANGS.indexOf(saved) >= 0) return saved;
    var wish = String(navigator.language || '').slice(0, 2).toLowerCase();
    return LANGS.indexOf(wish) >= 0 ? wish : 'en';
  }
  function focus(id) { var el = document.getElementById(id); if (el) el.focus(); return !!el; }

  function paint(s) {
    var had = document.activeElement && root.contains(document.activeElement), place = K.snapshot(root, document), asked = !!document.getElementById('ask');
    document.documentElement.lang = s.lang;
    document.title = s.view === 'desk' && s.data ? s.data.project + ' · Teamwain' : 'Teamwain'; // a stranger does not learn even the name
    root.innerHTML = P.render(s);
    nav.innerHTML = P.nav(s);
    nav.hidden = !nav.innerHTML;
    nav.setAttribute('aria-label', P.tr(s.lang, 'menu'));
    document.getElementById('look').textContent = P.tr(s.lang, 'look.dark');
    K.restore(root, place);
    if (!asked && document.getElementById('ask')) focus('ask');
    else if (had && !root.contains(document.activeElement)) { if (!focus('card')) focus('top'); } // the button is gone: the person stays in the page
    else if (view !== s.view && s.view !== 'loading' && view) focus('top');
    if (s.view !== 'loading') view = s.view;
    var text = s.msg ? P.sayText(s) : Array.prototype.map.call(root.querySelectorAll('.gate p'), function (p) { return p.textContent; }).join(' ');
    if (text !== said) { said = text; live.textContent = text; }
    Array.prototype.forEach.call(document.querySelectorAll('[data-lang-btn]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-lang-btn') === s.lang)); });
  }

  function act(name, n) { said = ''; flow.act(name, n); }
  root.addEventListener('click', function (e) { var b = e.target.closest('[data-act]'); if (b && flow) act(b.getAttribute('data-act'), Number(b.getAttribute('data-n'))); });
  root.addEventListener('input', function (e) { var f = e.target.getAttribute('data-type'); if (f && flow) flow.type(f, e.target.value); });
  root.addEventListener('keydown', function (e) {
    var go = e.key === 'Enter' && !e.isComposing && e.target.getAttribute('data-enter');
    if (go) act(go); else if (e.key === 'Escape' && flow && flow.state.mode === 'confirm') act('cancel');
  });
  nav.addEventListener('click', function (e) { var b = e.target.closest('[data-go]'); if (b) focus(b.getAttribute('data-go')); });
  document.querySelector('.langs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-lang-btn]');
    if (!b) return;
    lang = b.getAttribute('data-lang-btn');
    try { window.localStorage.setItem('teamwain.lang', lang); } catch (x) { /* nothing is remembered */ }
    if (flow) flow.setLang(lang);
  });

  lang = firstLang();
  if (window.top !== window.self) { root.textContent = P.tr(lang, 'framed'); return; } // a second lock behind the headers (deploy/start/headers.mjs): somebody else's page could steal a click
  var hash = F.readHash(window.location.hash);
  if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search); // the one-time code does not stay in the address
  root.textContent = P.tr(lang, 'loading');
  fetch('../config.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (c) {
    var tab = area('sessionStorage');
    flow = F.createFlow({ api: A.createApi({ base: c.backendUrl, area: tab, wizard: window.WizardApi }), kept: A.tabValue(tab, A.KEEP_KEY), visits: area('localStorage'), lang: lang, paint: paint });
    return flow.start(hash);
  }).catch(function () { root.textContent = live.textContent = P.tr(lang, 'down.text'); });
}());
