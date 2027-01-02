// wizard/js/side.js — the three tabs of the wizard (0.14.0): "Create" = the steps, "My apps" (apps.js) and "Settings" (settings.js). The last two lie beside the steps in a place of their own (#side of index.html), like "Connections":
// the step under them is only hidden, so a half written idea and a picked file are there on the way back. Glue only; what is shown comes from the two files. Browser only (window.WizardSide).
(function (root) {
  'use strict';
  var A = root.WizardApps, S = root.WizardSettings, DF = root.WizardDefaults, M = root.WizardModel, OW = root.WizardOwner, TABS = ['create', 'apps', 'settings'];

  /** `o`: state, win, doc, api(), cfg(), dict() = the words, links() = the page "Connections", paint(), save(), openApp(ref), newApp(), placed() = the project of the step under it belongs elsewhere now, click / field = the listeners of the page. */
  function create(o) {
    var R = root.WizardRender, demo = function () { var api = o.api(); return !!(api && api.demo); };
    o.tr = function () { return R.makeTr(o.dict()); };
    o.help = { esc: R.esc, link: R.link, access: function (id) { return R.access({ mine: { installationId: id } }, o.tr(), o.cfg(), R); } };
    var state = o.state, doc = o.doc, box = doc.getElementById('side'), nav = doc.getElementById('tabs'), who = doc.getElementById('who'), work = doc.querySelector('.work'), shown = '', apps = A.create({ state: state, api: o.api, paint: o.paint });
    state.tab = 'create'; state.defaults = DF.read(o.win);

    /** The tabs are there once somebody is signed in, or is on the way through an app already. */
    function visible() { return !state.gate && !state.copilotReturn && !!(state.login || state.visit || state.screen === 'building'); }
    function html() { var tr = o.tr(); return state.tab === 'apps' ? A.render(state, tr, o.cfg(), o.help) : state.tab === 'settings' ? S.render(state, tr, o.cfg(), o.help) : ''; }
    function focus() { var h = Array.prototype.filter.call(box.querySelectorAll('h2'), function (x) { return x.offsetParent; })[0]; if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } }

    function paint() {
      var tr = o.tr(), on = visible(), covered = o.links().on(); if (!on && state.tab !== 'create') state.tab = 'create';
      nav.hidden = !on; nav.setAttribute('aria-label', tr('tab.all'));
      // who is signed in, in sight on every tab; it leads to the line with "Sign out"
      who.hidden = !on || !state.login; who.textContent = state.login || ''; who.title = state.login ? tr('project.signedIn', { login: state.login }) : ''; who.setAttribute('aria-label', who.title);
      Array.prototype.forEach.call(nav.querySelectorAll('button'), function (b) { var t = b.getAttribute('data-tab'); b.textContent = tr('tab.' + t); if (t === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
      work.setAttribute('data-tab', state.tab); work.classList.toggle('has-tabs', on); box.hidden = state.tab === 'create' || covered;
      if (!covered && state.tab !== 'create') doc.getElementById('skip').setAttribute('href', '#side');
      [['#apps-missing', 'missingOpen'], ['#set-kind', 'kindOpen'], ['#set-hours', 'hoursOpen']].forEach(function (d) { var el = box.querySelector(d[0]); if (el) state[d[1]] = el.open; });
      var now = html(); if (now === shown) return;
      var el = doc.activeElement, id = box.contains(el) ? el.id : '', caret = id && el.type === 'text' ? el.selectionStart : null, lost = box.contains(el); box.innerHTML = shown = now;
      var look = doc.getElementById('look'); Array.prototype.forEach.call(box.querySelectorAll('[data-look-switch]'), function (b) { b.setAttribute('aria-pressed', look.getAttribute('aria-pressed') || 'false'); });
      var to = id && doc.getElementById(id); if (to && !to.disabled) { to.focus({ preventScroll: true }); if (caret !== null) to.setSelectionRange(caret, caret); } else if (lost && now) focus();
    }
    function show(tab) {
      if (TABS.indexOf(tab) < 0) return; if (o.links().on()) o.links().close();
      state.tab = tab; state.appsOpening = ''; if (tab === 'settings') state.setAt = ''; else apps.stop();
      o.paint(); o.win.scrollTo(0, 0); if (tab === 'apps') apps.load(); if (tab !== 'create') focus();
    }
    /** Whose the next apps are: kept for them, and for the idea on the page while nothing was made of it. */
    function place(change) {
      Object.assign(state.defaults, change); var d = state.defaults;
      var p = state.project, company = d.place === 'company' && M.ACCOUNT_RE.test(d.company) ? d.company : '', me = d.place === 'me';
      if (!M.isStarted(state) && !state.visit && !p.made && !p.born && !p.making && !p.startSent && (state.solo !== me || (company && company !== state.company))) { OW.otherPlace(state, function () {}); state.solo = me; if (company) state.company = company; o.save(); o.placed(); }
      if (d.place === 'me' || (d.place === 'company' && M.ACCOUNT_RE.test(d.company))) keep();
    }
    /** `name` = the field that was changed: only that answer is kept, so an app that is only visited changes nothing else. */
    function keep(name) { if (!demo()) DF.save(o.win, { build: state.build, ai: state.ai, hours: state.hours, login: state.login, solo: state.defaults.place === 'me', company: state.defaults.company }, !!state.defaults.place, name || 'place'); }

    box.addEventListener('click', o.click); box.addEventListener('change', o.field); box.addEventListener('input', function (ev) { if (ev.target.type === 'text') o.field(ev); });
    nav.addEventListener('click', function (ev) { var b = ev.target.closest('[data-tab]'); if (b) show(b.getAttribute('data-tab')); });
    who.addEventListener('click', function () { show('settings'); state.setAt = 'basic'; o.paint(); focus(); });
    return {
      paint: paint, show: show, box: box,
      begin: function () { DF.apply(state, state.defaults); },
      /** Whose the apps are was said by one person; somebody else in the same browser is asked. */
      signedIn: function () { if (!state.login) return; var who = root.WizardLangs.markOf(state.login); if (state.oneStep && state.placeBy && state.placeBy !== who && !M.isStarted(state) && !state.visit) { state.solo = false; state.company = ''; OW.otherPlace(state, function () {}); state.project.name = state.project.suggested = state.project.made = ''; } state.placeBy = who; DF.forget(state, state.defaults); DF.place(state, state.defaults = DF.read(o.win, state.login)); },
      /** The project exists now: the next app goes to the same place without a question. */
      used: function () { if (!demo()) state.defaults = Object.assign(state.defaults, DF.save(o.win, state, true)); },
      actions: {
        'open-app': function (el) { state.gallery.opening = el.getAttribute('data-repo'); apps.stop(); o.paint(); o.openApp(el.getAttribute('data-repo')); }, 'create-app': function () { show('create'); o.newApp(); },
        'apps-only': function (el) { state.appsOnly = el.getAttribute('data-only'); o.paint(); }, 'apps-again': function () { apps.load(); },
        'set-open': function (el) { state.setAt = el.getAttribute('data-set'); o.paint(); o.win.scrollTo(0, 0); focus(); }, 'set-links': function () { o.links().open(); },
        'set-ai': function (el) { state.ai.choice = el.getAttribute('data-ai'); o.save(); o.paint(); },
      },
      fields: {
        place: function (v) { place({ place: v === 'me' ? 'me' : 'company' }); return true; },
        placeCompany: function (v) { place({ company: OW.accountOf(v) }); return true; },
      },
      keep: keep,
    };
  }
  root.WizardSide = { create: create };
}(window));
