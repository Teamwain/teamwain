// wizard/js/connections.js — T283 (#1644): the page "Connections" behind the button in the top bar: what the project is connected to, what the GitHub minutes are used for and where to go when they run out.
// It lies BESIDE the steps, in a place of its own (`#links` of index.html): the step under it is only hidden, so an answer half written, a picked file and the place on the page are there on the way back. While it is open, no step goes on by itself.
// A state is said only when our server said it to this page (never from the draft); anything else is "we do not know". Our server is asked the one question it knows today (`lookup`); it cannot read the plan or the minutes of the person and does not try.
// `rows` and `render` are pure and every value is escaped; `create` is the glue used by app.js. The same file runs in the browser (window.WizardConnections) and in the tests (CommonJS). Texts: `links.*` of locales/<lang>/wizard.json.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./budget.js'));
  else root.WizardConnections = factory(root.WizardModel, root.WizardBudget);
})(typeof self !== 'undefined' ? self : this, function (M, BG) {
  'use strict';

  var PRICING_URL = 'https://github.com/pricing', CLOUDFLARE_URL = 'https://dash.cloudflare.com/';
  var GUIDE_URL = 'https://github.com/teamwain/teamwain/blob/main/docs/servery.md';
  /** The person came back from GitHub: asked again, but not twice for one return (focus and visibility come together). */
  var AGAIN_MS = 1000;

  /** Is there a project to speak about? Signed in, and the project exists: made here, installed, or seen by our server (not a foreign one with the same name). */
  function visible(state) {
    var p = state.project, look = p.lookup || {};
    if (state.gate || state.copilotReturn || !state.login || M.repoProblem(p.name)) return false;
    return M.isStarted(state) || p.made === p.name || p.born === p.name || (look.exists === true && look.fromTemplate !== false);
  }
  function repoOf(state) { return M.ownerOf(state) + '/' + state.project.name; }

  /** What our server said to this page: the answer asked for by this page, else the one of the step. A draft keeps neither `appInstalled` nor steps of its own (`kept`). A question that failed (`look: null`) makes everything said before it old: nothing is known. */
  function known(state) {
    var l = state.links || {}, ours = l.of === repoOf(state), fresh = !!l.look && ours;
    if (l.look === null && ours) return { look: {}, fresh: false, at: function () { return ''; } };
    var look = fresh ? l.look : state.project.lookup || {};
    var progress = state.progress && !state.progress.kept ? state.progress : {}, steps = progress.steps || [];
    var at = function (id) { var s = steps.filter(function (x) { return x.id === id; })[0]; return s ? s.state : ''; };
    return { look: look, fresh: fresh, at: at };
  }

  function github(state) {
    var k = known(state);
    var out = k.look.exists === false || (k.look.appInstalled === false && k.look.fromTemplate !== false); // a project of somebody else says nothing about ours
    if (k.look.appInstalled === true) return 'on';
    if (out && k.fresh) return 'off'; // the newest answer goes before the steps of the installation
    return k.at('install') === 'done' ? 'on' : out ? 'off' : 'unknown';
  }
  /** `aiConnected: false` only means that our server has no proof, so it is never "not connected". That is certain only before the installation is over. */
  function ai(state) {
    var k = known(state), install = k.at('install');
    if (k.look.aiConnected === true || k.at('ai') === 'done' || k.at('secret') === 'done') return 'on';
    return install && install !== 'done' ? 'off' : 'unknown';
  }
  function aiOf(state) { return state.project.startedAi || state.ai.choice; }
  /** The desk of a company runs at Cloudflare; the last page (office.js) reads how far it is, here nothing more is asked. */
  function officeOf(state) { return state.office && state.office.repo === repoOf(state) ? state.office : {}; }
  function isFirm(state) { return !!M.companyOf(state) || (state.officeSetup === true && (M.wantsShared(state) || !!officeOf(state).task)); }
  function cloudflare(state) {
    var s = officeOf(state), t = s.task;
    if (t && (t.deskDone === true || (t.status === 'done' && t.fields && t.fields.what === 'setup'))) return 'on';
    return s.looked === true && !t ? 'off' : 'unknown';
  }
  /** The lines of the page, in their order: `{ id, state }`. We never know anything about the server of the person. */
  function rows(state) {
    return [{ id: 'github', state: github(state) }, { id: 'ai', state: ai(state) }].concat(isFirm(state) ? [{ id: 'cloudflare', state: cloudflare(state) }] : [], [{ id: 'server', state: 'unknown' }]);
  }

  /** The billing page: of the person, or of the company the project belongs to. */
  function billingUrl(state) { var firm = M.companyOf(state); return firm ? 'https://github.com/organizations/' + encodeURIComponent(firm) + '/settings/billing' : BG.BUDGETS_URL; }

  /** `h` = the helpers of render.js: esc, link. */
  function render(state, tr, cfg, h) {
    var esc = h.esc, at = 'https://github.com/' + encodeURIComponent(M.ownerOf(state)) + '/' + encodeURIComponent(state.project.name), l = state.links || {}, look = known(state).look;
    var p = function (key, vars, cls) { return '<p' + (cls ? ' class="' + cls + '"' : '') + '>' + esc(tr(key, vars)) + '</p>'; };
    var link = function (url, key, vars) { return h.link(url, 'btn', tr(key, vars), '', false, M.LIMITS.claudeUrl); };
    /** `what` = what the service is for and what happens when it goes down; `text` = its state in a sentence. */
    var line = function (name, s, what, text, button) {
      return '<li><div><h3>' + esc(name) + ' <span class="link-state ' + s + '">' + esc(tr('links.' + s)) + '</span></h3><p>' + esc(what) + '</p><p>' + esc(text) + '</p></div>' + button + '</li>';
    };
    var LINES = {
      github: function (s) {
        var what = tr('links.github.what') + (cloudflare(state) === 'on' ? '' : ' ' + tr('links.github.pages')); // an app at GitHub Pages goes down with GitHub; one at Cloudflare does not
        if (s === 'unknown' && l.expired) return line('GitHub', s, what, tr('links.signin'), '<a class="btn" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.expired.button')) + '</a>');
        var settings = M.installSettingsUrl(look.installationId, M.companyOf(state));
        var button = s === 'off' && M.safeUrl(look.installUrl) ? '<a class="btn" data-action="login" href="' + esc(M.safeUrl(look.installUrl)) + '" rel="noopener noreferrer">' + esc(tr('project.step2.button')) + '</a>' : s === 'on' && settings ? link(settings, 'project.scopeAll.button') : link(at, 'building.ai.project');
        return line('GitHub', s, what, tr('links.github.' + s), button);
      },
      ai: function (s) {
        var who = aiOf(state), name = tr('ai.' + who + '.title'), url = who === 'claude' ? cfg.claudeUrl : M.providerLink(who, M.ownerOf(state), state.project.name);
        return line(name, s, tr('links.ai.what.' + (who === 'claude' ? 'claude' : 'other')), tr('links.ai.' + s), s === 'off' ? '<button type="button" class="btn" data-action="links-close">' + esc(tr('nav.next')) + '</button>' : link(url, 'links.ai.open', { ai: name }));
      },
      cloudflare: function (s) { return line('Cloudflare', s, tr('links.cloudflare.what'), tr('links.cloudflare.' + s), link(CLOUDFLARE_URL, 'office.key.cloudflare')); },
      server: function (s) { return line(tr('links.server.title'), s, tr('links.server.what'), tr('links.server.text'), link(GUIDE_URL, 'links.server.guide')); },
    };
    return '<section class="screen" id="screen-links"><h2>' + esc(tr('links.heading')) + '</h2>' + p('links.lead', {}, 'lead')
      + '<ul class="links">' + rows(state).map(function (r) { return LINES[r.id](r.state); }).join('') + '</ul>'
      + minutes(state, tr, { esc: esc, p: p, link: link, isPublic: look.exists === true && look.private === false, /* a project our server does not see comes with `private: false` too */ isPrivate: look.private === true, billing: billingUrl(state) })
      + '<div class="nav"><button type="button" class="btn" data-action="links-close">' + esc(tr('nav.back')) + '</button></div></section>';
  }

  /** Whose the allowance is, how far it goes, and the four ways when it runs out. Nobody is told to buy anything; the only amount here is the free one of budget.js. The table is folded and says of every number where it comes from. */
  function minutes(state, tr, o) {
    var esc = o.esc, head = '<h2 class="part">' + esc(tr('links.minutes.title')) + '</h2>';
    if (o.isPublic) return head + o.p('links.minutes.public');
    var v = BG.wordsOf(state.lang), ticks = BG.ticks(aiOf(state));
    var used = ticks ? o.p('links.minutes.tick', v) + o.p('links.minutes.free', v) : o.p('links.minutes.parts', v) + '<details class="help" id="links-use"><summary class="link">' + esc(tr('links.minutes.fold')) + '</summary><table class="minutes"><thead><tr><th scope="col">' + esc(tr('links.minutes.use')) + '</th><th scope="col">' + esc(tr('links.minutes.month')) + '</th></tr></thead><tbody>'
      + BG.MEASURED.rows.map(function (r) { return '<tr><th scope="row">' + esc(tr('links.minutes.' + r.id)) + '<span class="hint">' + esc(tr('links.minutes.' + r.basis)) + '</span></th><td>' + esc(v[r.id]) + '</td></tr>'; }).join('') + '</tbody></table>' + o.p('links.minutes.measured', v, 'hint') + o.p('links.minutes.free', v) + '</details>';
    var way = function (id, more) { return '<li><b>' + esc(tr('links.out.' + id)) + '</b>' + o.p('links.out.' + id + '.text') + (more || '') + '</li>'; };
    return head + o.p('links.minutes.shared') + (o.isPrivate ? '' : o.p('links.minutes.maybe')) + o.p('links.minutes.intro') + used + '<div class="row">' + o.link(o.billing, 'links.minutes.see') + '</div>'
      + '<h3 class="part">' + esc(tr('links.out.title')) + '</h3><ol class="how ways">' + way('wait') + way('extra', '<div class="row">' + o.link(o.billing, 'links.out.extra.button') + '</div>') + way('paid', '<div class="row">' + o.link(PRICING_URL, 'links.out.paid.price') + '</div>') + way('server') + '</ol>';
  }

  /**
   * `o`: state, win, doc, api(), html() = the page as HTML, title() = the word on the button, save() (before the person leaves for the sign-in), paint(), pause() -> the question the step was asking (null = none), resume(fn).
   * `hold(fn)` = app.js wants to ask about a step: while the page is open it waits for the way back.
   */
  function create(o) {
    var state = o.state, later = null, turn = 0, askedAt = 0, top = 0, failed = null /* T285: the last question that failed: { got, at, saw } */, box = o.doc.getElementById('links'), button = o.doc.getElementById('links-open'), under = o.doc.getElementById('app'), skip = o.doc.getElementById('skip'), shown = '';
    state.links = null;
    function on() { return !!state.links; }
    /** Asks our server how the project is now. A sign-in that is over, or only waits for the plan (T157), is not used for it: then the page says so. */
    function look() {
      var api = o.api(), of = repoOf(state), mine = turn += 1; askedAt = Date.now();
      if (state.sessionOver || api.closing()) { state.links.expired = true; return Promise.resolve(); }
      return api.lookup(M.refOf(state, state.project.name)).then(function (r) { return { of: of, look: r, expired: false }; }, function (err) { return { of: of, look: null, expired: !!err && err.status === 401 }; }).then(function (got) {
        if (turn !== mine || !on()) return;
        failed = got.look ? null : { got: got, at: Date.now(), saw: state.project.lookup }; Object.assign(state.links, got); o.paint();
      });
    }
    /** A failure is over once any step of the wizard got an answer to the same question since (app.js puts a new object there with every one). An answer about the steps of the installation does not count: the old state of the project would come back with it. */
    function healed() { var now = state.project.lookup; return !!failed && !!now && now !== failed.saw; }
    /** Said again only right after it happened (`AGAIN_MS`); the end of the sign-in stays until the person signs in, that loads the page anew. */
    function stillFailed() {
      if (failed && (failed.got.of !== repoOf(state) || healed() || !(failed.got.expired || Date.now() - failed.at <= AGAIN_MS))) failed = null;
      return failed ? Object.assign({}, failed.got) : {};
    }
    function open() {
      if (on() || !visible(state)) return;
      later = o.pause(); top = o.win.scrollY; state.links = stillFailed(); /* closed and opened again: a failed answer does not bring the old state back */ look(); o.paint(); o.win.scrollTo(0, 0);
      var h = box.querySelector('h2'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
    }
    function close() {
      if (!on()) return;
      state.links = null; o.paint(); o.win.scrollTo(0, top); if (!button.hidden) button.focus({ preventScroll: true });
      var fn = later; later = null; o.resume(fn);
    }
    /** Every repaint of the page ends here. The page itself is written only when it changed, so the focus stays on the pressed link. */
    function paint() {
      var seen = visible(state); if (!seen && on()) { state.links = null; later = null; }
      if (on() && state.links.look === null && healed()) { failed = null; state.links = {}; } // a step heard an answer under the open page
      button.hidden = !seen; button.textContent = o.title(); button.setAttribute('aria-expanded', String(on()));
      under.hidden = on(); box.hidden = !on(); skip.setAttribute('href', on() ? '#links' : '#app');
      var html = on() ? o.html() : ''; if (html === shown) return;
      var active = o.doc.activeElement, at = box.contains(active) ? active.localName + ':' + active.getAttribute('data-action') + ':' + active.getAttribute('href') : '', fold = box.querySelector('#links-use'), wide = !!fold && fold.open; box.innerHTML = shown = html;
      fold = box.querySelector('#links-use'); if (wide && fold) fold.open = true; // what the person opened stays open
      if (!at || !html) return;
      var same = Array.prototype.filter.call(box.querySelectorAll('a, button, summary'), function (el) { return el.localName + ':' + el.getAttribute('data-action') + ':' + el.getAttribute('href') === at; })[0], to = same || box.querySelector('h2');
      if (!same) to.setAttribute('tabindex', '-1'); to.focus({ preventScroll: true });
    }
    button.addEventListener('click', function () { if (on()) close(); else open(); });
    box.addEventListener('click', function (ev) {
      var el = ev.target.closest ? ev.target.closest('[data-action]') : null, name = el && el.getAttribute('data-action');
      if (name === 'links-close') close(); else if (name === 'login') o.save();
    });
    /** app.js wants the top of a new step: under the open page it waits for the way back. */
    function up() { if (on()) top = 0; else o.win.scrollTo(0, 0); }
    /** The person is back at the page (app.js, kickLookup). */
    function back() { if (o.doc.visibilityState !== 'hidden' && Date.now() - askedAt >= AGAIN_MS) look(); }
    return { on: on, back: back, open: open, close: close, paint: paint, up: up, hold: function (fn) { if (on()) later = fn; return on(); } };
  }

  return { visible: visible, rows: rows, isFirm: isFirm, billingUrl: billingUrl, render: render, create: create, GUIDE_URL: GUIDE_URL, PRICING_URL: PRICING_URL, CLOUDFLARE_URL: CLOUDFLARE_URL };
});
